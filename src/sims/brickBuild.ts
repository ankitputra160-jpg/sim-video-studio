import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, lerp } from '../engine/physics';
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

interface BrickSlot {
  index: number;
  targetX: number;
  targetY: number;
  startX: number;
  startY: number;
  w: number;
  h: number;
  color: string;
  state: 'queued' | 'flying' | 'locked';
  progress: number;
  flash: number;
}

const CX = 540;
const CY = 960;

export class BrickBuildSim implements Simulation {
  public readonly id = 'brickBuild';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private bricks: BrickSlot[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private nextQueueIdx = 0;
  private spawnTimer = 0;
  private lockedCount = 0;
  private pulse = 0;
  private completed = false;
  private outroTimer = 0;
  private wavePhase = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.bricks = [];
    this.particles = [];
    this.labels = [];
    this.nextQueueIdx = 0;
    this.spawnTimer = 0.05;
    this.lockedCount = 0;
    this.pulse = 0;
    this.completed = false;
    this.outroTimer = 0;
    this.wavePhase = 0;

    const density = clamp(Math.round(Number(config.gridDensity ?? 9)), 6, 20);
    const pattern = String(config.patternType ?? 'mandala');
    const mirror = config.mirrorSymmetry !== false;

    const areaW = 800;
    const cellW = areaW / density;
    const cellH = cellW * 0.72;
    const startX = CX - areaW * 0.5;
    const startY = CY - (density * cellH) * 0.5;

    const rawSlots: Array<{ col: number; row: number; dist: number; ringColorIdx: number }> = [];

    for (let r = 0; r < density; r++) {
      for (let c = 0; c < density; c++) {
        const nx = (c + 0.5) / density - 0.5;
        const ny = (r + 0.5) / density - 0.5;
        const radial = Math.hypot(nx, ny);
        const manhattan = Math.abs(nx) + Math.abs(ny);

        let include = false;
        let ringColorIdx = 0;

        if (pattern === 'diamond') {
          include = manhattan <= 0.52;
          ringColorIdx = Math.floor(manhattan * 12);
        } else if (pattern === 'tower') {
          const halfWidth = 0.1 + (r / density) * 0.44;
          include = Math.abs(nx) <= halfWidth;
          ringColorIdx = density - r;
        } else if (pattern === 'spiralGrid') {
          include = true;
          ringColorIdx = Math.floor((Math.atan2(ny, nx) + Math.PI) * 2 + radial * 6);
        } else {
          include = radial <= 0.52 && (Math.floor(radial * 10) % 2 === 0 || Math.abs(nx) < 0.12 || Math.abs(ny) < 0.12);
          ringColorIdx = Math.floor(radial * 14);
        }

        if (include) {
          rawSlots.push({ col: c, row: r, dist: radial, ringColorIdx });
        }
      }
    }

    if (pattern === 'tower') {
      rawSlots.sort((a, b) => b.row - a.row || Math.abs(a.col - density / 2) - Math.abs(b.col - density / 2));
    } else {
      rawSlots.sort((a, b) => a.dist - b.dist || a.row - b.row);
    }

    rawSlots.forEach((slot, idx) => {
      const tx = startX + slot.col * cellW + 3;
      const ty = startY + slot.row * cellH + 3;
      const dispenserX = mirror
        ? (slot.col < density / 2 ? 120 : 960)
        : this.rng.pick([160, 540, 920]);
      this.bricks.push({
        index: idx,
        targetX: tx,
        targetY: ty,
        startX: dispenserX,
        startY: 360,
        w: cellW - 6,
        h: cellH - 6,
        color: this.palette.colors[Math.abs(slot.ringColorIdx) % this.palette.colors.length],
        state: 'queued',
        progress: 0,
        flash: 0,
      });
    });
  }

