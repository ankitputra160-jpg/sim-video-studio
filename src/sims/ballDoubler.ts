import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, FlatSpatialHash, isAngleInArc, normalizeAngle } from '../engine/physics';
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
const CY = 1030;
const RING_R = 425;
const ELLIPSE_RX = 335;
const ELLIPSE_RY = 545;
const MAX_CAPACITY = 2048;
const TRAIL_PTS = 10;

export class BallDoublerSim implements Simulation {
  public readonly id = 'ballDoubler';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private hash = new FlatSpatialHash(1080, 1920, 36, MAX_CAPACITY);

  private count = 0;
  private xs = new Float32Array(MAX_CAPACITY);
  private ys = new Float32Array(MAX_CAPACITY);
  private vxs = new Float32Array(MAX_CAPACITY);
  private vys = new Float32Array(MAX_CAPACITY);
  private radii = new Float32Array(MAX_CAPACITY);
  private cooldowns = new Float32Array(MAX_CAPACITY);
  private colorIdxs = new Uint8Array(MAX_CAPACITY);

  private trailX = new Float32Array(128 * TRAIL_PTS);
  private trailY = new Float32Array(128 * TRAIL_PTS);
  private trailLen = new Uint8Array(128);

  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private arenaShape = 'ellipse';
  private effectiveRadius = 15;
  private effectiveMaxBalls = 128;
  private gateAngle = -Math.PI * 0.5;
  private gateSpan = (68 * Math.PI) / 180;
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
    this.arenaShape = String(config.arenaShape ?? 'ellipse');
    this.gateAngle = this.rng.range(0, Math.PI * 2);
    this.noteStep = 0;
    this.pulse = 0;
    this.maxReached = false;
    this.outroTimer = 0;

    this.effectiveMaxBalls = clamp(Math.round(Number(config.maxBalls ?? 128)), 12, 2000);
    const requestedR = clamp(Number(config.ballSize ?? 15), 4, 26);
    const maxSafeR = Math.sqrt((RING_R * RING_R * 0.44) / this.effectiveMaxBalls);
    this.effectiveRadius = clamp(Math.min(requestedR, maxSafeR), 4.5, 26);

