import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, resolveCircleCircle } from '../engine/physics';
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

  private keys: PianoKey[] = [];
  private drops: RainDrop[] = [];
  private pegs: Peg[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private spawnTimer = 0;
  private melodyStep = 0;
  private notesPlayed = 0;
  private pulse = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.keys = [];
    this.drops = [];
    this.pegs = [];
    this.particles = [];
    this.labels = [];
    this.spawnTimer = 0.05;
    this.melodyStep = 0;
    this.notesPlayed = 0;
    this.pulse = 0;

    const keyCount = clamp(Math.round(Number(config.keyCount ?? 10)), 6, 14);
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

    // Optional mid-air harmonic pegs for cascades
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

    // Seed initial drops
    const initialCount = clamp(Math.round(Number(config.ballCount ?? 3)), 1, 10);
    for (let i = 0; i < initialCount; i++) {
      this.spawnDrop(370 + i * 35);
    }
  }

  private spawnDrop(y = 370): void {
    // Pick target lane biased by a pleasant wave/melodic progression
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
    const trailMax = clamp(Math.round(Number(this.config.trailLength ?? 18)), 0, 35);

    this.pulse = Math.max(0, this.pulse - dt * 3.2);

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
    if (this.spawnTimer <= 0 && this.drops.length < maxActiveDrops) {
      this.spawnDrop(365);
      this.spawnTimer = 1 / dropRate;
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.vy += gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      if (d.x - d.radius < ARENA_LEFT) {
        d.x = ARENA_LEFT + d.radius;
        if (d.vx < 0) d.vx = -d.vx * 0.9;
      } else if (d.x + d.radius > ARENA_RIGHT) {
        d.x = ARENA_RIGHT - d.radius;
        if (d.vx > 0) d.vx = -d.vx * 0.9;
      }

      // Mid-air pegs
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
            5,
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
            intensity: clamp(impact / 900, 0.2, 0.45),
            noteIndex: (this.notesPlayed + 7) % 15,
            pan: clamp((d.x - 540) / 460, -0.85, 0.85),
          });
        }
      }

      // Piano key strike check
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
            14,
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
          this.drops.splice(i, 1);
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

    stepParticles(this.particles, dt, gravity * 0.25);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.pulse);

    // Upward light beams from struck piano keys
    for (const k of this.keys) {
      if (k.beamAlpha <= 0.02) continue;
      const grad = ctx.createLinearGradient(0, KEY_TOP_Y, 0, 560);
      grad.addColorStop(0, `${k.color}55`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = k.beamAlpha;
      ctx.fillStyle = grad;
      ctx.fillRect(k.x, 560, k.w, KEY_TOP_Y - 560);
      ctx.restore();
    }

    // Pegs
    for (const p of this.pegs) {
      ctx.save();
      ctx.shadowColor = p.color;
      ctx.shadowBlur = p.flash > 0.1 ? 22 : 8;
      ctx.fillStyle = p.flash > 0.3 ? '#ffffff' : p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Drops & trails
    for (const d of this.drops) {
      if (d.trail.length > 1) {
        for (let i = 1; i < d.trail.length; i++) {
          const t = i / d.trail.length;
          ctx.save();
          ctx.globalAlpha = t * 0.42;
          ctx.strokeStyle = d.color;
          ctx.lineWidth = d.radius * 1.2 * t;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(d.trail[i - 1].x, d.trail[i - 1].y);
          ctx.lineTo(d.trail[i].x, d.trail[i].y);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.save();
      ctx.shadowColor = d.color;
      ctx.shadowBlur = 18;
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.arc(d.x - 5, d.y - 5, d.radius * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Neon piano bars
    for (const k of this.keys) {
      const ky = k.y + k.pressOffset;
      ctx.save();
      ctx.shadowColor = k.color;
      ctx.shadowBlur = 10 + k.glow * 28;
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

    drawTitleBanner(
      ctx,
      1080,
      this.config.titleText,
      this.palette,
      `NOTES PLAYED: ${this.notesPlayed}`
    );

    ctx.restore();
  }
}
