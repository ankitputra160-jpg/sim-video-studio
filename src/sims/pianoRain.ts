import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, resolveCircleCircle } from '../engine/physics';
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

interface PianoKey {
  index: number;
  x: number;
  w: number;
  y: number;
  h: number;
  color: string;
  glow: number;
  pressOffset: number;
  beamAlpha: number;
}

interface RainDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  bouncesLeft: number;
  trail: Array<{ x: number; y: number }>;
}

interface Peg {
  x: number;
  y: number;
  radius: number;
  color: string;
  flash: number;
}

const ARENA_LEFT = 76;
const ARENA_RIGHT = 1004;
const KEY_TOP_Y = 1410;
const KEY_HEIGHT = 135;

export class PianoRainSim implements Simulation {
  public readonly id = 'pianoRain';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private keys: PianoKey[] = [];
  private drops: RainDrop[] = [];
  private pegs: Peg[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private spawnTimer = 0;
  private melodyStep = 0;
  private notesPlayed = 0;
  private phraseTarget = 30;
  private phraseDone = false;
  private outroTimer = 0;
  private pulse = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.keys = [];
    this.drops = [];
    this.pegs = [];
    this.particles = [];
    this.labels = [];
    this.spawnTimer = 0.05;
    this.melodyStep = 0;
    this.notesPlayed = 0;
    this.phraseDone = false;
    this.outroTimer = 0;
    this.pulse = 0;

    const keyCount = clamp(Math.round(Number(config.keyCount ?? 10)), 6, 18);
    this.phraseTarget = Math.max(24, keyCount * 3);

    const totalW = ARENA_RIGHT - ARENA_LEFT;
    const gap = 8;
    const keyW = (totalW - gap * (keyCount - 1)) / keyCount;

    for (let i = 0; i < keyCount; i++) {
      this.keys.push({
        index: i,
        x: ARENA_LEFT + i * (keyW + gap),
        w: keyW,
        y: KEY_TOP_Y,
        h: KEY_HEIGHT,
        color: this.palette.colors[i % this.palette.colors.length],
        glow: 0,
        pressOffset: 0,
        beamAlpha: 0,
      });
    }

    const pegRows = clamp(Math.round(Number(config.pegRows ?? 3)), 0, 5);
    for (let r = 0; r < pegRows; r++) {
      const y = 630 + r * 175;
      const cols = r % 2 === 0 ? 5 : 4;
      const span = 680;
      const stepX = span / Math.max(1, cols - 1);
      const startX = 540 - span / 2;
      for (let c = 0; c < cols; c++) {
        this.pegs.push({
          x: startX + c * stepX + this.rng.range(-12, 12),
          y: y + this.rng.range(-10, 10),
          radius: 16,
          color: this.palette.colors[(r + c) % this.palette.colors.length],
          flash: 0,
        });
      }
    }

    const initialCount = clamp(Math.round(Number(config.ballCount ?? 3)), 1, 20);
    for (let i = 0; i < initialCount; i++) {
      this.spawnDrop(370 + i * 35);
    }
  }

  isFinished(): boolean {
    return this.phraseDone && this.outroTimer >= 1.0;
  }

