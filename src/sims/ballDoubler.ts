import { getPalette, type ColorPalette } from '../engine/palettes';
import {
  clamp,
  isAngleInArc,
  normalizeAngle,
  resolveCircleCircle,
  SpatialHashGrid,
} from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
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

interface DoublerBall {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  cooldown: number;
  trail: Array<{ x: number; y: number }>;
}

const CX = 540;
const CY = 960;
const RING_R = 425;

export class BallDoublerSim implements Simulation {
  public readonly id = 'ballDoubler';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private grid = new SpatialHashGrid<DoublerBall>(64);

  private balls: DoublerBall[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private nextId = 1;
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
    this.balls = [];
    this.particles = [];
    this.labels = [];
    this.nextId = 1;
    this.gateAngle = this.rng.range(0, Math.PI * 2);
    this.noteStep = 0;
    this.pulse = 0;
    this.maxReached = false;
    this.outroTimer = 0;

    const startCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 6);
    const radius = clamp(Number(config.ballSize ?? 17), 10, 26);
    const baseSpeed = 420 * clamp(config.speed, 0.35, 2.4);

    for (let i = 0; i < startCount; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const offset = startCount > 1 ? 35 : 0;
      const slot = (i / startCount) * Math.PI * 2;
      this.balls.push({
        id: this.nextId++,
        x: CX + Math.cos(slot) * offset,
        y: CY - 40 + Math.sin(slot) * offset,
        vx: Math.cos(a) * baseSpeed,
        vy: Math.sin(a) * baseSpeed - 60,
        radius,
        color: this.palette.colors[i % this.palette.colors.length],
        cooldown: 0.25,
        trail: [],
      });
    }
  }

  isFinished(): boolean {
    return this.maxReached && this.outroTimer >= 1.2;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.maxReached) {
      this.outroTimer += dt;
    }
    const speedMult = clamp(this.config.speed, 0.35, 2.4);
    const gravity = this.config.gravity * 760;
    const restitution = clamp(this.config.bounce, 0.6, 1.12);
    const maxBalls = clamp(Math.round(Number(this.config.maxBalls ?? 48)), 12, 64);
    const gateSpeed = clamp(Number(this.config.gateSpeed ?? 1.2), 0.2, 3.0) * speedMult;
    const triggerMode = String(this.config.triggerMode ?? 'gate');

    this.pulse = Math.max(0, this.pulse - dt * 3);
    this.gateAngle = normalizeAngle(this.gateAngle + gateSpeed * dt);

    const newlySpawned: DoublerBall[] = [];

    for (const b of this.balls) {
      b.cooldown = Math.max(0, b.cooldown - dt);
      b.vy += gravity * dt;

      const sp = Math.hypot(b.vx, b.vy);
      const minSp = 290 * speedMult;
      const maxSp = 1050 * speedMult;
      if (sp < minSp && sp > 1e-4) {
        b.vx = (b.vx / sp) * minSp;
        b.vy = (b.vy / sp) * minSp;
      } else if (sp > maxSp) {
        b.vx = (b.vx / sp) * maxSp;
        b.vy = (b.vy / sp) * maxSp;
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      const dx = b.x - CX;
      const dy = b.y - CY;
      const dist = Math.hypot(dx, dy);

      if (dist + b.radius >= RING_R) {
        const nx = dist > 1e-5 ? -dx / dist : 0;
        const ny = dist > 1e-5 ? -dy / dist : -1;
        b.x = CX - nx * (RING_R - b.radius);
        b.y = CY - ny * (RING_R - b.radius);

        const vDotN = b.vx * nx + b.vy * ny;
        if (vDotN < 0) {
          b.vx -= (1 + restitution) * vDotN * nx;
          b.vy -= (1 + restitution) * vDotN * ny;
          b.vx += this.rng.range(-30, 30);

          const theta = normalizeAngle(Math.atan2(dy, dx));
          const gateStart = normalizeAngle(this.gateAngle - this.gateSpan * 0.5);
          const hitMultiplier =
            triggerMode === 'wall' ? true : isAngleInArc(theta, gateStart, this.gateSpan);

          const pan = clamp((b.x - CX) / 420, -0.85, 0.85);

          if (hitMultiplier && b.cooldown <= 0 && this.balls.length + newlySpawned.length < maxBalls) {
            b.cooldown = 0.45;
            this.noteStep++;
            this.pulse = 0.7;

            const newColor = this.palette.colors[this.nextId % this.palette.colors.length];
            const splitAngle =
              Math.atan2(b.vy, b.vx) +
              this.rng.range(0.25, 0.55) * (this.nextId % 2 === 0 ? 1 : -1);
            const curSpeed = Math.hypot(b.vx, b.vy);
            newlySpawned.push({
              id: this.nextId++,
              x: b.x + nx * (b.radius * 0.6),
              y: b.y + ny * (b.radius * 0.6),
              vx: Math.cos(splitAngle) * curSpeed,
              vy: Math.sin(splitAngle) * curSpeed,
              radius: b.radius,
              color: newColor,
              cooldown: 0.55,
              trail: [],
            });

            spawnParticles(
              this.particles,
              b.x,
              b.y,
              newColor,
              6,
              () => this.rng.next(),
              120,
              360,
              3,
              6.5,
              0.45
            );

            audioTrigger({
              type: 'double',
              profile: 'bubble',
              intensity: 0.85,
              noteIndex: this.noteStep,
              pan,
            });
          } else {
            audioTrigger({
              type: 'bounce',
              profile: 'bubble',
              intensity: clamp(Math.abs(vDotN) / 850, 0.25, 0.75),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      }

      const last = b.trail[b.trail.length - 1];
      if (!last || Math.hypot(b.x - last.x, b.y - last.y) > 7) {
        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 10) b.trail.shift();
      }
    }

    if (newlySpawned.length > 0) {
      this.balls.push(...newlySpawned);
      if (this.balls.length >= maxBalls && !this.maxReached) {
        this.maxReached = true;
        this.labels.push({
          x: CX,
          y: CY,
          vy: -45,
          text: `${this.balls.length}x SWARM!`,
          color: this.palette.accent,
          size: 58,
          life: 1.6,
          maxLife: 1.6,
        });
        audioTrigger({ type: 'win', profile: 'bubble', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
      }
    }

    // Spatial hash O(N) broadphase for swarm collisions
    this.grid.forEachPair(this.balls, (a, b) => {
      resolveCircleCircle(a, b, Math.min(0.96, restitution));
    });

    stepParticles(this.particles, dt, gravity * 0.3);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.pulse);

    ctx.save();
    ctx.lineWidth = 14;
    ctx.strokeStyle = this.palette.border;
    ctx.beginPath();
    ctx.arc(CX, CY, RING_R, 0, Math.PI * 2);
    ctx.stroke();

    const triggerMode = String(this.config.triggerMode ?? 'gate');
    ctx.lineCap = 'round';
    ctx.strokeStyle = this.palette.accent;

    // Halo + solid arc (zero shadowBlur)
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

    for (const b of this.balls) {
      if (b.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = b.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < b.trail.length; i++) {
          const t = i / b.trail.length;
          ctx.globalAlpha = t * 0.35;
          ctx.lineWidth = b.radius * 1.2 * t;
          ctx.beginPath();
          ctx.moveTo(b.trail[i - 1].x, b.trail[i - 1].y);
          ctx.lineTo(b.trail[i].x, b.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(b.x - b.radius * 0.28, b.y - b.radius * 0.28, b.radius * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);

    const maxBalls = clamp(Math.round(Number(this.config.maxBalls ?? 48)), 12, 64);
    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      `BALLS: ${this.balls.length} / ${maxBalls}`
    );

    ctx.restore();
  }
}
