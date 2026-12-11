import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, resolveCircleSegment } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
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

interface SpiralSegment {
  r1: number;
  a1: number;
  r2: number;
  a2: number;
  hp: number;
  maxHp: number;
  color: string;
  broken: boolean;
  flash: number;
}

interface SpiralOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
}

const CX = 540;
const CY = 960;
const OUTER_BOUND_R = 475;

export class SpiralShatterSim implements Simulation {
  public readonly id = 'spiralShatter';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private segments: SpiralSegment[] = [];
  private orbs: SpiralOrb[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private rotAngle = 0;
  private brokenCount = 0;
  private noteStep = 0;
  private pulse = 0;
  private won = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.segments = [];
    this.orbs = [];
    this.particles = [];
    this.labels = [];
    this.rotAngle = 0;
    this.brokenCount = 0;
    this.noteStep = 0;
    this.pulse = 0;
    this.won = false;
    this.outroTimer = 0;

    const turns = clamp(Number(config.spiralTurns ?? 3.8), 2.0, 8.0);
    const segHp = clamp(Math.round(Number(config.segmentHealth ?? 1)), 1, 4);
    const segCount = Math.round(turns * 16);
    const minR = 95;
    const maxR = 445;

    for (let i = 0; i < segCount; i++) {
      const t1 = i / segCount;
      const t2 = (i + 1) / segCount;
      const r1 = minR + t1 * (maxR - minR);
      const r2 = minR + t2 * (maxR - minR);
      const a1 = t1 * turns * Math.PI * 2;
      const a2 = t2 * turns * Math.PI * 2;

      this.segments.push({
        r1,
        a1,
        r2,
        a2,
        hp: segHp,
        maxHp: segHp,
        color: this.palette.colors[Math.floor((i / segCount) * 8) % this.palette.colors.length],
        broken: false,
        flash: 0,
      });
    }

    const count = clamp(Math.round(Number(config.ballCount ?? 2)), 1, 12);
    const orbRadius = clamp(Number(config.carveRadius ?? 18), 10, 30);
    const speed = 410 * clamp(config.speed, 0.35, 2.5);

    for (let i = 0; i < count; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const offset = count > 1 ? 26 : 0;
      const slot = (i / count) * Math.PI * 2;
      this.orbs.push({
        x: CX + Math.cos(slot) * offset,
        y: CY + Math.sin(slot) * offset,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: orbRadius,
        color: this.palette.colors[(i * 2) % this.palette.colors.length],
        trail: [],
      });
    }
  }

  isFinished(): boolean {
    return this.won && this.outroTimer >= 1.25;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.won) {
      this.outroTimer += dt;
    }
    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const rotSpeed = clamp(Number(this.config.rotSpeed ?? 0.9), 0.1, 2.5) * speedMult;
    const gravity = this.config.gravity * 650;
    const restitution = clamp(this.config.bounce, 0.65, 1.12);

    this.pulse = Math.max(0, this.pulse - dt * 3.5);
    this.rotAngle += rotSpeed * effDt;

    for (const seg of this.segments) {
      seg.flash = Math.max(0, seg.flash - dt * 4);
    }

