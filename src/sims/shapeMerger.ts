import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, FlatSpatialHash } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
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

const CX = 540;
const CY = 1000;
const CHAMBER_R = 385;
const MAX_BEADS = 1400;
const TIER_COLORS = ['#ea580c', '#84cc16', '#a855f7', '#06b6d4', '#f43f5e', '#fde047'];

export class ShapeMergerSim implements Simulation {
  public readonly id = 'shapeMerger';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new FlatSpatialHash(1080, 1920, 36, MAX_BEADS);

  private mode = 'crusher';
  private targetBurst = 850;
  private beadCount = 0;
  private burstDone = false;
  private outroTimer = 0;

  private bx = new Float32Array(MAX_BEADS);
  private by = new Float32Array(MAX_BEADS);
  private bvx = new Float32Array(MAX_BEADS);
  private bvy = new Float32Array(MAX_BEADS);
  private br = new Float32Array(MAX_BEADS);
  private bTier = new Uint8Array(MAX_BEADS);
  private bCooldown = new Float32Array(MAX_BEADS);

  private paddleAngle = 0;
  private paddleSpeed = 1.65;
  private splitPieces = 3;
  private spawnAccum = 0;
  private crushCount = 0;
  private ringStress = 0;
  private noteStep = 0;

  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.labels = [];

    this.mode = String(config.mergerMode ?? 'crusher');
    this.targetBurst = clamp(Math.round(Number(config.maxBalls ?? 750)), 180, 1300);
    this.paddleSpeed = clamp(Number(config.speed ?? 1), 0.35, 2.5) * 1.6;
    this.splitPieces = clamp(Math.round(Number(config.crushPieces ?? 3)), 2, 5);

    this.beadCount = 0;
    this.burstDone = false;
    this.outroTimer = 0;
    this.paddleAngle = 0.25;
    this.spawnAccum = 0;
    this.crushCount = 0;
    this.ringStress = 0;
    this.noteStep = 0;

