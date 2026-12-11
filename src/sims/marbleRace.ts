import { getPalette, type ColorPalette } from '../engine/palettes';
import {
  clamp,
  lerp,
  resolveCircleCircle,
  resolveCircleSegment,
  SpatialHashGrid,
} from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawRoundRectPath,
  drawStudioBackground,
  drawTitleBanner,
  renderFloatingLabels,
  renderParticles,
  spawnParticles,
  stepFloatingLabels,
  stepParticles,
  type FloatingLabel,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

interface Marble {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  finished: boolean;
  finishRank: number;
  finishTime: number;
  stallTimer: number;
  trail: Array<{ x: number; y: number }>;
}

interface Bumper {
  x: number;
  y: number;
  radius: number;
  color: string;
  flash: number;
  boost: number;
}

interface RailSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  thickness: number;
  color: string;
}

interface Spinner {
  x: number;
  y: number;
  length: number;
  blades: number;
  angle: number;
  rotSpeed: number;
  thickness: number;
  color: string;
}

const LEFT_WALL = 86;
const RIGHT_WALL = 994;
const START_Y = 390;

export class MarbleRaceSim implements Simulation {
  public readonly id = 'marbleRace';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new SpatialHashGrid<Marble>(60);

  private marbles: Marble[] = [];
  private bumpers: Bumper[] = [];
  private rails: RailSegment[] = [];
  private spinners: Spinner[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private courseHeight = 4600;
  private finishY = 4320;
  private cameraY = 0;
  private elapsed = 0;
  private noteStep = 0;
  private finishedCount = 0;
  private firstFinishTime = -1;
  private raceEnded = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.labels = [];
    this.elapsed = 0;
    this.noteStep = 0;
    this.finishedCount = 0;
    this.firstFinishTime = -1;
    this.raceEnded = false;
    this.outroTimer = 0;

    const lengthOpt = String(config.courseLength ?? 'medium');
    this.courseHeight = lengthOpt === 'short' ? 3500 : lengthOpt === 'long' ? 6200 : 4700;
    this.finishY = this.courseHeight - 280;
    this.cameraY = 0;

    const count = clamp(Math.round(Number(config.ballCount ?? 8)), 2, 200);
    const radius = count > 40 ? clamp(16 - count * 0.04, 8, 15) : clamp(24 - count * 0.45, 13, 22);
    const gateSpan = RIGHT_WALL - LEFT_WALL - 100;

    this.marbles = [];
    const cols = count > 24 ? 18 : count;
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const frac = cols > 1 ? col / (cols - 1) : 0.5;
      this.marbles.push({
        id: i + 1,
        x: LEFT_WALL + 50 + frac * gateSpan + this.rng.range(-8, 8),
        y: START_Y + row * (radius * 2.2),
        vx: this.rng.range(-55, 55),
        vy: this.rng.range(40, 110),
        radius,
        color: this.palette.colors[i % this.palette.colors.length],
        finished: false,
        finishRank: 0,
        finishTime: 0,
        stallTimer: 0,
        trail: [],
      });
    }

    this.bumpers = [];
    this.rails = [];
    this.spinners = [];

    const spinnerCount = clamp(Math.round(Number(config.spinnerCount ?? 4)), 0, 12);
    const sectionStart = START_Y + 260;
    const sectionEnd = this.finishY - 220;
    const totalSpan = sectionEnd - sectionStart;
    const rows = Math.floor(totalSpan / 220);