    for (const orb of this.orbs) {
      orb.vy += gravity * effDt;
      const curSp = Math.hypot(orb.vx, orb.vy);
      const minSp = 330 * speedMult;
      const maxSp = 1150 * speedMult;
      if (curSp < minSp && curSp > 1e-4) {
        orb.vx = (orb.vx / curSp) * minSp;
        orb.vy = (orb.vy / curSp) * minSp;
      } else if (curSp > maxSp) {
        orb.vx = (orb.vx / curSp) * maxSp;
        orb.vy = (orb.vy / curSp) * maxSp;
      }

      orb.x += orb.vx * effDt;
      orb.y += orb.vy * effDt;

      const pan = clamp((orb.x - CX) / 450, -0.85, 0.85);

      for (const seg of this.segments) {
        if (seg.broken) continue;
        const ax = CX + Math.cos(seg.a1 + this.rotAngle) * seg.r1;
        const ay = CY + Math.sin(seg.a1 + this.rotAngle) * seg.r1;
        const bx = CX + Math.cos(seg.a2 + this.rotAngle) * seg.r2;
        const by = CY + Math.sin(seg.a2 + this.rotAngle) * seg.r2;

        const impact = resolveCircleSegment(orb, ax, ay, bx, by, 7, restitution);
        if (impact > 10) {
          seg.hp--;
          seg.flash = 1;
          this.noteStep++;

          const mx = (ax + bx) * 0.5;
          const my = (ay + by) * 0.5;

          if (seg.hp <= 0) {
            seg.broken = true;
            this.brokenCount++;
            this.pulse = Math.max(this.pulse, 0.45);
            this.fx.addShake(4);
            spawnParticles(
              this.particles,
              mx,
              my,
              seg.color,
              6,
              () => this.rng.next(),
              120,
              360,
              2.5,
              6,
              0.45
            );
            audioTrigger({
              type: 'spiral',
              profile: 'spiral',
              intensity: clamp(impact / 650, 0.45, 0.95),
              noteIndex: this.noteStep,
              pan,
            });
          } else {
            audioTrigger({
              type: 'bounce',
              profile: 'spiral',
              intensity: clamp(impact / 700, 0.3, 0.7),
              noteIndex: this.noteStep,
              pan,
            });
          }
          break;
        }
      }

      const dx = orb.x - CX;
      const dy = orb.y - CY;
      const dist = Math.hypot(dx, dy);
      if (!this.won && dist >= 445 && this.brokenCount >= Math.floor(this.segments.length * 0.3)) {
        for (const rem of this.segments) {
          if (!rem.broken) {
            rem.broken = true;
            this.brokenCount++;
          }
        }
      }
      if (dist + orb.radius > OUTER_BOUND_R) {
        const nx = dist > 1e-5 ? -dx / dist : 0;
        const ny = dist > 1e-5 ? -dy / dist : -1;
        orb.x = CX - nx * (OUTER_BOUND_R - orb.radius);
        orb.y = CY - ny * (OUTER_BOUND_R - orb.radius);
        const vDotN = orb.vx * nx + orb.vy * ny;
        if (vDotN < 0) {
          orb.vx -= (1 + restitution) * vDotN * nx;
          orb.vy -= (1 + restitution) * vDotN * ny;
        }
      }

      const last = orb.trail[orb.trail.length - 1];
      if (!last || Math.hypot(orb.x - last.x, orb.y - last.y) > 5) {
        orb.trail.push({ x: orb.x, y: orb.y });
        if (orb.trail.length > 18) orb.trail.shift();
      }
    }

    if (this.brokenCount >= this.segments.length && !this.won) {
      this.won = true;
      this.fx.addShake(15);
      this.fx.triggerSlowMo(0.6, 0.42);
      this.labels.push({
        x: CX,
        y: CY,
        vy: -40,
        text: 'SPIRAL CLEARED!',
        color: this.palette.accent,
        size: 58,
        life: 1.8,
        maxLife: 1.8,
      });
      audioTrigger({ type: 'win', profile: 'spiral', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
    }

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
    ctx.strokeStyle = this.palette.border;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(CX, CY, OUTER_BOUND_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.lineCap = 'round';
    for (const seg of this.segments) {
      if (seg.broken) continue;
      const ax = CX + Math.cos(seg.a1 + this.rotAngle) * seg.r1;
      const ay = CY + Math.sin(seg.a1 + this.rotAngle) * seg.r1;
      const bx = CX + Math.cos(seg.a2 + this.rotAngle) * seg.r2;
      const by = CY + Math.sin(seg.a2 + this.rotAngle) * seg.r2;

      ctx.strokeStyle = seg.flash > 0.2 ? '#ffffff' : seg.color;
      ctx.lineWidth = seg.hp > 1 ? 14 : 10;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.restore();

    for (const orb of this.orbs) {
      if (orb.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = orb.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < orb.trail.length; i++) {
          const t = i / orb.trail.length;
          ctx.globalAlpha = t * 0.45;
          ctx.lineWidth = orb.radius * 1.3 * t;
          ctx.beginPath();
          ctx.moveTo(orb.trail[i - 1].x, orb.trail[i - 1].y);
          ctx.lineTo(orb.trail[i].x, orb.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }
      drawGlowCircle(ctx, orb.x, orb.y, orb.radius, orb.color, 1.65, 0.85);
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.beginPath();
      ctx.arc(orb.x - orb.radius * 0.25, orb.y - orb.radius * 0.25, orb.radius * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const pct = this.segments.length > 0 ? Math.round((this.brokenCount / this.segments.length) * 100) : 100;
    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      `CARVED: ${pct}%  •  ${this.brokenCount} / ${this.segments.length}`
    );

    ctx.restore();
  }
}
