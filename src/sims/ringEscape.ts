import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, isAngleInArc, normalizeAngle } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
  drawRadialSpectrum,
  drawTitleBanner,
  renderParticles,
  spawnParticles,
  stepParticles,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

interface EscapeBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
}

const CX = 540;
const CY = 980;
const CORE_R = 136;
const INNER_WALL_R = 162;
const OUTER_WALL_R = 464;
const VISIBLE_SLOTS = 24;
const MAX_RINGS = 1520;

export class RingEscapeSim implements Simulation {
  public readonly id = 'ringEscape';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private ringCount = 300;
  private ringGapAngle = new Float32Array(MAX_RINGS);
  private ringGapSpan = new Float32Array(MAX_RINGS);
  private ringRotSpeed = new Float32Array(MAX_RINGS);
  private ringBroken = new Uint8Array(MAX_RINGS);
  private ringFlash = new Float32Array(MAX_RINGS);
  private ringSlotR = new Float32Array(VISIBLE_SLOTS);
  private ringBandSpan = 1;

  private balls: EscapeBall[] = [];
  private particles: Particle[] = [];

  private bounceCount = 0;
  private brokenCount = 0;
  private firstUnbrokenIdx = 0;
  private noteStep = 0;
  private timeElapsed = 0;
  private energyPulse = 0.25;
  private isClear = false;
  private lastMuffledSent: boolean | null = null;
  private won = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.bounceCount = 0;
    this.brokenCount = 0;
    this.firstUnbrokenIdx = 0;
    this.noteStep = 0;
    this.timeElapsed = 0;
    this.energyPulse = 0.25;
    this.isClear = false;
    this.lastMuffledSent = null;
    this.won = false;
    this.outroTimer = 0;

    this.ringCount = clamp(Math.round(Number(config.ringCount ?? 300)), 8, 1500);
    const gapDeg = clamp(Number(config.gapSize ?? 54), 24, 96);
    const gapSpan = (gapDeg * Math.PI) / 180;

    // Group high ring counts into cascading staggered vinyl-groove bands
    const bandSize = this.ringCount <= 20 ? 1 : Math.max(2, Math.round(this.ringCount / 14));
    this.ringBandSpan = bandSize;
    let bandGap = this.rng.range(0, Math.PI * 2);
    let bandDir = 1;

    for (let i = 0; i < this.ringCount; i++) {
      if (i % bandSize === 0) {
        bandGap = normalizeAngle(bandGap + this.rng.range(-0.34, 0.34));
        bandDir = Math.floor(i / bandSize) % 2 === 0 ? 1 : -1;
      }
      const inBandIdx = i % bandSize;
      // Sleek staircase edge offset along gaps just like vinyl equalizer grooves
      const microOffset = (inBandIdx - bandSize * 0.5) * 0.018 * bandDir + this.rng.range(-0.04, 0.04);
      this.ringGapAngle[i] = normalizeAngle(bandGap + microOffset);
      this.ringRotSpeed[i] = bandDir * (0.78 + (inBandIdx / Math.max(1, bandSize)) * 0.28 + this.rng.range(-0.06, 0.08));
      this.ringGapSpan[i] = gapSpan * (1 + (i / this.ringCount) * 0.12);
      this.ringBroken[i] = 0;
      this.ringFlash[i] = 0;
    }

    const slotStep = (OUTER_WALL_R - INNER_WALL_R) / Math.max(1, VISIBLE_SLOTS - 1);
    for (let s = 0; s < VISIBLE_SLOTS; s++) {
      this.ringSlotR[s] = INNER_WALL_R + s * slotStep;
    }