    const startCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 16);
    const baseSpeed = 580 * clamp(config.speed, 0.35, 2.4);

    for (let i = 0; i < startCount; i++) {
      const a = -Math.PI * 0.22 + this.rng.range(-0.28, 0.28);
      const offset = startCount > 1 ? 30 : 0;
      const slot = (i / startCount) * Math.PI * 2;
      this.spawnBall(
        CX + Math.cos(slot) * offset,
        CY - 120 + Math.sin(slot) * offset,
        Math.cos(a) * baseSpeed,
        Math.sin(a) * baseSpeed,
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
    const gravity = this.config.gravity * 640;
    const restitution = clamp(this.config.bounce, 0.7, 1.1);
    const gateSpeed = clamp(Number(this.config.gateSpeed ?? 1.2), 0.2, 3.0) * speedMult;
    const triggerMode = String(this.config.triggerMode ?? 'gate');
    const denseMode = this.count > 120;

    this.pulse = Math.max(0, this.pulse - dt * 3);
    this.gateAngle = normalizeAngle(this.gateAngle + gateSpeed * effDt);

    const minSp = 310 * speedMult;
    const maxSp = 1100 * speedMult;
    const prevCount = this.count;
    const rx = this.arenaShape === 'ellipse' ? ELLIPSE_RX : RING_R;
    const ry = this.arenaShape === 'ellipse' ? ELLIPSE_RY : RING_R;

    // Focal golden target portals inside ellipse/circle (top and bottom foci)
    const foci = [
      { x: CX, y: CY - ry * 0.62 },
      { x: CX, y: CY + ry * 0.62 },
    ];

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

      // Check passing through focal multiplier ring
      if (triggerMode === 'gate' && this.cooldowns[i] <= 0 && this.count < this.effectiveMaxBalls) {
        for (const f of foci) {
          if (Math.hypot(x - f.x, y - f.y) < r + 24) {
            this.cooldowns[i] = this.effectiveMaxBalls > 250 ? 0.22 : 0.45;
            this.noteStep++;
            this.pulse = 0.6;
            const splitA = Math.atan2(vy, vx) + this.rng.range(0.28, 0.6) * (this.count % 2 === 0 ? 1 : -1);
            const curSp = Math.hypot(vx, vy);
            const newColor = (this.colorIdxs[i] + 1) % this.palette.colors.length;
            this.spawnBall(x, y, Math.cos(splitA) * curSp, Math.sin(splitA) * curSp, newColor, 0.35);
            if (!denseMode || (this.count & 7) === 0) {
              audioTrigger({
                type: 'double',
                profile: 'bubble',
                intensity: 0.8,
                noteIndex: this.noteStep,
                pan: clamp((x - CX) / 400, -0.85, 0.85),
              });
            }
            break;
          }
        }
      }

      // Arena boundary bounce (ellipse / circle)
      const normX = (x - CX) / Math.max(40, rx - r);
      const normY = (y - CY) / Math.max(40, ry - r);
      const eDist = Math.hypot(normX, normY);

      if (eDist >= 1) {
        const bx = CX + (normX / eDist) * (rx - r);
        const by = CY + (normY / eDist) * (ry - r);
        x = bx;
        y = by;

        // Inward ellipse normal
        const gnx = -(bx - CX) / (rx * rx);
        const gny = -(by - CY) / (ry * ry);
        const gLen = Math.hypot(gnx, gny) || 1;
        const nx = gnx / gLen;
        const ny = gny / gLen;

        const vDotN = vx * nx + vy * ny;
        if (vDotN < 0) {
          vx -= (1 + restitution) * vDotN * nx;
          vy -= (1 + restitution) * vDotN * ny;
          vx += this.rng.range(-24, 24);

          // Record exact bounce point in luminous razor-sharp tracer ribbon
          if (!denseMode && i < 128) {
            const base = i * TRAIL_PTS;
            const len = this.trailLen[i];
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

          const theta = normalizeAngle(Math.atan2(y - CY, x - CX));
          const gateStart = normalizeAngle(this.gateAngle - this.gateSpan * 0.5);
          const hitWallSplit = triggerMode === 'wall' || isAngleInArc(theta, gateStart, this.gateSpan);

          if (hitWallSplit && this.cooldowns[i] <= 0 && this.count < this.effectiveMaxBalls) {
            this.cooldowns[i] = this.effectiveMaxBalls > 250 ? 0.16 : 0.42;
            this.noteStep++;
            this.pulse = 0.7;
            if (!denseMode) this.fx.addShake(3.5);

            const splitA =
              Math.atan2(vy, vx) + this.rng.range(0.24, 0.55) * (this.count % 2 === 0 ? 1 : -1);
            const curSp = Math.hypot(vx, vy);
            const newColor = (this.colorIdxs[i] + 1) % this.palette.colors.length;
            this.spawnBall(
              x + nx * (r * 0.7),
              y + ny * (r * 0.7),
              Math.cos(splitA) * curSp,
              Math.sin(splitA) * curSp,
              newColor,
              this.effectiveMaxBalls > 250 ? 0.2 : 0.48
            );

            if (!denseMode || (this.count & 7) === 0) {
              spawnParticles(
                this.particles,
                x,
                y,
                this.palette.colors[newColor],
                denseMode ? 2 : 5,
                () => this.rng.next(),
                120,
                320,
                2.5,
                5.5,
                0.4
              );
              audioTrigger({
                type: 'double',
                profile: 'bubble',
                intensity: 0.85,
                noteIndex: this.noteStep,
                pan: clamp((x - CX) / 400, -0.85, 0.85),
              });
            }
          } else if (!denseMode || (i & 15) === 0) {
            audioTrigger({
              type: 'bounce',
              profile: 'bubble',
              intensity: clamp(Math.abs(vDotN) / 850, 0.25, 0.75),
              noteIndex: ++this.noteStep,
              pan: clamp((x - CX) / 400, -0.85, 0.85),
            });
          }
        }
      }

      this.xs[i] = x;
      this.ys[i] = y;
      this.vxs[i] = vx;
      this.vys[i] = vy;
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

    this.hash.resolveFlatCircles(
      this.count,
      this.xs,
      this.ys,
      this.vxs,
      this.vys,
      this.radii,
      Math.min(0.96, restitution)
    );

    stepParticles(this.particles, effDt, gravity * 0.25);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(ctx, 1080, 1920, '#020306', '#000000', 'rgba(34, 211, 238, 0.08)', this.pulse * 0.15);

    ctx.save();
    this.fx.applyShake(ctx);

    const rx = this.arenaShape === 'ellipse' ? ELLIPSE_RX : RING_R;
    const ry = this.arenaShape === 'ellipse' ? ELLIPSE_RY : RING_R;
    const triggerMode = String(this.config.triggerMode ?? 'gate');

    // 1. Razor-crisp Neon Arena Outline
    ctx.save();
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.22)';
    ctx.beginPath();
    ctx.ellipse(CX, CY, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 4.5;
    ctx.strokeStyle = '#2dd4bf';
    ctx.stroke();

    // Two subtle golden multiplier focal rings inside
    if (triggerMode === 'gate') {
      for (const fy of [CY - ry * 0.62, CY + ry * 0.62]) {
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(CX, fy, 22, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 2. Luminous Geometric Bounce Ribbons (connect bounce vertices cleanly -> active ball)
    const denseMode = this.count > 120;
    if (!denseMode) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < this.count; i++) {
        const len = this.trailLen[i];
        if (len === 0) continue;
        const base = i * TRAIL_PTS;
        const col = this.palette.colors[this.colorIdxs[i]];
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.6;
        ctx.globalAlpha = 0.42;
        ctx.beginPath();
        ctx.moveTo(this.trailX[base], this.trailY[base]);
        for (let t = 1; t < len; t++) {
          ctx.lineTo(this.trailX[base + t], this.trailY[base + t]);
        }
        ctx.lineTo(this.xs[i], this.ys[i]);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Batch-render luminous balls
    const numColors = this.palette.colors.length;
    const TWO_PI = Math.PI * 2;
    if (!denseMode) {
      for (let i = 0; i < this.count; i++) {
        drawGlowCircle(
          ctx,
          this.xs[i],
          this.ys[i],
          this.radii[i],
          this.palette.colors[this.colorIdxs[i]],
          1.85,
          0.65
        );
      }
    } else {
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
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const title = this.config.titleText?.trim() || 'Will they all hit the same point?';
    drawTitleBanner(ctx, 1080, title, this.palette, undefined, 210);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 32px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#2dd4bf';
    ctx.fillText(`balls: ${this.count} / ${this.effectiveMaxBalls}`, CX, 282);
    ctx.restore();

    ctx.restore();
  }
}
