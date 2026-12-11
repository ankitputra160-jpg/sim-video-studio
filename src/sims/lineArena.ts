import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, nearestPointOnSegment } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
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

interface TrailPoint {
  x: number;
  y: number;
  age: number;
}

interface LightAgent {
  id: number;
  x: number;
  y: number;
  angle: number;
  speed: number;
  color: string;
  alive: boolean;
  turnBias: number;
  steerTimer: number;
  trail: TrailPoint[];
  sampleDist: number;
}

const CX = 540;
const CY = 960;
const ARENA_HALF_W = 435;
const ARENA_HALF_H = 540;
const CIRCLE_R = 440;

export class LineArenaSim implements Simulation {
  public readonly id = 'lineArena';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private agents: LightAgent[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];
  private noteStep = 0;
  private pulse = 0;
  private elapsed = 0;
  private shrinkScale = 1;
  private winAnnounced = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.agents = [];
    this.particles = [];
    this.labels = [];
    this.noteStep = 0;
    this.pulse = 0;
    this.elapsed = 0;
    this.shrinkScale = 1;
    this.winAnnounced = false;
    this.outroTimer = 0;

    const count = clamp(Math.round(Number(config.ballCount ?? 6)), 2, 24);
    const baseSpeed = 340 * clamp(config.speed, 0.4, 2.2);
    const spawnR = 270;

