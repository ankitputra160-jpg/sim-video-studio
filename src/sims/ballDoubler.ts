import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, FlatSpatialHash, isAngleInArc, normalizeAngle } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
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

const CX = 540;
const CY = 960;
const RING_R = 425;
const MAX_CAPACITY = 2048;
const TRAIL_PTS = 8;

export class BallDoublerSim implements Simulation {
  public readonly id = 'ballDoubler';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private hash = new FlatSpatialHash(1080, 1920, 36, MAX_CAPACITY);

  // Zero-GC TypedArray pools for up to 2,000+ active balls
  private count = 0;
  private xs = new Float32Array(MAX_CAPACITY);
  private ys = new Float32Array(MAX_CAPACITY);
  private vxs = new Float32Array(MAX_CAPACITY);
  private vys = new Float32Array(MAX_CAPACITY);
  private radii = new Float32Array(MAX_CAPACITY);
  private cooldowns = new Float32Array(MAX_CAPACITY);
  private colorIdxs = new Uint8Array(MAX_CAPACITY);

  // Trail ring buffer used only when count <= 120 for mobile 60fps
  private trailX = new Float32Array(128 * TRAIL_PTS);
  private trailY = new Float32Array(128 * TRAIL_PTS);
  private trailLen = new Uint8Array(128);

  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private effectiveRadius = 16;
  private effectiveMaxBalls = 64;
  private gateAngle = 0;
  private gateSpan = (76 * Math.PI) / 180;
  private noteStep = 0;
  private pulse = 0;
  private maxReached = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.labels = [];

    this.count = 0;
    this.trailLen.fill(0);
    this.gateAngle = this.rng.range(0, Math.PI * 2);
    this.noteStep = 0;
    this.pulse = 0;
    this.maxReached = false;
    this.outroTimer = 0;

    this.effectiveMaxBalls = clamp(Math.round(Number(config.maxBalls ?? 64)), 12, 2000);
    const requestedR = clamp(Number(config.ballSize ?? 16), 4, 26);
    // Auto-fit ball radius when maxBalls is in the hundreds/thousands so swarm fits comfortably in ring
    const maxSafeR = Math.sqrt((RING_R * RING_R * 0.46) / this.effectiveMaxBalls);
    this.effectiveRadius = clamp(Math.min(requestedR, maxSafeR), 4.5, 26);