    const ballCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 8);
    const ballSize = clamp(Number(config.ballSize ?? 17), 10, 28);
    this.balls = [];
    for (let i = 0; i < ballCount; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const launchSpeed = (410 + this.rng.range(0, 120)) * clamp(config.speed, 0.4, 2.5);
      const spawnA = (i / ballCount) * Math.PI * 2;
      const offsetR = ballCount > 1 ? 34 : 0;
      this.balls.push({
        x: CX + Math.cos(spawnA) * offsetR,
        y: CY - 24 + Math.sin(spawnA) * offsetR,
        vx: Math.cos(a) * launchSpeed,
        vy: Math.sin(a) * launchSpeed - 80,
        radius: ballSize,
        color: i === 0 ? '#fff5f8' : this.palette.colors[(i * 2) % this.palette.colors.length],
        trail: [],
      });
    }
  }

  isFinished(): boolean {
    return this.won && this.outroTimer >= 1.8;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.lastMuffledSent === null) {
      audioTrigger({ type: 'muffle', muffled: true });
      this.lastMuffledSent = true;
    }

    this.timeElapsed += dt;
    if (this.won) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    this.energyPulse = Math.max(this.isClear ? 0.55 : 0.16, this.energyPulse - dt * 2.4);

    const speedMult = clamp(this.config.speed, 0.3, 3.0);
    const gravity = this.config.gravity * 880;
    const restitution = clamp(this.config.bounce, 0.5, 1.15);
    const growthRate = clamp(Number(this.config.growthRate ?? 0.008), 0, 0.05);
    const trailMax = this.balls.length > 4 ? 10 : clamp(Math.round(Number(this.config.trailLength ?? 18)), 0, 24);
    const slotStep = (OUTER_WALL_R - INNER_WALL_R) / Math.max(1, VISIBLE_SLOTS - 1);

    // Rotate active visible conveyor rings cleanly (faster near completion for climax!)
    const activeEnd = Math.min(this.ringCount, this.firstUnbrokenIdx + VISIBLE_SLOTS + this.ringBandSpan);
    for (let i = this.firstUnbrokenIdx; i < activeEnd; i++) {
      if (this.ringBroken[i] === 0) {
        const driftBonus = this.timeElapsed > 22 && i === this.firstUnbrokenIdx ? 0.55 : 0;
        this.ringGapAngle[i] = normalizeAngle(
          this.ringGapAngle[i] + (this.ringRotSpeed[i] * speedMult + driftBonus) * effDt
        );
        if (this.ringFlash[i] > 0) {
          this.ringFlash[i] = Math.max(0, this.ringFlash[i] - dt * 4.5);
        }
      }
    }

    // Smooth spring contraction of visible groove radii
    for (let s = 0; s < VISIBLE_SLOTS; s++) {
      const targetR = INNER_WALL_R + s * slotStep;
      this.ringSlotR[s] += (targetR - this.ringSlotR[s]) * Math.min(1, dt * 14);
    }

    let anyClearThisStep = false;

    for (const ball of this.balls) {
      ball.vy += gravity * effDt;

      const maxSpeed = 1400 * speedMult;
      const curSp = Math.hypot(ball.vx, ball.vy);
      if (curSp > maxSpeed) {
        const sc = maxSpeed / curSp;
        ball.vx *= sc;
        ball.vy *= sc;
      }

      ball.x += ball.vx * effDt;
      ball.y += ball.vy * effDt;

      const dx = ball.x - CX;
      const dy = ball.y - CY;
      const dist = Math.hypot(dx, dy);
      const theta = normalizeAngle(Math.atan2(dy, dx));
      const pan = clamp(dx / 460, -0.85, 0.85);

      if (this.firstUnbrokenIdx < this.ringCount) {
        const innerR = this.ringSlotR[0];
        const ri = this.firstUnbrokenIdx;
        const progressiveGap = this.ringGapSpan[ri] + clamp((this.timeElapsed - 10) * 0.065, 0, 0.95);
        const gapStart = normalizeAngle(this.ringGapAngle[ri] - progressiveGap * 0.5);
        const inGap = isAngleInArc(theta, gapStart, progressiveGap);

        if (dist > innerR - 2 && inGap) {
          anyClearThisStep = true;
        }

        // Check if ball cleared through the innermost gap into the corridor
        if (inGap && dist >= innerR + 4) {
          let cascade = 0;
          const maxCascade = Math.max(1, this.ringBandSpan);
          while (this.firstUnbrokenIdx < this.ringCount && cascade < maxCascade) {
            const idx = this.firstUnbrokenIdx;
            const gSpan = this.ringGapSpan[idx] + clamp((this.timeElapsed - 10) * 0.065, 0, 0.95);
            const gStart = normalizeAngle(this.ringGapAngle[idx] - gSpan * 0.5);
            if (!isAngleInArc(theta, gStart, gSpan * 1.75)) break;
            this.ringBroken[idx] = 1;
            this.brokenCount++;
            this.firstUnbrokenIdx++;
            cascade++;
          }

          if (cascade > 0) {
            // Pull conveyor radii slightly outward so remaining grooves snap inward cleanly
            for (let s = 0; s < VISIBLE_SLOTS; s++) {
              this.ringSlotR[s] += slotStep * Math.min(2.2, cascade * 0.7);
            }
            this.energyPulse = 1.0;
            this.noteStep++;
            this.fx.addShake(4.5);

            spawnParticles(
              this.particles,
              CX + Math.cos(theta) * innerR,
              CY + Math.sin(theta) * innerR,
              this.palette.accent,
              8,
              () => this.rng.next(),
              120,
              360,
              2.5,
              5.5,
              0.48
            );

            audioTrigger({
              type: 'ringBreak',
              intensity: 0.72,
              noteIndex: this.noteStep,
              pan,
            });

            if (this.brokenCount >= this.ringCount && !this.won) {
              this.won = true;
              anyClearThisStep = true;
              this.fx.addShake(15);
              this.fx.triggerSlowMo(0.65, 0.42);
              audioTrigger({ type: 'muffle', muffled: false });
              this.lastMuffledSent = false;
              audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 3, pan: 0 });
              spawnParticles(
                this.particles,
                CX,
                CY,
                this.palette.accent,
                48,
                () => this.rng.next(),
                180,
                620,
                4,
                9,
                1.05
              );
            }
          }

          // Rebound inside the outer sector pocket so ball dives in and out dramatically
          const outerPocketR =
            this.firstUnbrokenIdx < this.ringCount
              ? Math.min(OUTER_WALL_R - 14, innerR + 135)
              : OUTER_WALL_R - ball.radius;
          if (dist + ball.radius >= outerPocketR) {
            const nx = dist > 1e-5 ? -dx / dist : 0;
            const ny = dist > 1e-5 ? -dy / dist : -1;
            ball.x = CX - nx * (outerPocketR - ball.radius);
            ball.y = CY - ny * (outerPocketR - ball.radius);
            const vDotN = ball.vx * nx + ball.vy * ny;
            if (vDotN < 0) {
              ball.vx -= (1 + restitution) * vDotN * nx;
              ball.vy -= (1 + restitution) * vDotN * ny;
              const tx = -ny;
              const ty = nx;
              ball.vx += tx * this.rng.range(-90, 90);
              ball.vy += ty * this.rng.range(-90, 90);
              this.bounceCount++;
              audioTrigger({
                type: 'bounce',
                intensity: 0.65,
                noteIndex: ++this.noteStep,
                pan,
              });
            }
          }
        } else if (!inGap && dist + ball.radius >= innerR) {
          const nx = dist > 1e-5 ? -dx / dist : 0;
          const ny = dist > 1e-5 ? -dy / dist : -1;
          ball.x = CX - nx * Math.max(20, innerR - ball.radius);
          ball.y = CY - ny * Math.max(20, innerR - ball.radius);

          const vDotN = ball.vx * nx + ball.vy * ny;
          if (vDotN < 0) {
            const tx = -ny;
            const ty = nx;
            const spinKick = this.ringRotSpeed[ri] * speedMult * 46;
            ball.vx -= (1 + restitution) * vDotN * nx;
            ball.vy -= (1 + restitution) * vDotN * ny;
            ball.vx += tx * spinKick + this.rng.range(-24, 24);
            ball.vy += ty * spinKick;

            const minBounce = 520 * speedMult;
            const sp = Math.hypot(ball.vx, ball.vy);
            if (sp < minBounce && sp > 1e-4) {
              ball.vx = (ball.vx / sp) * minBounce;
              ball.vy = (ball.vy / sp) * minBounce;
            }

            if (growthRate > 0) {
              ball.radius = Math.min(28, ball.radius * (1 + growthRate * 0.35));
            }

            this.ringFlash[ri] = 1;
            this.bounceCount++;
            this.noteStep++;
            this.energyPulse = Math.max(this.energyPulse, 0.42);

            spawnParticles(
              this.particles,
              CX - nx * innerR,
              CY - ny * innerR,
              this.palette.colors[0],
              4,
              () => this.rng.next(),
              90,
              280,
              2,
              4.5,
              0.35
            );

            audioTrigger({
              type: 'bounce',
              intensity: clamp(Math.abs(vDotN) / 850, 0.3, 1),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      } else {
        anyClearThisStep = true;
        if (dist + ball.radius >= OUTER_WALL_R) {
          const nx = dist > 1e-5 ? -dx / dist : 0;
          const ny = dist > 1e-5 ? -dy / dist : -1;
          ball.x = CX - nx * (OUTER_WALL_R - ball.radius);
          ball.y = CY - ny * (OUTER_WALL_R - ball.radius);
          const vDotN = ball.vx * nx + ball.vy * ny;
          if (vDotN < 0) {
            ball.vx -= (1 + Math.min(1.02, restitution)) * vDotN * nx;
            ball.vy -= (1 + Math.min(1.02, restitution)) * vDotN * ny;
            this.bounceCount++;
          }
        }
      }

      if (trailMax > 0) {
        const last = ball.trail[ball.trail.length - 1];
        if (!last || Math.hypot(ball.x - last.x, ball.y - last.y) > 4) {
          ball.trail.push({ x: ball.x, y: ball.y });
          if (ball.trail.length > trailMax) {
            ball.trail.shift();
          }
        }
      } else {
        ball.trail.length = 0;
      }
    }

    this.isClear = this.won || anyClearThisStep;
    const nextMuffled = !this.isClear;
    if (nextMuffled !== this.lastMuffledSent) {
      this.lastMuffledSent = nextMuffled;
      audioTrigger({ type: 'muffle', muffled: nextMuffled });
    }

    stepParticles(this.particles, effDt, gravity * 0.25);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(
      ctx,
      1080,
      1920,
      '#0b080d',
      '#060508',
      this.isClear ? 'rgba(244, 63, 94, 0.14)' : 'rgba(180, 90, 50, 0.09)',
      this.isClear ? this.energyPulse * 0.25 : 0
    );

    ctx.save();
    this.fx.applyShake(ctx);

    const remaining = Math.max(0, this.ringCount - this.brokenCount);
    const progress = this.ringCount > 0 ? this.brokenCount / this.ringCount : 1;

    // 1. Sleek vinyl-groove concentric rings with outer fade-out vignette
    const visibleToDraw = Math.min(VISIBLE_SLOTS, remaining);
    if (visibleToDraw > 0) {
      ctx.lineCap = 'butt';
      for (let s = visibleToDraw - 1; s >= 0; s--) {
        const ri = this.firstUnbrokenIdx + s;
        if (ri >= this.ringCount) continue;

        const r = this.ringSlotR[s];
        const fadeOut = clamp(1 - Math.pow(s / VISIBLE_SLOTS, 1.85), 0.06, 1);
        const gapHalf = this.ringGapSpan[ri] * 0.5;
        const startA = this.ringGapAngle[ri] + gapHalf;
        const endA = this.ringGapAngle[ri] - gapHalf + Math.PI * 2;
        const flash = this.ringFlash[ri];

        // Warm copper-terracotta shifting smoothly toward luminous gold as count nears 0
        const hue = 16 + progress * 28 + (s % 4) * 2;
        const light = 46 + (1 - s / VISIBLE_SLOTS) * 18 + flash * 35;

        ctx.globalAlpha = fadeOut;
        ctx.lineWidth = s < 3 ? 6.2 : 4.8;
        ctx.strokeStyle = flash > 0.25 ? '#ffe4ec' : `hsl(${hue}, 82%, ${light}%)`;
        ctx.beginPath();
        ctx.arc(CX, CY, r, startA, endA);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // 2. Center chamber + live audio spectrum visualizer ring + crisp countdown
    ctx.save();
    ctx.fillStyle = this.isClear ? 'rgba(20, 10, 18, 0.92)' : 'rgba(26, 16, 12, 0.88)';
    ctx.beginPath();
    ctx.arc(CX, CY, CORE_R, 0, Math.PI * 2);
    ctx.fill();

    // Inner spectrum equalizer bars
    drawRadialSpectrum(
      ctx,
      CX,
      CY,
      CORE_R - 26,
      this.timeElapsed * (this.isClear ? 3.2 : 1.1),
      this.isClear ? 0.85 + this.energyPulse * 0.45 : 0.26,
      this.isClear ? '#fb7185' : '#9c5b43',
      84,
      this.isClear ? 22 : 10
    );

    ctx.strokeStyle = this.isClear ? '#fda4af' : 'rgba(235, 165, 120, 0.45)';
    ctx.lineWidth = this.isClear ? 5 : 3;
    ctx.beginPath();
    ctx.arc(CX, CY, CORE_R, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = this.won ? '#fef08a' : '#f4f4f5';
    ctx.font = '900 108px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(remaining), CX, CY + 4);
    ctx.restore();

    // 3. Tapered comet tail + glossy white-pink orb
    for (const ball of this.balls) {
      if (ball.trail.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 1; i < ball.trail.length; i++) {
          const t = i / ball.trail.length;
          ctx.globalAlpha = t * 0.65;
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = Math.max(2, ball.radius * 1.15 * t);
          ctx.beginPath();
          ctx.moveTo(ball.trail[i - 1].x, ball.trail[i - 1].y);
          ctx.lineTo(ball.trail[i].x, ball.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      drawGlowCircle(ctx, ball.x, ball.y, ball.radius + 2, '#f43f5e', 2.0, 0.55);
      ctx.save();
      ctx.fillStyle = '#fff7f9';
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.radius * 0.82, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    ctx.restore();

    // 4. Clean Vidirexa-style Hook Title + "— MUFFLED / CLEAR —" live status divider
    const title = this.config.titleText?.trim() || 'It only sounds right outside';
    drawTitleBanner(ctx, 1080, title, this.palette, undefined, 210);

    const statusLabel = this.isClear ? 'CLEAR' : 'MUFFLED';
    const statusColor = this.isClear ? '#fb7185' : '#9c5b43';
    ctx.save();
    ctx.fillStyle = statusColor;
    ctx.strokeStyle = this.isClear ? 'rgba(251, 113, 133, 0.45)' : 'rgba(156, 91, 67, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(360, 278);
    ctx.lineTo(445, 278);
    ctx.moveTo(635, 278);
    ctx.lineTo(720, 278);
    ctx.stroke();
    ctx.font = '800 28px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(statusLabel, CX, 278);
    ctx.restore();

    ctx.restore();
  }
}