    for (let i = 0; i < count; i++) {
      const slot = (i / count) * Math.PI * 2 + this.rng.range(-0.1, 0.1);
      const x = CX + Math.cos(slot) * spawnR;
      const y = CY + Math.sin(slot) * spawnR;
      const aimCenter = Math.atan2(CY - y, CX - x) + this.rng.range(-0.65, 0.65);

      this.agents.push({
        id: i + 1,
        x,
        y,
        angle: aimCenter,
        speed: baseSpeed * this.rng.range(0.95, 1.05),
        color: this.palette.colors[i % this.palette.colors.length],
        alive: true,
        turnBias: this.rng.chance(0.5) ? 1 : -1,
        steerTimer: this.rng.range(0.2, 0.8),
        trail: [{ x, y, age: 0 }],
        sampleDist: 0,
      });
    }
  }

  isFinished(): boolean {
    return this.winAnnounced && this.outroTimer >= 1.5;
  }

  private isInsideArena(x: number, y: number, margin = 12): boolean {
    const isCircle = String(this.config.arenaShape ?? 'box') === 'circle';
    if (isCircle) {
      return Math.hypot(x - CX, y - CY) < CIRCLE_R * this.shrinkScale - margin;
    }
    const hw = ARENA_HALF_W * this.shrinkScale;
    const hh = ARENA_HALF_H * this.shrinkScale;
    return (
      x > CX - hw + margin &&
      x < CX + hw - margin &&
      y > CY - hh + margin &&
      y < CY + hh - margin
    );
  }

  private isPointNearAnyTrail(x: number, y: number, self: LightAgent, threshold: number): boolean {
    const threshSq = threshold * threshold;
    for (const other of this.agents) {
      if (!other.alive) continue;
      const skipTail = other.id === self.id ? 8 : 0;
      const limit = other.trail.length - 1 - skipTail;
      for (let i = 0; i < limit; i++) {
        const p1 = other.trail[i];
        const p2 = other.trail[i + 1];
        const nearest = nearestPointOnSegment(x, y, p1.x, p1.y, p2.x, p2.y);
        const dx = x - nearest.x;
        const dy = y - nearest.y;
        if (dx * dx + dy * dy < threshSq) return true;
      }
    }
    return false;
  }

  private eliminate(agent: LightAgent, audioTrigger: AudioTriggerFn): void {
    if (!agent.alive) return;
    agent.alive = false;
    this.pulse = 0.85;
    this.noteStep++;
    this.fx.addShake(9);

    spawnParticles(
      this.particles,
      agent.x,
      agent.y,
      agent.color,
      24,
      () => this.rng.next(),
      140,
      540,
      3.5,
      8.5,
      0.75
    );

    this.labels.push({
      x: clamp(agent.x, 180, 900),
      y: clamp(agent.y, 440, 1460),
      vy: -85,
      text: `DEREZZED #${agent.id}`,
      color: agent.color,
      size: 34,
      life: 0.95,
      maxLife: 0.95,
    });

    audioTrigger({
      type: 'eliminate',
      profile: 'arena',
      intensity: 0.95,
      noteIndex: this.noteStep,
      pan: clamp((agent.x - CX) / 430, -0.85, 0.85),
    });
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.winAnnounced) {
      this.outroTimer += dt;
    } else if (this.elapsed > 9) {
      this.shrinkScale = clamp(1 - (this.elapsed - 9) * 0.032, 0.42, 1);
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    this.pulse = Math.max(0, this.pulse - dt * 3);
    const agility = clamp(Number(this.config.turnAgility ?? 3.6), 1.5, 6.5);
    const trailLife = clamp(Number(this.config.trailDuration ?? 5.5), 1.5, 12.0);
    const allowWrap = Boolean(this.config.allowWrap ?? false);
    const isCircle = String(this.config.arenaShape ?? 'box') === 'circle';

    for (const a of this.agents) {
      if (!a.alive) continue;

      for (const pt of a.trail) pt.age += effDt;
      while (a.trail.length > 2 && (a.trail[0].age > trailLife || a.trail.length > 120)) {
        a.trail.shift();
      }

      a.steerTimer -= effDt;
      if (a.steerTimer <= 0) {
        a.turnBias = this.rng.chance(0.5) ? 1 : -1;
        a.steerTimer = this.rng.range(0.35, 1.1);
      }

      const lookDist = 85;
      const aheadX = a.x + Math.cos(a.angle) * lookDist;
      const aheadY = a.y + Math.sin(a.angle) * lookDist;
      const dangerAhead =
        (!allowWrap && !this.isInsideArena(aheadX, aheadY, 22)) ||
        this.isPointNearAnyTrail(aheadX, aheadY, a, 24);

      if (dangerAhead) {
        const leftAngle = a.angle - 0.6;
        const rightAngle = a.angle + 0.6;
        const lx = a.x + Math.cos(leftAngle) * lookDist;
        const ly = a.y + Math.sin(leftAngle) * lookDist;
        const rx = a.x + Math.cos(rightAngle) * lookDist;
        const ry = a.y + Math.sin(rightAngle) * lookDist;
        const leftSafe = (allowWrap || this.isInsideArena(lx, ly, 20)) && !this.isPointNearAnyTrail(lx, ly, a, 22);
        const rightSafe = (allowWrap || this.isInsideArena(rx, ry, 20)) && !this.isPointNearAnyTrail(rx, ry, a, 22);

        if (leftSafe && !rightSafe) a.angle -= agility * effDt * 1.35;
        else if (rightSafe && !leftSafe) a.angle += agility * effDt * 1.35;
        else a.angle += a.turnBias * agility * effDt * 1.35;
      } else {
        a.angle += a.turnBias * 0.45 * agility * 0.35 * effDt;
      }

      const moveDist = a.speed * effDt;
      a.x += Math.cos(a.angle) * moveDist;
      a.y += Math.sin(a.angle) * moveDist;
      a.sampleDist += moveDist;

      if (a.sampleDist >= 10) {
        a.trail.push({ x: a.x, y: a.y, age: 0 });
        a.sampleDist = 0;
      }

      if (!this.isInsideArena(a.x, a.y, 10)) {
        if (allowWrap && this.elapsed < 18) {
          const hw = ARENA_HALF_W * this.shrinkScale;
          const hh = ARENA_HALF_H * this.shrinkScale;
          const cr = CIRCLE_R * this.shrinkScale;
          if (isCircle) {
            const dx = a.x - CX;
            const dy = a.y - CY;
            const d = Math.hypot(dx, dy) || 1;
            a.x = CX - (dx / d) * (cr - 18);
            a.y = CY - (dy / d) * (cr - 18);
          } else {
            if (a.x < CX - hw + 10) a.x = CX + hw - 14;
            else if (a.x > CX + hw - 10) a.x = CX - hw + 14;
            if (a.y < CY - hh + 10) a.y = CY + hh - 14;
            else if (a.y > CY + hh - 10) a.y = CY - hh + 14;
          }
          a.trail.push({ x: a.x, y: a.y, age: 0 });
          this.noteStep++;
          audioTrigger({
            type: 'clash',
            profile: 'arena',
            intensity: 0.45,
            noteIndex: this.noteStep,
            pan: clamp((a.x - CX) / 430, -0.85, 0.85),
          });
        } else {
          this.eliminate(a, audioTrigger);
          continue;
        }
      }

      if (this.isPointNearAnyTrail(a.x, a.y, a, 12)) {
        this.eliminate(a, audioTrigger);
      }
    }

    const alive = this.agents.filter((ag) => ag.alive);
    if (alive.length <= 1 && !this.winAnnounced) {
      this.winAnnounced = true;
      this.fx.addShake(15);
      this.fx.triggerSlowMo(0.65, 0.4);
      const champ = alive[0];
      if (champ) {
        this.labels.push({
          x: CX,
          y: CY,
          vy: -35,
          text: `WINNER #${champ.id}!`,
          color: champ.color,
          size: 60,
          life: 2.0,
          maxLife: 2.0,
        });
      }
      audioTrigger({ type: 'win', profile: 'arena', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
    }

    stepParticles(this.particles, effDt, 120);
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

    const isCircle = String(this.config.arenaShape ?? 'box') === 'circle';
    const shrinking = this.shrinkScale < 0.99;
    const hw = ARENA_HALF_W * this.shrinkScale;
    const hh = ARENA_HALF_H * this.shrinkScale;
    const cr = CIRCLE_R * this.shrinkScale;

    ctx.save();
    ctx.lineWidth = 8;
    ctx.strokeStyle = shrinking ? '#ff3b6b' : this.palette.border;
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    if (isCircle) {
      ctx.beginPath();
      ctx.arc(CX, CY, cr, 0, Math.PI * 2);
    } else {
      drawRoundRectPath(ctx, CX - hw, CY - hh, hw * 2, hh * 2, 32);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    for (const a of this.agents) {
      if (!a.alive) continue;
      if (a.trail.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = a.color;

        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.moveTo(a.trail[0].x, a.trail[0].y);
        for (let i = 1; i < a.trail.length; i++) {
          const prev = a.trail[i - 1];
          const cur = a.trail[i];
          if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 120) ctx.moveTo(cur.x, cur.y);
          else ctx.lineTo(cur.x, cur.y);
        }
        ctx.stroke();

        ctx.globalAlpha = 1;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.restore();
      }

      drawGlowCircle(ctx, a.x, a.y, 13, a.color, 1.75, 0.85);
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const aliveCount = this.agents.filter((a) => a.alive).length;
    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      aliveCount === 1
        ? `CHAMPION: TRAIL #${this.agents.find((a) => a.alive)?.id}`
        : `ALIVE: ${aliveCount} / ${this.agents.length}`
    );

    ctx.restore();
  }
}
