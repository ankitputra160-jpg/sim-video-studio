import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, FlatSpatialHash } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
  drawRoundRectPath,
  renderParticles,
  spawnParticles,
  stepParticles,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

const MARBLE_NAMES = ['Ember', 'Jade', 'Violet', 'Ruby', 'Amber', 'Cobalt', 'Coral', 'Mint', 'Nova', 'blaze', 'Onyx', 'Sky'];
const MARBLE_HEX = ['#f97316', '#22c55e', '#a855f7', '#ef4444', '#eab308', '#3b82f6', '#ec4899', '#14b8a6', '#6366f1', '#f43f5e', '#64748b', '#0ea5e9'];

const MAX_MARBLES = 204;
const COURSE_LEFT = 140;
const COURSE_RIGHT = 940;
const COURSE_W = COURSE_RIGHT - COURSE_LEFT;
const FINISH_Y = 6600;

interface CourseBumper {
  x: number;
  y: number;
  r: number;
  flash: number;
}

interface CourseSpinner {
  x: number;
  y: number;
  len: number;
  angle: number;
  rotSpeed: number;
  thick: number;
}

interface CourseSlant {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thick: number;
}

export class MarbleRaceSim implements Simulation {
  public readonly id = 'marbleRace';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new FlatSpatialHash(1080, FINISH_Y + 600, 64, MAX_MARBLES);

  private trackTheme = 'wood';
  private count = 6;
  private mx = new Float32Array(MAX_MARBLES);
  private my = new Float32Array(MAX_MARBLES);
  private mvx = new Float32Array(MAX_MARBLES);
  private mvy = new Float32Array(MAX_MARBLES);
  private mr = new Float32Array(MAX_MARBLES);
  private mColorIdx = new Uint8Array(MAX_MARBLES);
  private mFinishOrder = new Int32Array(MAX_MARBLES);

  private standings: number[] = [];
  private finishCount = 0;
  private bumpers: CourseBumper[] = [];
  private spinners: CourseSpinner[] = [];
  private slants: CourseSlant[] = [];
  private particles: Particle[] = [];

  private camY = 0;
  private elapsed = 0;
  private noteStep = 0;
  private winnerIdx = -1;
  private raceFinished = false;
  private postWinnerTimer = 0;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.bumpers = [];
    this.spinners = [];
    this.slants = [];
    this.camY = 0;
    this.elapsed = 0;
    this.noteStep = 0;
    this.finishCount = 0;
    this.winnerIdx = -1;
    this.raceFinished = false;
    this.postWinnerTimer = 0;
    this.outroTimer = 0;

    this.trackTheme = String(config.trackTheme ?? 'wood');
    this.count = clamp(Math.round(Number(config.ballCount ?? 6)), 2, 200);
    const radius =
      this.count > 80 ? 15 : this.count > 24 ? 20 : clamp(Number(config.ballSize ?? 25), 14, 34);

    this.standings = [];
    for (let i = 0; i < this.count; i++) {
      const cols = Math.min(this.count, 10);
      const row = Math.floor(i / cols);
      const col = i % cols;
      const spreadX = COURSE_W - 180;
      const startX =
        540 - spreadX * 0.5 + ((col + 0.5) / cols) * spreadX + this.rng.range(-10, 10);
      const startY = 485 - row * (radius * 2.4) + this.rng.range(-8, 8);
      this.mx[i] = startX;
      this.my[i] = startY;
      this.mvx[i] = this.rng.range(-80, 80);
      this.mvy[i] = 120 + this.rng.range(0, 60);
      this.mr[i] = radius;
      this.mColorIdx[i] = i % MARBLE_HEX.length;
      this.mFinishOrder[i] = 0;
      this.standings.push(i);
    }

    // Build rich obstacle sequence down the chute
    // Section 1: Spinning gate hurdles
    for (let y = 780; y <= 2300; y += 380) {
      const offset = ((Math.floor(y / 380) % 2) === 0 ? -1 : 1) * 140;
      this.spinners.push({
        x: 540 + offset,
        y,
        len: 175,
        angle: this.rng.range(0, Math.PI),
        rotSpeed: (offset > 0 ? 1 : -1) * (1.8 + this.rng.range(0.1, 0.7)),
        thick: 24,
      });
      this.bumpers.push({ x: 540 - offset * 1.1, y: y + 140, r: 34, flash: 0 });
    }