    for (let r = 0; r < rows; r++) {
      const y = sectionStart + r * 220;
      const mode = r % 3;

      if (mode === 0) {
        const bCols = r % 2 === 0 ? 5 : 4;
        const margin = bCols === 5 ? 160 : 220;
        const stepX = (RIGHT_WALL - LEFT_WALL - margin * 2 + 120) / Math.max(1, bCols - 1);
        for (let c = 0; c < bCols; c++) {
          this.bumpers.push({
            x: LEFT_WALL + margin - 60 + c * stepX + this.rng.range(-18, 18),
            y: y + this.rng.range(-22, 22),
            radius: this.rng.range(20, 30),
            color: this.palette.colors[(r + c) % this.palette.colors.length],
            flash: 0,
            boost: 1.08,
          });
        }
      } else if (mode === 1) {
        const flip = (r + this.rng.int(0, 1)) % 2 === 0;
        const slope = 95;
        if (flip) {
          this.rails.push({
            ax: LEFT_WALL + 10,
            ay: y - slope,
            bx: 480 + this.rng.range(-40, 40),
            by: y + slope * 0.65,
            thickness: 12,
            color: this.palette.colors[r % this.palette.colors.length],
          });
          this.rails.push({
            ax: RIGHT_WALL - 10,
            ay: y + slope * 0.1,
            bx: 640 + this.rng.range(-30, 50),
            by: y + slope * 1.15,
            thickness: 12,
            color: this.palette.colors[(r + 2) % this.palette.colors.length],
          });
        } else {
          this.rails.push({
            ax: RIGHT_WALL - 10,
            ay: y - slope,
            bx: 600 + this.rng.range(-40, 40),
            by: y + slope * 0.65,
            thickness: 12,
            color: this.palette.colors[r % this.palette.colors.length],
          });
          this.rails.push({
            ax: LEFT_WALL + 10,
            ay: y + slope * 0.1,
            bx: 440 + this.rng.range(-50, 30),
            by: y + slope * 1.15,
            thickness: 12,
            color: this.palette.colors[(r + 2) % this.palette.colors.length],
          });
        }
      } else {
        this.bumpers.push({
          x: 540 + this.rng.range(-50, 50),
          y,
          radius: 40,
          color: this.palette.accent,
          flash: 0,
          boost: 1.15,
        });
        this.bumpers.push({
          x: 260 + this.rng.range(-30, 30),
          y: y + 40,
          radius: 24,
          color: this.palette.colors[(r + 1) % this.palette.colors.length],
          flash: 0,
          boost: 1.05,
        });
        this.bumpers.push({
          x: 820 + this.rng.range(-30, 30),
          y: y + 40,
          radius: 24,
          color: this.palette.colors[(r + 3) % this.palette.colors.length],
          flash: 0,
          boost: 1.05,
        });
      }
    }