  private spawnDrop(y = 370): void {
    const keyIdx = (this.melodyStep + this.rng.int(-1, 2) + this.keys.length) % this.keys.length;
    const key = this.keys[keyIdx];
    const targetX = key ? key.x + key.w * 0.5 + this.rng.range(-18, 18) : this.rng.range(160, 920);
    this.melodyStep = (this.melodyStep + 1) % this.keys.length;

    this.drops.push({
      x: clamp(targetX, ARENA_LEFT + 30, ARENA_RIGHT - 30),
      y,
      vx: this.rng.range(-95, 95),
      vy: this.rng.range(40, 140),
      radius: 17,
      color: key ? key.color : this.palette.accent,
      bouncesLeft: 2,
      trail: [],
    });
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    const speedMult = clamp(this.config.speed, 0.35, 2.5);
    const gravity = Math.max(380, this.config.gravity * 1150 * speedMult);
    const restitution = clamp(this.config.bounce, 0.5, 1.08);
    const dropRate = clamp(Number(this.config.dropRate ?? 2.8) * speedMult, 0.8, 7.0);
    const trailMax = clamp(Math.round(Number(this.config.trailLength ?? 18)), 0, 22);

    const effDt = this.fx.step(dt, () => this.rng.next());
    this.pulse = Math.max(0, this.pulse - dt * 3.2);

    if (this.notesPlayed >= this.phraseTarget && !this.phraseDone) {
      this.phraseDone = true;
      this.fx.triggerSlowMo(0.45, 0.5);
      audioTrigger({ type: 'win', profile: 'piano', intensity: 0.9, noteIndex: this.keys.length, pan: 0 });
    }
    if (this.phraseDone) {
      this.outroTimer += dt;
    }

    for (const k of this.keys) {
      k.glow = Math.max(0, k.glow - dt * 2.8);
      k.pressOffset = Math.max(0, k.pressOffset - dt * 55);
      k.beamAlpha = Math.max(0, k.beamAlpha - dt * 2.1);
    }
    for (const p of this.pegs) {
      p.flash = Math.max(0, p.flash - dt * 4);
    }

    this.spawnTimer -= dt;
    const maxActiveDrops = clamp(Math.round(Number(this.config.ballCount ?? 3)) * 3 + 4, 4, 24);
    if (!this.phraseDone && this.spawnTimer <= 0 && this.drops.length < maxActiveDrops) {
      this.spawnDrop(365);
      this.spawnTimer = 1 / dropRate;
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.vy += gravity * effDt;
      d.x += d.vx * effDt;
      d.y += d.vy * effDt;

      if (d.x - d.radius < ARENA_LEFT) {
        d.x = ARENA_LEFT + d.radius;
        if (d.vx < 0) d.vx = -d.vx * 0.9;
      } else if (d.x + d.radius > ARENA_RIGHT) {
        d.x = ARENA_RIGHT - d.radius;
        if (d.vx > 0) d.vx = -d.vx * 0.9;
      }

      for (const p of this.pegs) {
        if (Math.abs(p.y - d.y) > p.radius + d.radius + 4) continue;
        const impact = resolveCircleCircle(
          d,
          { x: p.x, y: p.y, vx: 0, vy: 0, radius: p.radius, mass: 1e9 },
          Math.min(1.0, restitution * 0.92)
        );
        if (impact > 90) {
          p.flash = 1;
          d.color = p.color;
          spawnParticles(
            this.particles,
            d.x,
            d.y,
            p.color,
            4,
            () => this.rng.next(),
            80,
            240,
            2.5,
            5,
            0.3
          );
          audioTrigger({
            type: 'piano',
            profile: 'piano',
            intensity: clamp(impact / 900, 0.25, 0.55),
            noteIndex: (this.notesPlayed + 7) % 15,
            pan: clamp((d.x - 540) / 460, -0.85, 0.85),
          });
        }
      }

      if (d.y + d.radius >= KEY_TOP_Y && d.vy > 0) {
        const hitKey =
          this.keys.find((k) => d.x >= k.x - 6 && d.x <= k.x + k.w + 6) ??
          this.keys[clamp(Math.floor(((d.x - ARENA_LEFT) / (ARENA_RIGHT - ARENA_LEFT)) * this.keys.length), 0, this.keys.length - 1)];

        if (hitKey) {
          hitKey.glow = 1;
          hitKey.pressOffset = 18;
          hitKey.beamAlpha = 0.85;
          d.color = hitKey.color;
          this.pulse = 0.55;
          this.notesPlayed++;

          spawnParticles(
            this.particles,
            d.x,
            KEY_TOP_Y,
            hitKey.color,
            10,
            () => this.rng.next(),
            140,
            420,
            3,
            7,
            0.5
          );

          audioTrigger({
            type: 'piano',
            profile: 'piano',
            intensity: clamp(Math.abs(d.vy) / 850, 0.55, 1.0),
            noteIndex: hitKey.index,
            pan: clamp((d.x - 540) / 460, -0.85, 0.85),
          });
        }

        if (d.bouncesLeft > 0) {
          d.bouncesLeft--;
          d.y = KEY_TOP_Y - d.radius;
          d.vy = -Math.max(460, Math.abs(d.vy) * clamp(restitution, 0.65, 0.96));
          d.vx += this.rng.range(-120, 120);
        } else {
          const last = this.drops.length - 1;
          if (i !== last) this.drops[i] = this.drops[last];
          this.drops.pop();
          continue;
        }
      }

      if (trailMax > 0) {
        const last = d.trail[d.trail.length - 1];
        if (!last || Math.hypot(d.x - last.x, d.y - last.y) > 5) {
          d.trail.push({ x: d.x, y: d.y });
          if (d.trail.length > trailMax) d.trail.shift();
        }
      }
    }

    stepParticles(this.particles, effDt, gravity * 0.25);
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

    // Fast flat layered vertical light beams (zero createLinearGradient per frame)
    ctx.save();
    for (const k of this.keys) {
      if (k.beamAlpha <= 0.02) continue;
      ctx.fillStyle = k.color;
      ctx.globalAlpha = k.beamAlpha * 0.24;
      ctx.fillRect(k.x, 1050, k.w, KEY_TOP_Y - 1050);
      ctx.globalAlpha = k.beamAlpha * 0.13;
      ctx.fillRect(k.x, 780, k.w, 270);
      ctx.globalAlpha = k.beamAlpha * 0.05;
      ctx.fillRect(k.x, 560, k.w, 220);
    }
    ctx.restore();

    for (const p of this.pegs) {
      drawGlowCircle(ctx, p.x, p.y, p.radius, p.flash > 0.3 ? '#ffffff' : p.color, 1.45, p.flash > 0.1 ? 0.35 : 0.15);
    }

    for (const d of this.drops) {
      if (d.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = d.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < d.trail.length; i++) {
          const t = i / d.trail.length;
          ctx.globalAlpha = t * 0.42;
          ctx.lineWidth = d.radius * 1.2 * t;
          ctx.beginPath();
          ctx.moveTo(d.trail[i - 1].x, d.trail[i - 1].y);
          ctx.lineTo(d.trail[i].x, d.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }
      drawGlowCircle(ctx, d.x, d.y, d.radius, d.color, 1.45, 0.22);
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.arc(d.x - 5, d.y - 5, d.radius * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const k of this.keys) {
      const ky = k.y + k.pressOffset;
      ctx.save();
      if (k.glow > 0.1) {
        ctx.globalAlpha = 0.25 * k.glow;
        drawRoundRectPath(ctx, k.x - 4, ky - 4, k.w + 8, k.h + 8, 16);
        ctx.fillStyle = k.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      drawRoundRectPath(ctx, k.x, ky, k.w, k.h, 14);
      ctx.fillStyle = k.glow > 0.25 ? '#ffffff' : `${k.color}cc`;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = k.color;
      ctx.stroke();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      this.phraseDone ? `MELODY COMPLETE (${this.notesPlayed} NOTES)` : `NOTES: ${this.notesPlayed} / ${this.phraseTarget}`
    );

    ctx.restore();
  }
}
