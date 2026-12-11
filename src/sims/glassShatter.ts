import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp } from '../engine/physics';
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
const MAX_SHARDS = 140;

export class GlassShatterSim implements Simulation {
  public readonly id = 'glassShatter';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private panes: GlassPane[] = [];
  private shards: GlassShard[] = [];
  private orbs: HeavyOrb[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private shatteredCount = 0;
  private pulse = 0;
  private won = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.panes = [];
    this.shards = [];
    this.orbs = [];
    this.particles = [];
    this.labels = [];
    this.shatteredCount = 0;
    this.pulse = 0;
    this.won = false;
    this.outroTimer = 0;

    const layerCount = clamp(Math.round(Number(config.layerCount ?? 14)), 4, 36);
    const paneHp = clamp(Math.round(Number(config.paneStrength ?? 2)), 1, 5);
    const topY = 460;
    const bottomY = 1420;
    const stepY = layerCount > 1 ? (bottomY - topY) / (layerCount - 1) : 0;

    for (let i = 0; i < layerCount; i++) {
      const gapInset = this.rng.range(0, 32);
      this.panes.push({
        index: i,
        x: CHAMBER_LEFT + 18 + gapInset,
        y: topY + i * stepY,
        w: CHAMBER_RIGHT - CHAMBER_LEFT - 36 - gapInset * 2,
        h: clamp(stepY * 0.42, 9, 24),
        hp: paneHp,
        maxHp: paneHp,
        color: this.palette.colors[i % this.palette.colors.length],
        flash: 0,
        shattered: false,
      });
    }

    const orbCount = clamp(Math.round(Number(config.ballCount ?? 2)), 1, 12);
    const orbRadius = clamp(Number(config.orbSize ?? 24), 14, 38);
    for (let i = 0; i < orbCount; i++) {
      const frac = orbCount > 1 ? (i / (orbCount - 1)) - 0.5 : 0;
      this.orbs.push({
        x: 540 + frac * 320 + this.rng.range(-20, 20),
        y: 360 + (i % 2) * 32,
        vx: this.rng.range(-240, 240),
        vy: 160,
        radius: orbRadius,
        color: this.palette.colors[i % this.palette.colors.length],
        trail: [],
      });
    }
  }

  isFinished(): boolean {
    return this.won && this.outroTimer >= 1.25;
  }

  private shatterPane(pane: GlassPane, hitX: number, audioTrigger: AudioTriggerFn): void {
    pane.shattered = true;
    this.shatteredCount++;
    this.pulse = 0.9;
    this.fx.addShake(7);

    const shardCount = clamp(Math.round(Number(this.config.shardCount ?? 12)), 6, 24);
    for (let s = 0; s < shardCount; s++) {
      const sx = pane.x + ((s + 0.5) / shardCount) * pane.w;
      const distFactor = 1 - clamp(Math.abs(sx - hitX) / pane.w, 0, 1);
      if (this.shards.length < MAX_SHARDS) {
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
    }

    spawnParticles(
      this.particles,
      hitX,
      pane.y + pane.h * 0.5,
      '#ffffff',
      10,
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
      this.fx.addShake(16);
      this.fx.triggerSlowMo(0.6, 0.4);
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
    if (this.won) {
      this.outroTimer += dt;
    }
    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const gravity = Math.max(350, this.config.gravity * 1120 * speedMult);
    const restitution = clamp(this.config.bounce, 0.5, 1.12);

    this.pulse = Math.max(0, this.pulse - dt * 3.5);

    for (const p of this.panes) {
      p.flash = Math.max(0, p.flash - dt * 4);
    }

    for (const orb of this.orbs) {
      orb.vy += gravity * effDt;
      const maxSp = 1400 * speedMult;
      const sp = Math.hypot(orb.vx, orb.vy);
      if (sp > maxSp) {
        orb.vx = (orb.vx / sp) * maxSp;
        orb.vy = (orb.vy / sp) * maxSp;
      }

      orb.x += orb.vx * effDt;
      orb.y += orb.vy * effDt;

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
          orb.vy = -Math.max(680, Math.abs(orb.vy) * restitution);
          orb.vx += this.rng.range(-135, 135);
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
            if (speedImpact < 480) {
              orb.vy = -Math.max(460, Math.abs(orb.vy) * 0.9);
            } else {
              orb.vy *= 0.84;
            }
          } else {
            if (Math.abs(dy) >= Math.abs(dx)) {
              orb.y = orb.y < pane.y + pane.h * 0.5 ? pane.y - orb.radius : pane.y + pane.h + orb.radius;
              orb.vy = -orb.vy * Math.max(0.9, restitution);
            } else {
              orb.x = orb.x < pane.x + pane.w * 0.5 ? pane.x - orb.radius : pane.x + pane.w + orb.radius;
              orb.vx = -orb.vx * restitution;
            }
            spawnParticles(
              this.particles,
              closestX,
              closestY,
              pane.color,
              5,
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

    let i = this.shards.length - 1;
    while (i >= 0) {
      const sh = this.shards[i];
      sh.vy += gravity * 0.75 * effDt;
      sh.x += sh.vx * effDt;
      sh.y += sh.vy * effDt;
      sh.angle += sh.angVel * effDt;
      sh.alpha -= dt * 0.7;
      if (sh.x < CHAMBER_LEFT || sh.x > CHAMBER_RIGHT) sh.vx = -sh.vx * 0.6;
      if (sh.y > CHAMBER_BOTTOM) {
        sh.y = CHAMBER_BOTTOM;
        sh.vy = -sh.vy * 0.35;
      }
      if (sh.alpha <= 0) {
        const last = this.shards.length - 1;
        if (i !== last) this.shards[i] = this.shards[last];
        this.shards.pop();
      }
      i--;
    }

    stepParticles(this.particles, effDt, gravity * 0.4);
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
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(CHAMBER_LEFT, 340);
    ctx.lineTo(CHAMBER_LEFT, CHAMBER_BOTTOM);
    ctx.lineTo(CHAMBER_RIGHT, CHAMBER_BOTTOM);
    ctx.lineTo(CHAMBER_RIGHT, 340);
    ctx.stroke();
    ctx.restore();

    for (const p of this.panes) {
      if (p.shattered) continue;
      ctx.save();
      drawRoundRectPath(ctx, p.x, p.y, p.w, p.h, 8);
      ctx.fillStyle = p.flash > 0.2 ? '#ffffff' : `${p.color}99`;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = p.color;
      ctx.stroke();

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

    for (const orb of this.orbs) {
      if (orb.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = orb.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < orb.trail.length; i++) {
          const t = i / orb.trail.length;
          ctx.globalAlpha = t * 0.42;
          ctx.lineWidth = orb.radius * 1.4 * t;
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
      ctx.arc(orb.x - orb.radius * 0.3, orb.y - orb.radius * 0.3, orb.radius * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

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