    const initialCount = this.mode === 'crusher' ? 24 : 8;
    for (let i = 0; i < initialCount; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(30, CHAMBER_R - 70);
      this.spawnBead(
        CX + Math.cos(a) * r,
        CY + Math.sin(a) * r,
        this.rng.range(-180, 180),
        this.rng.range(-180, 180),
        this.mode === 'crusher' ? 14 : 26,
        i % 3 === 0 ? 1 : 0
      );
    }
  }

  private spawnBead(
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    tier: number
  ): void {
    if (this.beadCount >= MAX_BEADS) return;
    const idx = this.beadCount++;
    this.bx[idx] = x;
    this.by[idx] = y;
    this.bvx[idx] = vx;
    this.bvy[idx] = vy;
    this.br[idx] = radius;
    this.bTier[idx] = tier;
    this.bCooldown[idx] = 0.28;
  }

  isFinished(): boolean {
    return this.burstDone && this.outroTimer >= 1.8;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.burstDone) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const gravity = clamp(this.config.gravity, 0.2, 2.5) * 680;
    const bounce = clamp(this.config.bounce, 0.45, 1.05);

    if (!this.burstDone) {
      this.paddleAngle += this.paddleSpeed * effDt;
      this.spawnAccum += dt * (this.mode === 'crusher' ? 5.2 : 1.75) * speedMult;
      while (this.spawnAccum >= 1 && this.beadCount < this.targetBurst) {
        this.spawnAccum -= 1;
        const a = this.rng.range(-Math.PI * 0.72, -Math.PI * 0.28);
        const r = this.rng.range(0, 95);
        this.spawnBead(
          CX + Math.cos(a) * r,
          CY - 120 + Math.sin(a) * 35,
          this.rng.range(-210, 210),
          this.rng.range(80, 240),
          this.mode === 'crusher' ? 13.5 : 24,
          this.rng.next() < 0.2 ? 1 : 0
        );
      }
    }

    const jaws: Array<[number, number, number, number]> = [];
    if (this.mode === 'crusher' && !this.burstDone) {
      const boxR = 165;
      for (let k = 0; k < 4; k++) {
        const a = this.paddleAngle + (k * Math.PI) / 2;
        const cx = CX + Math.cos(a) * boxR;
        const cy = CY + Math.sin(a) * boxR;
        const tx = -Math.sin(a) * 82;
        const ty = Math.cos(a) * 82;
        jaws.push([cx - tx, cy - ty, cx + tx, cy + ty]);
      }
    }

    for (let i = 0; i < this.beadCount; i++) {
      if (this.bCooldown[i] > 0) this.bCooldown[i] -= dt;
      this.bvy[i] += gravity * effDt;

      if (this.mode === 'crusher' && !this.burstDone) {
        const dx = this.bx[i] - CX;
        const dy = this.by[i] - CY;
        const dist = Math.hypot(dx, dy) || 1;
        this.bvx[i] += (-dy / dist) * 180 * effDt;
        this.bvy[i] += (dx / dist) * 180 * effDt;
      }

      const sp = Math.hypot(this.bvx[i], this.bvy[i]);
      const maxSp = this.burstDone ? 1800 : 880 * speedMult;
      if (sp > maxSp) {
        const s = maxSp / sp;
        this.bvx[i] *= s;
        this.bvy[i] *= s;
      }

      this.bx[i] += this.bvx[i] * effDt;
      this.by[i] += this.bvy[i] * effDt;

      for (const [x1, y1, x2, y2] of jaws) {
        const abx = x2 - x1;
        const aby = y2 - y1;
        const lenSq = abx * abx + aby * aby || 1;
        const t = clamp(((this.bx[i] - x1) * abx + (this.by[i] - y1) * aby) / lenSq, 0, 1);
        const cx = x1 + abx * t;
        const cy = y1 + aby * t;
        const dx = this.bx[i] - cx;
        const dy = this.by[i] - cy;
        const minD = this.br[i] + 19;
        const dSq = dx * dx + dy * dy;
        if (dSq > 0.0001 && dSq < minD * minD) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          this.bx[i] += nx * (minD - d);
          this.by[i] += ny * (minD - d);
          const dot = this.bvx[i] * nx + this.bvy[i] * ny;
          if (dot < 0) {
            this.bvx[i] -= (1 + bounce) * dot * nx;
            this.bvy[i] -= (1 + bounce) * dot * ny;
            this.bvx[i] += -ny * 140;
            this.bvy[i] += nx * 140;

            if (this.bCooldown[i] <= 0 && this.beadCount < this.targetBurst) {
              this.bCooldown[i] = this.beadCount < 250 ? 1.15 : 0.72;
              this.crushCount++;
              const spawnN = Math.min(this.splitPieces - 1, this.targetBurst - this.beadCount);
              for (let p = 0; p < spawnN; p++) {
                this.spawnBead(
                  this.bx[i] + this.rng.range(-8, 8),
                  this.by[i] + this.rng.range(-8, 8),
                  this.bvx[i] + this.rng.range(-220, 220),
                  this.bvy[i] + this.rng.range(-220, 220),
                  13.5,
                  (this.bTier[i] + 1) % TIER_COLORS.length
                );
              }
              if ((this.crushCount & 3) === 0) {
                audioTrigger({
                  type: 'merge',
                  profile: 'bubble',
                  intensity: 0.65,
                  noteIndex: ++this.noteStep,
                  pan: clamp((this.bx[i] - CX) / CHAMBER_R, -0.8, 0.8),
                });
              }
            }
          }
        }
      }

      if (!this.burstDone) {
        const dx = this.bx[i] - CX;
        const dy = this.by[i] - CY;
        const d = Math.hypot(dx, dy);
        const r = this.br[i];
        if (d + r > CHAMBER_R && d > 1e-4) {
          const nx = dx / d;
          const ny = dy / d;
          this.bx[i] = CX + nx * (CHAMBER_R - r);
          this.by[i] = CY + ny * (CHAMBER_R - r);
          const dot = this.bvx[i] * nx + this.bvy[i] * ny;
          if (dot > 0) {
            this.bvx[i] -= (1 + bounce) * dot * nx;
            this.bvy[i] -= (1 + bounce) * dot * ny;
          }
        }
      }
    }

    this.grid.clear();
    for (let i = 0; i < this.beadCount; i++) {
      this.grid.insert(i, this.bx[i], this.by[i]);
    }
    this.grid.forEachPair((i, j) => {
      const dx = this.bx[j] - this.bx[i];
      const dy = this.by[j] - this.by[i];
      const minD = this.br[i] + this.br[j];
      const dSq = dx * dx + dy * dy;
      if (dSq <= 0.0001 || dSq >= minD * minD) return;
      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const ny = dy / d;
      const overlap = (minD - d) * 0.5;
      this.bx[i] -= nx * overlap;
      this.by[i] -= ny * overlap;
      this.bx[j] += nx * overlap;
      this.by[j] += ny * overlap;

      if (
        this.mode === 'dropMerge' &&
        !this.burstDone &&
        this.bTier[i] === this.bTier[j] &&
        this.bCooldown[i] <= 0 &&
        this.bCooldown[j] <= 0 &&
        this.bTier[i] < 6
      ) {
        this.bTier[i]++;
        this.br[i] = Math.min(72, this.br[i] * 1.24);
        this.bCooldown[i] = 0.25;
        const last = this.beadCount - 1;
        if (j !== last) {
          this.bx[j] = this.bx[last];
          this.by[j] = this.by[last];
          this.bvx[j] = this.bvx[last];
          this.bvy[j] = this.bvy[last];
          this.br[j] = this.br[last];
          this.bTier[j] = this.bTier[last];
          this.bCooldown[j] = this.bCooldown[last];
        }
        this.beadCount--;
        audioTrigger({
          type: 'merge',
          profile: 'bubble',
          intensity: 0.85,
          noteIndex: ++this.noteStep,
          pan: clamp((this.bx[i] - CX) / CHAMBER_R, -0.8, 0.8),
        });
        return;
      }

      const rvx = this.bvx[j] - this.bvx[i];
      const rvy = this.bvy[j] - this.bvy[i];
      const vDotN = rvx * nx + rvy * ny;
      if (vDotN < 0) {
        const imp = -(1 + bounce * 0.72) * vDotN * 0.5;
        this.bvx[i] -= imp * nx;
        this.bvy[i] -= imp * ny;
        this.bvx[j] += imp * nx;
        this.bvy[j] += imp * ny;
      }
    });

    this.ringStress = clamp(this.beadCount / this.targetBurst, 0, 1);

    let maxTier = 0;
    if (this.mode === 'dropMerge') {
      for (let i = 0; i < this.beadCount; i++) {
        if (this.bTier[i] > maxTier) maxTier = this.bTier[i];
      }
    }
    const dropWin = this.mode === 'dropMerge' && (maxTier >= 5 || this.beadCount >= 110);
    if (!this.burstDone && (this.beadCount >= this.targetBurst || dropWin)) {
      this.burstDone = true;
      this.fx.addShake(18);
      this.fx.triggerSlowMo(0.65, 0.42);
      for (let i = 0; i < this.beadCount; i++) {
        const dx = this.bx[i] - CX;
        const dy = this.by[i] - CY;
        const d = Math.hypot(dx, dy) || 1;
        const blast = 620 + this.rng.range(180, 680);
        this.bvx[i] = (dx / d) * blast;
        this.bvy[i] = (dy / d) * blast - 120;
      }
      spawnParticles(
        this.particles,
        CX,
        CY,
        '#fb923c',
        64,
        () => this.rng.next(),
        220,
        740,
        4,
        10,
        1.15
      );
      audioTrigger({ type: 'shatter', intensity: 1, noteIndex: this.noteStep + 5, pan: 0 });
      audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 8, pan: 0 });
      this.labels.push({
        x: CX,
        y: CY,
        vy: -55,
        text: 'CHAMBER BURST!',
        color: '#fde047',
        size: 64,
        life: 1.4,
        maxLife: 1.4,
      });
    }

    stepParticles(this.particles, effDt, 260);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(
      ctx,
      1080,
      1920,
      '#080510',
      '#040308',
      this.ringStress > 0.7 ? 'rgba(249, 115, 22, 0.16)' : 'rgba(139, 92, 246, 0.12)',
      this.burstDone ? 0.25 : 0
    );

    ctx.save();
    this.fx.applyShake(ctx);

    if (!this.burstDone) {
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.26)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        ctx.moveTo(CX + sx * CHAMBER_R * 0.71, CY + sy * CHAMBER_R * 0.71);
        ctx.lineTo(CX + sx * 620, CY + sy * 560);
      }
      ctx.stroke();

      ctx.fillStyle = '#030207';
      ctx.beginPath();
      ctx.arc(CX, CY, CHAMBER_R, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = this.ringStress > 0.85 ? '#f43f5e' : '#cbd5e1';
      ctx.lineWidth = 8 + this.ringStress * 6;
      ctx.beginPath();
      ctx.arc(CX, CY, CHAMBER_R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const tierBuckets: number[][] = Array.from({ length: TIER_COLORS.length }, () => []);
    for (let i = 0; i < this.beadCount; i++) {
      tierBuckets[this.bTier[i] % TIER_COLORS.length].push(i);
    }
    const drawHighlight = this.beadCount <= 420;
    for (let t = 0; t < tierBuckets.length; t++) {
      const list = tierBuckets[t];
      if (list.length === 0) continue;
      ctx.fillStyle = TIER_COLORS[t];
      ctx.beginPath();
      for (let k = 0; k < list.length; k++) {
        const idx = list[k];
        const x = this.bx[idx];
        const y = this.by[idx];
        const r = this.br[idx];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();

      if (drawHighlight) {
        ctx.fillStyle = 'rgba(255,255,255,0.42)';
        ctx.beginPath();
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          const x = this.bx[idx];
          const y = this.by[idx];
          const r = this.br[idx];
          ctx.moveTo(x - r * 0.25 + r * 0.28, y - r * 0.28);
          ctx.arc(x - r * 0.25, y - r * 0.28, r * 0.28, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }

    if (this.mode === 'crusher' && !this.burstDone) {
      const boxR = 165;
      ctx.save();
      ctx.lineCap = 'round';
      for (let k = 0; k < 4; k++) {
        const a = this.paddleAngle + (k * Math.PI) / 2;
        const cx = CX + Math.cos(a) * boxR;
        const cy = CY + Math.sin(a) * boxR;
        const tx = -Math.sin(a) * 82;
        const ty = Math.cos(a) * 82;
        ctx.lineWidth = 42;
        ctx.strokeStyle = '#18181b';
        ctx.beginPath();
        ctx.moveTo(cx - tx, cy - ty);
        ctx.lineTo(cx + tx, cy + ty);
        ctx.stroke();

        ctx.lineWidth = 30;
        ctx.strokeStyle = '#71717a';
        ctx.beginPath();
        ctx.moveTo(cx - tx, cy - ty);
        ctx.lineTo(cx + tx, cy + ty);
        ctx.stroke();

        ctx.lineWidth = 10;
        ctx.strokeStyle = '#d4d4d8';
        ctx.beginPath();
        ctx.moveTo(cx - tx * 0.88, cy - ty * 0.88);
        ctx.lineTo(cx + tx * 0.88, cy + ty * 0.88);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (this.beadCount < 160 && !this.burstDone) {
      drawGlowCircle(ctx, CX, CY, 16, this.palette.accent, 2.2, 0.22);
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const pct = Math.round(this.ringStress * 100);
    const title = this.config.titleText?.trim() || 'CAN THE CHAMBER HOLD?';
    drawTitleBanner(
      ctx,
      1080,
      title,
      this.palette,
      this.burstDone
        ? `BURST AT ${this.beadCount} SPHERES!`
        : `SPHERES: ${this.beadCount} / ${this.targetBurst}  •  PRESSURE ${pct}%`,
      210
    );

    ctx.restore();
  }
}