    // Section 2: Zig-zag wooden/neon bounce ramps
    for (let k = 0; k < 5; k++) {
      const y = 2600 + k * 290;
      const leftWall = k % 2 === 0;
      this.slants.push({
        x1: leftWall ? COURSE_LEFT : COURSE_RIGHT - 460,
        y1: leftWall ? y : y + 115,
        x2: leftWall ? COURSE_LEFT + 460 : COURSE_RIGHT,
        y2: leftWall ? y + 115 : y,
        thick: 26,
      });
    }

    // Section 3: Offset Peg Grid
    for (let row = 0; row < 5; row++) {
      const py = 4200 + row * 190;
      const cols = row % 2 === 0 ? 5 : 4;
      const span = COURSE_W - 160;
      for (let c = 0; c < cols; c++) {
        const px = 540 - span * 0.5 + ((c + 0.5) / cols) * span;
        this.bumpers.push({ x: px, y: py, r: 22, flash: 0 });
      }
    }

    // Section 4: Final Funnel + Central Spinner Duel into Finish Line
    this.slants.push(
      { x1: COURSE_LEFT, y1: 5400, x2: 430, y2: 5760, thick: 28 },
      { x1: COURSE_RIGHT, y1: 5400, x2: 650, y2: 5760, thick: 28 }
    );
    this.spinners.push({
      x: 540,
      y: 6120,
      len: 165,
      angle: 0.4,
      rotSpeed: 2.35,
      thick: 24,
    });
  }

  isFinished(): boolean {
    return this.raceFinished && this.outroTimer >= 1.8;
  }

  private collideSegment(i: number, x1: number, y1: number, x2: number, y2: number, halfThick: number, restitution: number, audioTrigger: AudioTriggerFn): void {
    const abx = x2 - x1;
    const aby = y2 - y1;
    const lenSq = abx * abx + aby * aby || 1;
    const apx = this.mx[i] - x1;
    const apy = this.my[i] - y1;
    const t = clamp((apx * abx + apy * aby) / lenSq, 0, 1);
    const cx = x1 + abx * t;
    const cy = y1 + aby * t;

    const dx = this.mx[i] - cx;
    const dy = this.my[i] - cy;
    const minDist = this.mr[i] + halfThick;
    const dSq = dx * dx + dy * dy;
    if (dSq > 0.0001 && dSq < minDist * minDist) {
      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const ny = dy / d;
      this.mx[i] += nx * (minDist - d);
      this.my[i] += ny * (minDist - d);
      const dot = this.mvx[i] * nx + this.mvy[i] * ny;
      if (dot < 0) {
        this.mvx[i] -= (1 + restitution) * dot * nx;
        this.mvy[i] -= (1 + restitution) * dot * ny;
        this.mvx[i] += this.rng.range(-25, 25);
        if (this.count <= 24 && Math.abs(dot) > 120) {
          audioTrigger({
            type: 'snap',
            intensity: clamp(Math.abs(dot) / 600, 0.25, 0.9),
            noteIndex: ++this.noteStep,
            pan: clamp((this.mx[i] - 540) / 420, -0.8, 0.8),
          });
        }
      }
    }
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.winnerIdx >= 0 && !this.raceFinished) {
      this.postWinnerTimer += dt;
      const targetFinishers = this.count <= 6 ? this.count : Math.min(3, this.count);
      if (this.finishCount >= targetFinishers || this.postWinnerTimer >= 4.2) {
        this.raceFinished = true;
      }
    }
    if (this.raceFinished) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.4, 2.5);
    const gravity = clamp(this.config.gravity, 0.25, 2.5) * 920 * speedMult;
    const restitution = clamp(this.config.bounce, 0.35, 1.05);

    for (const b of this.bumpers) {
      if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * 5);
    }
    for (const sp of this.spinners) {
      sp.angle += sp.rotSpeed * speedMult * effDt;
    }

    let leaderY = 0;

    for (let i = 0; i < this.count; i++) {
      if (this.mFinishOrder[i] > 0) {
        // Finished marbles gently roll into victory tray
        this.mvy[i] *= Math.pow(0.92, effDt * 60);
        this.mvx[i] *= Math.pow(0.92, effDt * 60);
        this.mx[i] += this.mvx[i] * effDt;
        this.my[i] += this.mvy[i] * effDt;
        if (this.my[i] > FINISH_Y + 180) {
          this.my[i] = FINISH_Y + 180;
          this.mvy[i] = 0;
        }
        continue;
      }

      this.mvy[i] += gravity * effDt;
      const maxVy = (this.count > 24 ? 760 : 1020) * speedMult;
      if (this.mvy[i] > maxVy) this.mvy[i] = maxVy;
      this.mvx[i] = clamp(this.mvx[i], -780 * speedMult, 780 * speedMult);

      this.mx[i] += this.mvx[i] * effDt;
      this.my[i] += this.mvy[i] * effDt;

      // Chute side walls
      const r = this.mr[i];
      if (this.mx[i] - r < COURSE_LEFT) {
        this.mx[i] = COURSE_LEFT + r;
        this.mvx[i] = Math.abs(this.mvx[i]) * restitution;
      } else if (this.mx[i] + r > COURSE_RIGHT) {
        this.mx[i] = COURSE_RIGHT - r;
        this.mvx[i] = -Math.abs(this.mvx[i]) * restitution;
      }

      // Spinners
      for (const sp of this.spinners) {
        if (Math.abs(this.my[i] - sp.y) > sp.len + 60) continue;
        const c = Math.cos(sp.angle);
        const s = Math.sin(sp.angle);
        this.collideSegment(
          i,
          sp.x - c * sp.len,
          sp.y - s * sp.len,
          sp.x + c * sp.len,
          sp.y + s * sp.len,
          sp.thick * 0.5,
          Math.min(1.06, restitution + 0.14),
          audioTrigger
        );
      }

      // Slants
      for (const sl of this.slants) {
        if (this.my[i] < sl.y1 - 80 || this.my[i] > Math.max(sl.y1, sl.y2) + 80) continue;
        this.collideSegment(i, sl.x1, sl.y1, sl.x2, sl.y2, sl.thick * 0.5, restitution, audioTrigger);
      }

      // Pegs / Bumpers
      for (const b of this.bumpers) {
        if (Math.abs(this.my[i] - b.y) > b.r + r + 10) continue;
        const dx = this.mx[i] - b.x;
        const dy = this.my[i] - b.y;
        const minD = r + b.r;
        const dSq = dx * dx + dy * dy;
        if (dSq > 0.0001 && dSq < minD * minD) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          this.mx[i] = b.x + nx * minD;
          this.my[i] = b.y + ny * minD;
          const dot = this.mvx[i] * nx + this.mvy[i] * ny;
          if (dot < 0) {
            this.mvx[i] -= (1 + restitution * 1.1) * dot * nx;
            this.mvy[i] -= (1 + restitution * 1.1) * dot * ny;
            b.flash = 1;
            if (this.count <= 32) {
              audioTrigger({
                type: 'bumper',
                intensity: clamp(Math.abs(dot) / 650, 0.3, 0.95),
                noteIndex: ++this.noteStep,
                pan: clamp((this.mx[i] - 540) / 420, -0.8, 0.8),
              });
            }
          }
        }
      }

      if (this.my[i] >= FINISH_Y) {
        this.finishCount++;
        this.mFinishOrder[i] = this.finishCount;
        if (this.winnerIdx < 0) {
          this.winnerIdx = i;
          this.fx.triggerSlowMo(0.65, 0.42);
          this.fx.addShake(14);
          audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
          spawnParticles(
            this.particles,
            this.mx[i],
            FINISH_Y,
            MARBLE_HEX[this.mColorIdx[i]],
            36,
            () => this.rng.next(),
            160,
            520,
            4,
            9,
            1.1
          );
        }
      }

      if (this.my[i] > leaderY) leaderY = this.my[i];
    }

    // Spatial hash marble-to-marble collisions
    this.grid.clear();
    for (let i = 0; i < this.count; i++) {
      this.grid.insert(i, this.mx[i], this.my[i]);
    }
    this.grid.forEachPair((i, j) => {
      const dx = this.mx[j] - this.mx[i];
      const dy = this.my[j] - this.my[i];
      const minD = this.mr[i] + this.mr[j];
      const dSq = dx * dx + dy * dy;
      if (dSq > 0.0001 && dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const ny = dy / d;
        const overlap = (minD - d) * 0.5;
        this.mx[i] -= nx * overlap;
        this.my[i] -= ny * overlap;
        this.mx[j] += nx * overlap;
        this.my[j] += ny * overlap;
        const rvx = this.mvx[j] - this.mvx[i];
        const rvy = this.mvy[j] - this.mvy[i];
        const vDotN = rvx * nx + rvy * ny;
        if (vDotN < 0) {
          const imp = -(1 + restitution) * vDotN * 0.5;
          this.mvx[i] -= imp * nx;
          this.mvy[i] -= imp * ny;
          this.mvx[j] += imp * nx;
          this.mvy[j] += imp * ny;
        }
      }
    });

    // Update standings
    this.standings.sort((a, b) => {
      const fa = this.mFinishOrder[a];
      const fb = this.mFinishOrder[b];
      if (fa > 0 && fb > 0) return fa - fb;
      if (fa > 0) return -1;
      if (fb > 0) return 1;
      return this.my[b] - this.my[a];
    });

    const targetCamY = clamp(leaderY - 940, 0, FINISH_Y - 1200);
    this.camY += (targetCamY - this.camY) * Math.min(1, dt * 6.5);

    stepParticles(this.particles, effDt, 260);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    const isWood = this.trackTheme === 'wood';
    const isPastel = this.trackTheme === 'pastel';

    drawMatteStudioBackdrop(
      ctx,
      1080,
      1920,
      isWood ? '#b58d63' : isPastel ? '#f3e8ff' : '#090b1a',
      isWood ? '#785636' : isPastel ? '#dbeafe' : '#050610',
      isWood ? 'rgba(255, 237, 213, 0.16)' : isPastel ? 'rgba(255, 255, 255, 0.35)' : 'rgba(56, 189, 248, 0.12)',
      0
    );

    ctx.save();
    this.fx.applyShake(ctx);
    ctx.translate(0, -this.camY);

    // Chute Floor & 3D Extruded Side Walls
    const viewTop = this.camY - 120;
    const viewBottom = this.camY + 2060;

    ctx.save();
    ctx.fillStyle = isWood ? '#ebd3b0' : isPastel ? '#fff7ed' : '#10142a';
    ctx.fillRect(COURSE_LEFT, viewTop, COURSE_W, viewBottom - viewTop);

    // Subtle timber planks / speed stripes
    ctx.strokeStyle = isWood
      ? 'rgba(130, 88, 46, 0.16)'
      : isPastel
      ? 'rgba(148, 163, 184, 0.18)'
      : 'rgba(56, 189, 248, 0.1)';
    ctx.lineWidth = 3;
    const stepY = 180;
    const startLine = Math.floor(viewTop / stepY) * stepY;
    ctx.beginPath();
    for (let y = startLine; y < viewBottom; y += stepY) {
      ctx.moveTo(COURSE_LEFT, y);
      ctx.lineTo(COURSE_RIGHT, y);
    }
    ctx.stroke();

    // 3D Chute Walls
    ctx.fillStyle = isWood ? '#8c5d32' : isPastel ? '#c084fc' : '#1e293b';
    ctx.fillRect(COURSE_LEFT - 26, viewTop, 26, viewBottom - viewTop);
    ctx.fillRect(COURSE_RIGHT, viewTop, 26, viewBottom - viewTop);
    ctx.fillStyle = isWood ? '#b9834f' : isPastel ? '#d8b4fe' : this.palette.accent;
    ctx.fillRect(COURSE_LEFT - 6, viewTop, 6, viewBottom - viewTop);
    ctx.fillRect(COURSE_RIGHT, viewTop, 6, viewBottom - viewTop);
    ctx.restore();

    // Finish Line Checkerboard
    if (FINISH_Y > viewTop && FINISH_Y < viewBottom) {
      const sq = 40;
      const cols = Math.ceil(COURSE_W / sq);
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#1e293b';
          ctx.fillRect(COURSE_LEFT + c * sq, FINISH_Y + r * sq, sq, sq);
        }
      }
    }

    // Slants
    ctx.save();
    ctx.lineCap = 'round';
    for (const sl of this.slants) {
      if (sl.y2 < viewTop - 80 || sl.y1 > viewBottom + 80) continue;
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = sl.thick;
      ctx.beginPath();
      ctx.moveTo(sl.x1, sl.y1 + 10);
      ctx.lineTo(sl.x2, sl.y2 + 10);
      ctx.stroke();

      ctx.strokeStyle = isWood ? '#78350f' : isPastel ? '#f472b6' : '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(sl.x1, sl.y1);
      ctx.lineTo(sl.x2, sl.y2);
      ctx.stroke();
    }
    ctx.restore();

    // Spinners
    ctx.save();
    ctx.lineCap = 'round';
    for (const sp of this.spinners) {
      if (sp.y < viewTop - 220 || sp.y > viewBottom + 220) continue;
      const c = Math.cos(sp.angle);
      const s = Math.sin(sp.angle);
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = sp.thick;
      ctx.beginPath();
      ctx.moveTo(sp.x - c * sp.len, sp.y - s * sp.len + 10);
      ctx.lineTo(sp.x + c * sp.len, sp.y + s * sp.len + 10);
      ctx.stroke();

      ctx.strokeStyle = isWood ? '#5c2b14' : isPastel ? '#fb7185' : '#f43f5e';
      ctx.beginPath();
      ctx.moveTo(sp.x - c * sp.len, sp.y - s * sp.len);
      ctx.lineTo(sp.x + c * sp.len, sp.y + s * sp.len);
      ctx.stroke();

      ctx.fillStyle = isWood ? '#fef3c7' : '#ffffff';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Bumpers / Pegs
    for (const b of this.bumpers) {
      if (b.y < viewTop - 60 || b.y > viewBottom + 60) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.arc(b.x + 3, b.y + 8, b.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle =
        b.flash > 0.25 ? '#ffffff' : isWood ? '#b45309' : isPastel ? '#a78bfa' : '#22d3ee';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Marbles with 3D spherical shadow + specular dot + floating name
    for (let i = 0; i < this.count; i++) {
      const y = this.my[i];
      if (y < viewTop - 50 || y > viewBottom + 50) continue;
      const x = this.mx[i];
      const r = this.mr[i];
      const color = MARBLE_HEX[this.mColorIdx[i]];

      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(x + 4, y + r * 0.75, r * 0.9, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      if (this.count <= 30) {
        drawGlowCircle(ctx, x, y, r, color, 1.45, 0.35);
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3D specular highlight
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.3, 0, Math.PI * 2);
      ctx.fill();

      if (this.count <= 12) {
        const name = MARBLE_NAMES[i % MARBLE_NAMES.length];
        ctx.font = '800 22px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.strokeText(name, x, y - r - 20);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(name, x, y - r - 20);
      }
    }

    renderParticles(ctx, this.particles);
    ctx.restore();

    // Top Frosted Standings Card (exact Vidirexa look: header bar + compact standings list)
    ctx.save();
    drawRoundRectPath(ctx, 130, 140, 820, 74, 20);
    ctx.fillStyle = 'rgba(18, 16, 14, 0.78)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const title = this.config.titleText?.trim() || 'Marble Race';
    ctx.fillText(title, 166, 177, 560);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 30px "Inter", system-ui, sans-serif';
    ctx.fillText(`${this.elapsed.toFixed(1)}s`, 914, 177);

    const listRows = Math.min(6, this.count);
    drawRoundRectPath(ctx, 130, 228, 360, listRows * 46 + 22, 18);
    ctx.fillStyle = 'rgba(18, 16, 14, 0.72)';
    ctx.fill();

    ctx.textAlign = 'left';
    for (let r = 0; r < listRows; r++) {
      const idx = this.standings[r];
      if (idx === undefined) continue;
      const ry = 262 + r * 46;
      const col = MARBLE_HEX[this.mColorIdx[idx]];
      const label =
        this.count <= 12 ? MARBLE_NAMES[idx % MARBLE_NAMES.length] : `Marble #${idx + 1}`;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(166, ry, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = r === 0 ? '#fde047' : '#f8fafc';
      ctx.font = '700 25px "Inter", system-ui, sans-serif';
      ctx.fillText(`${r + 1}. ${label}`, 194, ry, 280);
    }

    if (this.winnerIdx >= 0) {
      const winName =
        this.count <= 12
          ? MARBLE_NAMES[this.winnerIdx % MARBLE_NAMES.length]
          : `Marble #${this.winnerIdx + 1}`;
      drawRoundRectPath(ctx, 210, 860, 660, 140, 28);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde047';
      ctx.font = '900 46px "Inter", system-ui, sans-serif';
      ctx.fillText(`${winName.toUpperCase()} WINS!`, 540, 914);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 26px "Inter", system-ui, sans-serif';
      ctx.fillText(`Finished in ${this.elapsed.toFixed(2)}s`, 540, 962);
    }

    ctx.restore();
    ctx.restore();
  }
}
