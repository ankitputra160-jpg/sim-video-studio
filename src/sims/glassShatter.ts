import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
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

interface GlassPane {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  color: string;
  flash: number;
  shattered: boolean;
}

interface GlassShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  angVel: number;
  color: string;
  alpha: number;
}

interface HeavyOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
}

const CHAMBER_LEFT = 110;
const CHAMBER_RIGHT = 970;
const CHAMBER_BOTTOM = 1520;

export class GlassShatterSim implements Simulation {
  public readonly id = 'glassShatter';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;

  private panes: GlassPane[] = [];
  private shards: GlassShard[] = [];
  private orbs: HeavyOrb[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private shatteredCount = 0;
  private combo = 0;
  private pulse = 0;
  private won = false;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.panes = [];
    this.shards = [];
    this.orbs = [];
    this.particles = [];
    this.labels = [];
    this.shatteredCount = 0;
    this.combo = 0;
    this.pulse = 0;
    this.won = false;

    const layerCount = clamp(Math.round(Number(config.layerCount ?? 14)), 6, 22);
    const paneHp = clamp(Math.round(Number(config.paneStrength ?? 2)), 1, 3);
    const topY = 470;
    const bottomY = 1410;
    const stepY = layerCount > 1 ? (bottomY - topY) / (layerCount - 1) : 0;

    for (let i = 0; i < layerCount; i++) {
      const gapInset = this.rng.range(0, 36);
      this.panes.push({
        index: i,
        x: CHAMBER_LEFT + 18 + gapInset,
        y: topY + i * stepY,
        w: CHAMBER_RIGHT - CHAMBER_LEFT - 36 - gapInset * 2,
        h: clamp(stepY * 0.34, 14, 24),
        hp: paneHp,
        maxHp: paneHp,
        color: this.palette.colors[i % this.palette.colors.length],
        flash: 0,
        shattered: false,
      });
    }

    const orbCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 5);
    const orbRadius = clamp(Number(config.orbSize ?? 24), 16, 36);
    for (let i = 0; i < orbCount; i++) {
      const frac = orbCount > 1 ? (i / (orbCount - 1)) - 0.5 : 0;
      this.orbs.push({
        x: 540 + frac * 260 + this.rng.range(-25, 25),
        y: 360 + (i % 2) * 32,
        vx: this.rng.range(-220, 220),
        vy: 140,
        radius: orbRadius,
        color: this.palette.colors[i % this.palette.colors.length],
        trail: [],
      });
    }
  }

  private shatterPane(pane: GlassPane, hitX: number, audioTrigger: AudioTriggerFn): void {
    pane.shattered = true;
    this.shatteredCount++;
    this.combo++;
    this.pulse = 0.9;

    const shardCount = clamp(Math.round(Number(this.config.shardCount ?? 14)), 6, 26);
    for (let s = 0; s < shardCount; s++) {
      const sx = pane.x + ((s + 0.5) / shardCount) * pane.w;
      const distFactor = 1 - clamp(Math.abs(sx - hitX) / pane.w, 0, 1);
      this.shards.push({
        x: sx,
        y: pane.y + pane.h * 0.5,
        vx: (sx - hitX) * 1.4 + this.rng.range(-220, 220),
        vy: this.rng.range(-240, 140) - distFactor * 140,
        size: this.rng.range(10, 24),
        angle: this.rng.range(0, Math.PI * 2),
        angVel: this.rng.range(-12, 12),
        color: pane.color,
        alpha: 1,
      });
    }
    if (this.shards.length > 260) {
      this.shards.splice(0, this.shards.length - 260);
    }

    spawnParticles(
      this.particles,
      hitX,
      pane.y + pane.h * 0.5,
      '#ffffff',
      14,
      () => this.rng.next(),
      140,
      460,
      2.5,
      6,
      0.5
    );

    audioTrigger({
      type: 'shatter',
      profile: 'glass',
      intensity: 0.95,
      noteIndex: this.shatteredCount,
      pan: clamp((hitX - 540) / 420, -0.85, 0.85),
    });

    if (this.shatteredCount >= this.panes.length && !this.won) {
      this.won = true;
      this.labels.push({
        x: 540,
        y: 940,
        vy: -45,
        text: 'ALL GLASS SHATTERED!',
        color: this.palette.accent,
        size: 56,
        life: 1.8,
        maxLife: 1.8,
      });
      audioTrigger({ type: 'win', profile: 'glass', intensity: 1, noteIndex: this.shatteredCount + 3, pan: 0 });
    }
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const gravity = Math.max(350, this.config.gravity * 1120 * speedMult);
    const restitution = clamp(this.config.bounce, 0.5, 1.12);

    this.pulse = Math.max(0, this.pulse - dt * 3.5);

    for (const p of this.panes) {
      p.flash = Math.max(0, p.flash - dt * 4);
    }

    for (const orb of this.orbs) {
      orb.vy += gravity * dt;
      const maxSp = 1400 * speedMult;
      const sp = Math.hypot(orb.vx, orb.vy);
      if (sp > maxSp) {
        orb.vx = (orb.vx / sp) * maxSp;
        orb.vy = (orb.vy / sp) * maxSp;
      }

      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;

      if (orb.x - orb.radius < CHAMBER_LEFT) {
        orb.x = CHAMBER_LEFT + orb.radius;
        if (orb.vx < 0) orb.vx = -orb.vx * restitution;
      } else if (orb.x + orb.radius > CHAMBER_RIGHT) {
        orb.x = CHAMBER_RIGHT - orb.radius;
        if (orb.vx > 0) orb.vx = -orb.vx * restitution;
      }

      if (orb.y + orb.radius > CHAMBER_BOTTOM) {
        orb.y = CHAMBER_BOTTOM - orb.radius;
        if (orb.vy > 0) {
          orb.vy = -Math.max(580, Math.abs(orb.vy) * restitution);
          orb.vx += this.rng.range(-120, 120);
          audioTrigger({
            type: 'bounce',
            profile: 'glass',
            intensity: 0.65,
            noteIndex: this.shatteredCount,
            pan: clamp((orb.x - 540) / 420, -0.85, 0.85),
          });
        }
      } else if (orb.y - orb.radius < 340) {
        orb.y = 340 + orb.radius;
        if (orb.vy < 0) orb.vy = -orb.vy * 0.85;
      }

      // Pane collision
      for (const pane of this.panes) {
        if (pane.shattered) continue;
        const closestX = clamp(orb.x, pane.x, pane.x + pane.w);
        const closestY = clamp(orb.y, pane.y, pane.y + pane.h);
        const dx = orb.x - closestX;
        const dy = orb.y - closestY;
        if (dx * dx + dy * dy <= orb.radius * orb.radius) {
          pane.hp--;
          pane.flash = 1;
          const speedImpact = Math.hypot(orb.vx, orb.vy);

          if (pane.hp <= 0) {
            this.shatterPane(pane, orb.x, audioTrigger);
            // Breakthrough slows orb slightly or bounces if falling slow
            if (speedImpact < 480) {
              orb.vy = -Math.max(420, Math.abs(orb.vy) * 0.9);
            } else {
              orb.vy *= 0.82;
            }
          } else {
            // Crack & bounce
            if (Math.abs(dy) >= Math.abs(dx)) {
              orb.y = orb.y < pane.y + pane.h * 0.5 ? pane.y - orb.radius : pane.y + pane.h + orb.radius;
              orb.vy = -orb.vy * restitution;
            } else {
              orb.x = orb.x < pane.x + pane.w * 0.5 ? pane.x - orb.radius : pane.x + pane.w + orb.radius;
              orb.vx = -orb.vx * restitution;
            }
            spawnParticles(
              this.particles,
              closestX,
              closestY,
              pane.color,
              6,
              () => this.rng.next(),
              90,
              260,
              2,
              4.5,
              0.3
            );
            audioTrigger({
              type: 'bounce',
              profile: 'glass',
              intensity: clamp(speedImpact / 900, 0.4, 0.9),
              noteIndex: this.shatteredCount + pane.index,
              pan: clamp((orb.x - 540) / 420, -0.85, 0.85),
            });
          }
          break;
        }
      }

      const last = orb.trail[orb.trail.length - 1];
      if (!last || Math.hypot(orb.x - last.x, orb.y - last.y) > 5) {
        orb.trail.push({ x: orb.x, y: orb.y });
        if (orb.trail.length > 18) orb.trail.shift();
      }
    }

    // Step shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const sh = this.shards[i];
      sh.vy += gravity * 0.75 * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.angle += sh.angVel * dt;
      sh.alpha -= dt * 0.65;
      if (sh.x < CHAMBER_LEFT || sh.x > CHAMBER_RIGHT) sh.vx = -sh.vx * 0.6;
      if (sh.y > CHAMBER_BOTTOM) {
        sh.y = CHAMBER_BOTTOM;
        sh.vy = -sh.vy * 0.35;
      }
      if (sh.alpha <= 0) this.shards.splice(i, 1);
    }

    stepParticles(this.particles, dt, gravity * 0.4);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.pulse);

    // Chamber walls
    ctx.save();
    ctx.strokeStyle = this.palette.border;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(CHAMBER_LEFT, 340);
    ctx.lineTo(CHAMBER_LEFT, CHAMBER_BOTTOM);
    ctx.lineTo(CHAMBER_RIGHT, CHAMBER_BOTTOM);
    ctx.lineTo(CHAMBER_RIGHT, 340);
    ctx.stroke();
    ctx.restore();

    // Panes
    for (const p of this.panes) {
      if (p.shattered) continue;
      ctx.save();
      drawRoundRectPath(ctx, p.x, p.y, p.w, p.h, 8);
      ctx.fillStyle = p.flash > 0.2 ? '#ffffff' : `${p.color}99`;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = p.color;
      ctx.stroke();

      // Crack lines if damaged
      if (p.hp < p.maxHp) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        const cx = p.x + p.w * 0.5;
        ctx.moveTo(cx - 28, p.y + 2);
        ctx.lineTo(cx, p.y + p.h * 0.6);
        ctx.lineTo(cx + 34, p.y + p.h - 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Falling glass shards
    for (const sh of this.shards) {
      ctx.save();
      ctx.globalAlpha = clamp(sh.alpha, 0, 1);
      ctx.translate(sh.x, sh.y);
      ctx.rotate(sh.angle);
      ctx.fillStyle = sh.color;
      ctx.beginPath();
      ctx.moveTo(-sh.size * 0.6, -sh.size * 0.4);
      ctx.lineTo(sh.size * 0.7, -sh.size * 0.15);
      ctx.lineTo(-sh.size * 0.1, sh.size * 0.65);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Orbs
    for (const orb of this.orbs) {
      if (orb.trail.length > 1) {
        for (let i = 1; i < orb.trail.length; i++) {
          const t = i / orb.trail.length;
          ctx.save();
          ctx.globalAlpha = t * 0.42;
          ctx.strokeStyle = orb.color;
          ctx.lineWidth = orb.radius * 1.4 * t;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(orb.trail[i - 1].x, orb.trail[i - 1].y);
          ctx.lineTo(orb.trail[i].x, orb.trail[i].y);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.save();
      ctx.shadowColor = orb.color;
      ctx.shadowBlur = 24;
      ctx.fillStyle = orb.color;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.beginPath();
      ctx.arc(orb.x - orb.radius * 0.3, orb.y - orb.radius * 0.3, orb.radius * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);

    const remaining = this.panes.length - this.shatteredCount;
    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      this.won ? `ALL ${this.panes.length} LAYERS SMASHED!` : `LAYERS LEFT: ${remaining}  •  SHATTERED: ${this.shatteredCount}`
    );

    ctx.restore();
  }
}