    const startCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 16);
    const baseSpeed = 420 * clamp(config.speed, 0.35, 2.4);

    for (let i = 0; i < startCount; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const offset = startCount > 1 ? 38 : 0;
      const slot = (i / startCount) * Math.PI * 2;
      this.spawnBall(
        CX + Math.cos(slot) * offset,
        CY - 40 + Math.sin(slot) * offset,
        Math.cos(a) * baseSpeed,
        Math.sin(a) * baseSpeed - 60,
        i % this.palette.colors.length,
        0.2
      );
    }
  }

  private spawnBall(
    x: number,
    y: number,
    vx: number,
    vy: number,
    colorIdx: number,
    cooldown: number
  ): void {
    if (this.count >= MAX_CAPACITY || this.count >= this.effectiveMaxBalls) return;
    const idx = this.count++;
    this.xs[idx] = x;
    this.ys[idx] = y;
    this.vxs[idx] = vx;
    this.vys[idx] = vy;
    this.radii[idx] = this.effectiveRadius;
    this.colorIdxs[idx] = colorIdx % this.palette.colors.length;
    this.cooldowns[idx] = cooldown;
  }

  isFinished(): boolean {
    return this.maxReached && this.outroTimer >= 1.25;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.maxReached) {
      this.outroTimer += dt;
    }
    const effDt = this.fx.step(dt, () => this.rng.next());

    const speedMult = clamp(this.config.speed, 0.35, 2.4);
    const gravity = this.config.gravity * 760;
    const restitution = clamp(this.config.bounce, 0.6, 1.12);
    const gateSpeed = clamp(Number(this.config.gateSpeed ?? 1.2), 0.2, 3.0) * speedMult;
    const triggerMode = String(this.config.triggerMode ?? 'gate');
    const denseMode = this.count > 120;

    this.pulse = Math.max(0, this.pulse - dt * 3);
    this.gateAngle = normalizeAngle(this.gateAngle + gateSpeed * effDt);

    const minSp = 280 * speedMult;
    const maxSp = 1050 * speedMult;
    const prevCount = this.count;

    for (let i = 0; i < prevCount; i++) {
      if (this.cooldowns[i] > 0) this.cooldowns[i] -= effDt;
      this.vys[i] += gravity * effDt;

      let vx = this.vxs[i];
      let vy = this.vys[i];
      const sp = Math.hypot(vx, vy);
      if (sp < minSp && sp > 1e-4) {
        const s = minSp / sp;
        vx *= s;
        vy *= s;
      } else if (sp > maxSp) {
        const s = maxSp / sp;
        vx *= s;
        vy *= s;
      }

      let x = this.xs[i] + vx * effDt;
      let y = this.ys[i] + vy * effDt;
      const r = this.radii[i];

      const dx = x - CX;
      const dy = y - CY;
      const dist = Math.hypot(dx, dy);

      if (dist + r >= RING_R) {
        const nx = dist > 1e-5 ? -dx / dist : 0;
        const ny = dist > 1e-5 ? -dy / dist : -1;
        x = CX - nx * (RING_R - r);
        y = CY - ny * (RING_R - r);

        const vDotN = vx * nx + vy * ny;
        if (vDotN < 0) {
          vx -= (1 + restitution) * vDotN * nx;
          vy -= (1 + restitution) * vDotN * ny;
          vx += this.rng.range(-28, 28);

          const theta = normalizeAngle(Math.atan2(dy, dx));
          const gateStart = normalizeAngle(this.gateAngle - this.gateSpan * 0.5);
          const hitMultiplier =
            triggerMode === 'wall' ? true : isAngleInArc(theta, gateStart, this.gateSpan);

          if (hitMultiplier && this.cooldowns[i] <= 0 && this.count < this.effectiveMaxBalls) {
            this.cooldowns[i] = this.effectiveMaxBalls > 250 ? 0.16 : 0.42;
            this.noteStep++;
            this.pulse = 0.65;
            if (!denseMode) this.fx.addShake(4);

            const splitAngle =
              Math.atan2(vy, vx) + this.rng.range(0.24, 0.55) * (this.count % 2 === 0 ? 1 : -1);
            const curSpeed = Math.hypot(vx, vy);
            const newColorIdx = (this.colorIdxs[i] + 1) % this.palette.colors.length;
            this.spawnBall(
              x + nx * (r * 0.65),
              y + ny * (r * 0.65),
              Math.cos(splitAngle) * curSpeed,
              Math.sin(splitAngle) * curSpeed,
              newColorIdx,
              this.effectiveMaxBalls > 250 ? 0.2 : 0.5
            );

            if (!denseMode || (this.count & 7) === 0) {
              spawnParticles(
                this.particles,
                x,
                y,
                this.palette.colors[newColorIdx],
                denseMode ? 2 : 5,
                () => this.rng.next(),
                120,
                340,
                2.5,
                5.5,
                0.4
              );
              audioTrigger({
                type: 'double',
                profile: 'bubble',
                intensity: 0.82,
                noteIndex: this.noteStep,
                pan: clamp((x - CX) / 420, -0.85, 0.85),
              });
            }
          } else if (!denseMode || (i & 15) === 0) {
            audioTrigger({
              type: 'bounce',
              profile: 'bubble',
              intensity: clamp(Math.abs(vDotN) / 850, 0.25, 0.7),
              noteIndex: this.noteStep,
              pan: clamp((x - CX) / 420, -0.85, 0.85),
            });
          }
        }
      }

      this.xs[i] = x;
      this.ys[i] = y;
      this.vxs[i] = vx;
      this.vys[i] = vy;

      if (!denseMode && i < 128) {
        const len = this.trailLen[i];
        const base = i * TRAIL_PTS;
        if (len === 0 || Math.hypot(x - this.trailX[base + len - 1], y - this.trailY[base + len - 1]) > 7) {
          if (len < TRAIL_PTS) {
            this.trailX[base + len] = x;
            this.trailY[base + len] = y;
            this.trailLen[i] = len + 1;
          } else {
            for (let t = 0; t < TRAIL_PTS - 1; t++) {
              this.trailX[base + t] = this.trailX[base + t + 1];
              this.trailY[base + t] = this.trailY[base + t + 1];
            }
            this.trailX[base + TRAIL_PTS - 1] = x;
            this.trailY[base + TRAIL_PTS - 1] = y;
          }
        }
      }
    }

    if (this.count >= this.effectiveMaxBalls && !this.maxReached) {
      this.maxReached = true;
      this.fx.addShake(14);
      this.fx.triggerSlowMo(0.55, 0.45);
      this.labels.push({
        x: CX,
        y: CY,
        vy: -45,
        text: `${this.count}x SWARM!`,
        color: this.palette.accent,
        size: 62,
        life: 1.6,
        maxLife: 1.6,
      });
      audioTrigger({ type: 'win', profile: 'bubble', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
    }

    // Zero-GC O(N) spatial hash swarm collisions
    this.hash.resolveFlatCircles(
      this.count,
      this.xs,
      this.ys,
      this.vxs,
      this.vys,
      this.radii,
      Math.min(0.96, restitution)
    );

    stepParticles(this.particles, effDt, gravity * 0.3);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.pulse);

    ctx.save();
    this.fx.applyShake(ctx);

    ctx.save();
    ctx.lineWidth = 14;
    ctx.strokeStyle = this.palette.border;
    ctx.beginPath();
    ctx.arc(CX, CY, RING_R, 0, Math.PI * 2);
    ctx.stroke();

    const triggerMode = String(this.config.triggerMode ?? 'gate');
    ctx.lineCap = 'round';
    ctx.strokeStyle = this.palette.accent;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 30;
    ctx.beginPath();
    if (triggerMode === 'wall') {
      ctx.arc(CX, CY, RING_R, 0, Math.PI * 2);
    } else {
      ctx.arc(CX, CY, RING_R, this.gateAngle - this.gateSpan * 0.5, this.gateAngle + this.gateSpan * 0.5);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 18;
    ctx.stroke();
    ctx.restore();

    const denseMode = this.count > 120;
    if (!denseMode) {
      for (let i = 0; i < this.count; i++) {
        const len = this.trailLen[i];
        if (len > 1) {
          const base = i * TRAIL_PTS;
          ctx.save();
          ctx.strokeStyle = this.palette.colors[this.colorIdxs[i]];
          ctx.lineCap = 'round';
          for (let t = 1; t < len; t++) {
            const frac = t / len;
            ctx.globalAlpha = frac * 0.34;
            ctx.lineWidth = this.radii[i] * 1.15 * frac;
            ctx.beginPath();
            ctx.moveTo(this.trailX[base + t - 1], this.trailY[base + t - 1]);
            ctx.lineTo(this.trailX[base + t], this.trailY[base + t]);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // Batch-render balls grouped by palette color (minimal fillStyle switches for 2,000 balls)
    const numColors = this.palette.colors.length;
    const TWO_PI = Math.PI * 2;
    for (let c = 0; c < numColors; c++) {
      ctx.fillStyle = this.palette.colors[c];
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        if (this.colorIdxs[i] !== c) continue;
        const x = this.xs[i];
        const y = this.ys[i];
        const r = this.radii[i];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TWO_PI);
      }
      ctx.fill();
    }

    // Specular highlight dots when count is moderate
    if (this.count <= 260) {
      ctx.fillStyle = 'rgba(255,255,255,0.48)';
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const r = this.radii[i];
        const hx = this.xs[i] - r * 0.28;
        const hy = this.ys[i] - r * 0.28;
        const hr = r * 0.28;
        ctx.moveTo(hx + hr, hy);
        ctx.arc(hx, hy, hr, 0, TWO_PI);
      }
      ctx.fill();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      `BALLS: ${this.count} / ${this.effectiveMaxBalls}`
    );

    ctx.restore();
  }
}