  isFinished(): boolean {
    return this.completed && this.outroTimer >= 1.5;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const buildSpeed = clamp(Number(this.config.buildSpeed ?? 1.25), 0.5, 3.0) * speedMult;
    const snapInterval = 0.085 / buildSpeed;
    const flyDuration = 0.24 / buildSpeed;

    const effDt = this.fx.step(dt, () => this.rng.next());
    this.pulse = Math.max(0, this.pulse - dt * 3.5);
    if (this.completed) {
      this.wavePhase += dt * 5;
      this.outroTimer += dt;
    }

    this.spawnTimer -= dt;
    while (this.spawnTimer <= 0 && this.nextQueueIdx < this.bricks.length) {
      this.bricks[this.nextQueueIdx].state = 'flying';
      this.nextQueueIdx++;
      this.spawnTimer += snapInterval;
    }

    for (const b of this.bricks) {
      b.flash = Math.max(0, b.flash - dt * 4.5);
      if (b.state === 'flying') {
        b.progress += dt / flyDuration;
        if (b.progress >= 1) {
          b.progress = 1;
          b.state = 'locked';
          b.flash = 1;
          this.lockedCount++;
          this.pulse = 0.35;
          this.fx.addShake(2.5);

          const cx = b.targetX + b.w * 0.5;
          const cy = b.targetY + b.h * 0.5;
          spawnParticles(
            this.particles,
            cx,
            cy,
            b.color,
            5,
            () => this.rng.next(),
            60,
            210,
            2,
            4.5,
            0.3
          );

          audioTrigger({
            type: 'snap',
            profile: 'asmr',
            intensity: 0.78,
            noteIndex: this.lockedCount,
            pan: clamp((cx - CX) / 420, -0.85, 0.85),
          });

          if (this.lockedCount >= this.bricks.length && !this.completed) {
            this.completed = true;
            this.fx.addShake(10);
            this.labels.push({
              x: CX,
              y: CY,
              vy: -35,
              text: 'BUILD COMPLETE!',
              color: this.palette.accent,
              size: 56,
              life: 2.0,
              maxLife: 2.0,
            });
            audioTrigger({ type: 'win', profile: 'asmr', intensity: 1, noteIndex: this.lockedCount + 2, pan: 0 });
          }
        }
      }
    }

    stepParticles(this.particles, effDt, 180);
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
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    for (const b of this.bricks) {
      if (b.state === 'queued') {
        drawRoundRectPath(ctx, b.targetX, b.targetY, b.w, b.h, 8);
        ctx.stroke();
      }
    }
    ctx.restore();

    for (const b of this.bricks) {
      if (b.state === 'queued') continue;

      let x = b.targetX;
      let y = b.targetY;
      let scale = 1;

      if (b.state === 'flying') {
        const ease = 1 - Math.pow(1 - b.progress, 3);
        x = lerp(b.startX, b.targetX, ease);
        y = lerp(b.startY, b.targetY, ease) - Math.sin(b.progress * Math.PI) * 55;
        scale = 0.7 + 0.3 * ease;
      } else if (this.completed) {
        const ripple = Math.sin(this.wavePhase - b.index * 0.18);
        if (ripple > 0.6) scale = 1 + (ripple - 0.6) * 0.2;
      }

      const cx = x + b.w * 0.5;
      const cy = y + b.h * 0.5;
      const dw = b.w * scale;
      const dh = b.h * scale;

      ctx.save();
      if (b.flash > 0.1 || b.state === 'flying') {
        ctx.globalAlpha = 0.25;
        drawRoundRectPath(ctx, cx - dw * 0.58, cy - dh * 0.58, dw * 1.16, dh * 1.16, 10);
        ctx.fillStyle = b.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      drawRoundRectPath(ctx, cx - dw * 0.5, cy - dh * 0.5, dw, dh, 8);
      ctx.fillStyle = b.flash > 0.35 ? '#ffffff' : b.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.stroke();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const pct = this.bricks.length > 0 ? Math.round((this.lockedCount / this.bricks.length) * 100) : 100;
    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      this.completed ? `100% COMPLETE (${this.bricks.length} BRICKS)` : `BUILDING: ${pct}%  •  ${this.lockedCount} / ${this.bricks.length}`
    );

    ctx.restore();
  }
}