    for (let s = 0; s < spinnerCount; s++) {
      const y = sectionStart + ((s + 0.6) / Math.max(1, spinnerCount)) * totalSpan;
      const x = s % 2 === 0 ? 540 + this.rng.range(-120, 120) : this.rng.range(310, 770);
      this.spinners.push({
        x,
        y,
        length: this.rng.range(125, 165),
        blades: 4,
        angle: this.rng.range(0, Math.PI * 2),
        rotSpeed: (s % 2 === 0 ? 1 : -1) * this.rng.range(1.6, 2.8),
        thickness: 10,
        color: this.palette.colors[(s + 1) % this.palette.colors.length],
      });
    }
  }

  isFinished(): boolean {
    return this.raceEnded && this.outroTimer >= 1.5;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.raceEnded) {
      this.outroTimer += dt;
    } else if (
      this.finishedCount >= this.marbles.length ||
      (this.firstFinishTime >= 0 && this.elapsed - this.firstFinishTime >= 3.2)
    ) {
      this.raceEnded = true;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.3, 2.5);
    const gravity = Math.max(220, this.config.gravity * 960 * speedMult);
    const restitution = clamp(this.config.bounce, 0.3, 1.05);
    const denseMode = this.marbles.length > 24;

    for (const bumper of this.bumpers) {
      bumper.flash = Math.max(0, bumper.flash - dt * 4);
    }
    for (const spinner of this.spinners) {
      spinner.angle += spinner.rotSpeed * speedMult * effDt;
    }

    for (const m of this.marbles) {
      m.vy += gravity * effDt;
      const maxSp = 1280 * speedMult;
      const sp = Math.hypot(m.vx, m.vy);
      if (sp > maxSp) {
        m.vx = (m.vx / sp) * maxSp;
        m.vy = (m.vy / sp) * maxSp;
      }

      m.x += m.vx * effDt;
      m.y += m.vy * effDt;

      const pan = clamp((m.x - 540) / 460, -0.85, 0.85);

      if (m.x - m.radius < LEFT_WALL) {
        m.x = LEFT_WALL + m.radius;
        if (m.vx < 0) m.vx = -m.vx * restitution;
      } else if (m.x + m.radius > RIGHT_WALL) {
        m.x = RIGHT_WALL - m.radius;
        if (m.vx > 0) m.vx = -m.vx * restitution;
      }

      const floorY = this.courseHeight - 80;
      if (m.y + m.radius > floorY) {
        m.y = floorY - m.radius;
        if (m.vy > 0) m.vy = -m.vy * 0.45;
        m.vx *= Math.pow(0.92, effDt * 60);
      }

      for (const b of this.bumpers) {
        if (Math.abs(b.y - m.y) > b.radius + m.radius + 4) continue;
        const impact = resolveCircleCircle(
          m,
          { x: b.x, y: b.y, vx: 0, vy: 0, radius: b.radius, mass: 1e9 },
          Math.min(1.12, restitution * b.boost)
        );
        if (impact > 90) {
          b.flash = 1;
          this.noteStep++;
          if (!denseMode || (this.noteStep & 3) === 0) {
            spawnParticles(
              this.particles,
              m.x,
              m.y,
              b.color,
              denseMode ? 2 : 5,
              () => this.rng.next(),
              90,
              260,
              2.5,
              5.5,
              0.35
            );
            audioTrigger({
              type: 'bumper',
              intensity: clamp(impact / 700, 0.25, 0.9),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      }

      for (const rail of this.rails) {
        const minY = Math.min(rail.ay, rail.by) - m.radius - rail.thickness;
        const maxY = Math.max(rail.ay, rail.by) + m.radius + rail.thickness;
        if (m.y < minY || m.y > maxY) continue;
        const impact = resolveCircleSegment(
          m,
          rail.ax,
          rail.ay,
          rail.bx,
          rail.by,
          rail.thickness,
          restitution
        );
        if (impact > 180) {
          this.noteStep++;
          if (!denseMode || (this.noteStep & 3) === 0) {
            audioTrigger({
              type: 'bounce',
              intensity: clamp(impact / 800, 0.2, 0.65),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      }

      for (const spn of this.spinners) {
        if (Math.abs(spn.y - m.y) > spn.length + m.radius + spn.thickness) continue;
        for (let b = 0; b < spn.blades; b++) {
          const theta = spn.angle + (b * Math.PI * 2) / spn.blades;
          const bx = spn.x + Math.cos(theta) * spn.length;
          const by = spn.y + Math.sin(theta) * spn.length;
          const midDist = spn.length * 0.55;
          const omega = spn.rotSpeed * speedMult;
          const surfVx = -Math.sin(theta) * omega * midDist;
          const surfVy = Math.cos(theta) * omega * midDist;

          const impact = resolveCircleSegment(
            m,
            spn.x,
            spn.y,
            bx,
            by,
            spn.thickness,
            Math.max(0.7, restitution),
            surfVx,
            surfVy
          );
          if (impact > 150) {
            this.noteStep++;
            if (!denseMode || (this.noteStep & 3) === 0) {
              audioTrigger({
                type: 'bumper',
                intensity: clamp(impact / 750, 0.25, 0.85),
                noteIndex: this.noteStep,
                pan,
              });
            }
          }
        }
      }

      if (!m.finished && Math.hypot(m.vx, m.vy) < 42) {
        m.stallTimer += effDt;
        if (m.stallTimer > 0.25) {
          m.vx += (m.x < 540 ? 1 : -1) * 140 + this.rng.range(-40, 40);
          m.vy += 90;
          m.stallTimer = 0;
        }
      } else {
        m.stallTimer = 0;
      }

      if (!m.finished && m.y >= this.finishY) {
        m.finished = true;
        this.finishedCount++;
        m.finishRank = this.finishedCount;
        m.finishTime = this.elapsed;
        if (this.firstFinishTime < 0) {
          this.firstFinishTime = this.elapsed;
          this.fx.addShake(10);
          this.fx.triggerSlowMo(0.5, 0.45);
        }

        if (m.finishRank <= 5) {
          spawnParticles(
            this.particles,
            m.x,
            this.finishY,
            m.color,
            18,
            () => this.rng.next(),
            160,
            520,
            4,
            9,
            0.8
          );
          const rankText =
            m.finishRank === 1
              ? `1ST PLACE! #${m.id}`
              : m.finishRank === 2
              ? `2ND #${m.id}`
              : m.finishRank === 3
              ? `3RD #${m.id}`
              : `#${m.id} (${m.finishRank}th)`;

          this.labels.push({
            x: clamp(m.x, 220, 860),
            y: this.finishY - 40 - (m.finishRank - 1) * 28,
            vy: -75,
            text: rankText,
            color: m.color,
            size: m.finishRank === 1 ? 48 : 34,
            life: 1.4,
            maxLife: 1.4,
          });

          audioTrigger({
            type: m.finishRank === 1 ? 'win' : 'finish',
            intensity: m.finishRank === 1 ? 1.0 : 0.7,
            noteIndex: this.noteStep + m.finishRank * 2,
            pan,
          });
        }
      }

      if (!denseMode) {
        const last = m.trail[m.trail.length - 1];
        if (!last || Math.hypot(m.x - last.x, m.y - last.y) > 8) {
          m.trail.push({ x: m.x, y: m.y });
          if (m.trail.length > 12) m.trail.shift();
        }
      }
    }

    this.grid.forEachPair(this.marbles, (a, b) => {
      resolveCircleCircle(a, b, restitution);
    });

    const sorted = [...this.marbles].sort((a, b) => b.y - a.y);
    const focusY = sorted.length > 0 ? lerp(sorted[0].y, sorted[Math.min(1, sorted.length - 1)].y, 0.25) : 960;
    const targetCam = clamp(focusY - 820, 0, this.courseHeight - 1920);
    this.cameraY = lerp(this.cameraY, targetCam, clamp(dt * 8, 0, 1));

    stepParticles(this.particles, effDt, gravity * 0.25);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette);

    const viewTop = this.cameraY - 120;
    const viewBot = this.cameraY + 2040;

    ctx.save();
    this.fx.applyShake(ctx);
    ctx.translate(0, -this.cameraY);

    ctx.strokeStyle = this.palette.border;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(LEFT_WALL, 260);
    ctx.lineTo(LEFT_WALL, this.courseHeight - 80);
    ctx.lineTo(RIGHT_WALL, this.courseHeight - 80);
    ctx.lineTo(RIGHT_WALL, 260);
    ctx.stroke();

    if (this.finishY >= viewTop && this.finishY <= viewBot) {
      const sqSize = 28;
      const cols = Math.floor((RIGHT_WALL - LEFT_WALL) / sqSize);
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < cols; col++) {
          ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#111827';
          ctx.fillRect(LEFT_WALL + col * sqSize, this.finishY + row * sqSize, sqSize, sqSize);
        }
      }
    }

    ctx.lineCap = 'round';
    for (const rail of this.rails) {
      if (Math.max(rail.ay, rail.by) < viewTop || Math.min(rail.ay, rail.by) > viewBot) continue;
      ctx.strokeStyle = rail.color;
      ctx.lineWidth = rail.thickness * 2;
      ctx.beginPath();
      ctx.moveTo(rail.ax, rail.ay);
      ctx.lineTo(rail.bx, rail.by);
      ctx.stroke();
    }

    for (const spn of this.spinners) {
      if (spn.y + spn.length < viewTop || spn.y - spn.length > viewBot) continue;
      ctx.save();
      ctx.strokeStyle = spn.color;
      ctx.lineWidth = spn.thickness * 2;
      ctx.lineCap = 'round';
      for (let b = 0; b < spn.blades; b++) {
        const theta = spn.angle + (b * Math.PI * 2) / spn.blades;
        ctx.beginPath();
        ctx.moveTo(spn.x, spn.y);
        ctx.lineTo(spn.x + Math.cos(theta) * spn.length, spn.y + Math.sin(theta) * spn.length);
        ctx.stroke();
      }
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(spn.x, spn.y, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const b of this.bumpers) {
      if (b.y + b.radius < viewTop || b.y - b.radius > viewBot) continue;
      ctx.save();
      if (b.flash > 0.1) {
        ctx.globalAlpha = 0.28 * b.flash;
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radius * 1.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = b.flash > 0.25 ? '#ffffff' : b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    const denseMode = this.marbles.length > 24;
    const showLabels = !denseMode && this.config.showLabels !== false;
    for (const m of this.marbles) {
      if (m.y + m.radius < viewTop || m.y - m.radius > viewBot) continue;
      if (!denseMode && m.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = m.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < m.trail.length; i++) {
          const t = i / m.trail.length;
          ctx.globalAlpha = t * 0.32;
          ctx.lineWidth = Math.max(2, m.radius * 1.1 * t);
          ctx.beginPath();
          ctx.moveTo(m.trail[i - 1].x, m.trail[i - 1].y);
          ctx.lineTo(m.trail[i].x, m.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
      ctx.fill();
      if (!denseMode) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.stroke();
      }

      if (showLabels) {
        ctx.fillStyle = '#090b14';
        ctx.font = `900 ${Math.round(m.radius * 0.95)}px "Inter", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(m.id), m.x, m.y + 1);
      }
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const standings = [...this.marbles].sort((a, b) => {
      if (a.finished && b.finished) return a.finishRank - b.finishRank;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.y - a.y;
    });

    const lead = standings[0];
    const leadProgress = lead
      ? clamp(Math.round(((lead.y - START_Y) / (this.finishY - START_Y)) * 100), 0, 100)
      : 0;

    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      this.finishedCount > 0 ? `WINNER: MARBLE #${standings[0].id}` : `RACE PROGRESS: ${leadProgress}%`
    );

    ctx.save();
    drawRoundRectPath(ctx, 108, 1405, 290, 160, 20);
    ctx.fillStyle = 'rgba(6, 8, 20, 0.72)';
    ctx.fill();
    ctx.strokeStyle = this.palette.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = '800 22px "Inter", system-ui, sans-serif';
    ctx.fillStyle = this.palette.mutedText;
    ctx.textAlign = 'left';
    ctx.fillText('TOP STANDINGS', 132, 1440);

    const topN = standings.slice(0, 3);
    topN.forEach((m, idx) => {
      const y = 1478 + idx * 36;
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(146, y - 6, 11, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = this.palette.text;
      ctx.font = '800 24px "Inter", system-ui, sans-serif';
      const status = m.finished ? 'FIN' : `${clamp(Math.round(((m.y - START_Y) / (this.finishY - START_Y)) * 100), 0, 99)}%`;
      ctx.fillText(`${idx + 1}. #${m.id}`, 170, y);
      ctx.fillStyle = this.palette.mutedText;
      ctx.textAlign = 'right';
      ctx.fillText(status, 376, y);
      ctx.textAlign = 'left';
    });
    ctx.restore();

    ctx.restore();
  }
}
