import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, isAngleInArc, normalizeAngle } from '../engine/physics';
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
const OUTER_ARENA_R = 490;
const MAX_RINGS = 320;

export class RingEscapeSim implements Simulation {
  public readonly id = 'ringEscape';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();

  // Flat TypedArrays for up to 300+ concentric rings at 60fps
  private ringCount = 10;
  private ringR = new Float32Array(MAX_RINGS);
  private ringThick = new Float32Array(MAX_RINGS);
  private ringGapAngle = new Float32Array(MAX_RINGS);
  private ringGapSpan = new Float32Array(MAX_RINGS);
  private ringRotSpeed = new Float32Array(MAX_RINGS);
  private ringBroken = new Uint8Array(MAX_RINGS);
  private ringFlash = new Float32Array(MAX_RINGS);
  private ringBreakAnim = new Float32Array(MAX_RINGS);
  private ringColorIdx = new Uint8Array(MAX_RINGS);

  private balls: EscapeBall[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private bounceCount = 0;
  private brokenCount = 0;
  private firstUnbrokenIdx = 0;
  private noteStep = 0;
  private pulse = 0;
  private won = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.labels = [];
    this.bounceCount = 0;
    this.brokenCount = 0;
    this.firstUnbrokenIdx = 0;
    this.noteStep = 0;
    this.pulse = 0;
    this.won = false;
    this.outroTimer = 0;

    this.ringCount = clamp(Math.round(Number(config.ringCount ?? 12)), 4, 300);
    const gapDeg = clamp(Number(config.gapSize ?? 48), 20, 95);
    const gapSpan = (gapDeg * Math.PI) / 180;
    const minR = 115;
    const maxR = 468;
    const stepR = this.ringCount > 1 ? (maxR - minR) / (this.ringCount - 1) : 0;

    // For high ring counts (>30), arrange aligned wedge bands so multiple rings stream out cleanly!
    const highCount = this.ringCount > 30;
    let baseBandGap = this.rng.range(0, Math.PI * 2);
    let bandDir = 1;

    for (let i = 0; i < this.ringCount; i++) {
      this.ringR[i] = minR + i * stepR;
      this.ringThick[i] = highCount ? clamp(stepR * 0.65, 2.2, 8) : clamp(stepR * 0.34, 7, 15);
      if (highCount) {
        if (i % 12 === 0) {
          baseBandGap = normalizeAngle(baseBandGap + this.rng.range(-0.6, 0.6));
          bandDir = (Math.floor(i / 12) % 2 === 0 ? 1 : -1);
        }
        this.ringGapAngle[i] = normalizeAngle(baseBandGap + (i % 12) * 0.03 * bandDir);
        this.ringRotSpeed[i] = bandDir * (0.65 + (i / this.ringCount) * 0.65);
      } else {
        const dir = i % 2 === 0 ? 1 : -1;
        this.ringGapAngle[i] = this.rng.range(0, Math.PI * 2);
        this.ringRotSpeed[i] = dir * (0.65 + (i / this.ringCount) * 0.75 + this.rng.range(-0.15, 0.25));
      }
      this.ringGapSpan[i] = gapSpan * (1 + (i / this.ringCount) * 0.14);
      this.ringBroken[i] = 0;
      this.ringFlash[i] = 0;
      this.ringBreakAnim[i] = 0;
      this.ringColorIdx[i] = i % this.palette.colors.length;
    }

    const ballCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 16);
    const ballSize = clamp(Number(config.ballSize ?? 18 - Math.min(8, ballCount * 0.6)), 8, 30);
    this.balls = [];
    for (let i = 0; i < ballCount; i++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const launchSpeed = (370 + this.rng.range(0, 140)) * clamp(config.speed, 0.3, 2.5);
      const offsetR = ballCount > 1 ? 26 : 0;
      const spawnAngle = (i / ballCount) * Math.PI * 2;
      this.balls.push({
        x: CX + Math.cos(spawnAngle) * offsetR,
        y: CY - 18 + Math.sin(spawnAngle) * offsetR,
        vx: Math.cos(angle) * launchSpeed,
        vy: Math.sin(angle) * launchSpeed - 90,
        radius: ballSize,
        color: this.palette.colors[(i * 2) % this.palette.colors.length],
        trail: [],
      });
    }
  }

  isFinished(): boolean {
    return this.won && this.outroTimer >= 1.3;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.won) {
      this.outroTimer += dt;
    }
    const effDt = this.fx.step(dt, () => this.rng.next());

    this.pulse = Math.max(0, this.pulse - dt * 3.5);
    const speedMult = clamp(this.config.speed, 0.25, 3);
    const gravity = this.config.gravity * 900;
    const restitution = clamp(this.config.bounce, 0.4, 1.18);
    const growthRate = clamp(Number(this.config.growthRate ?? 0.015), 0, 0.06);
    const trailMax = this.balls.length > 6 ? 10 : clamp(Math.round(Number(this.config.trailLength ?? 20)), 0, 24);

    for (let i = 0; i < this.ringCount; i++) {
      if (this.ringBroken[i] === 0) {
        this.ringGapAngle[i] = normalizeAngle(this.ringGapAngle[i] + this.ringRotSpeed[i] * speedMult * effDt);
        if (this.ringFlash[i] > 0) this.ringFlash[i] = Math.max(0, this.ringFlash[i] - dt * 4);
      } else if (this.ringBreakAnim[i] < 1) {
        this.ringBreakAnim[i] = Math.min(1, this.ringBreakAnim[i] + dt * 2.6);
      }
    }

    while (this.firstUnbrokenIdx < this.ringCount && this.ringBroken[this.firstUnbrokenIdx] === 1) {
      this.firstUnbrokenIdx++;
    }

    for (const ball of this.balls) {
      ball.vy += gravity * effDt;

      const maxSpeed = 1450 * speedMult;
      const curSpeed = Math.hypot(ball.vx, ball.vy);
      if (curSpeed > maxSpeed) {
        const s = maxSpeed / curSpeed;
        ball.vx *= s;
        ball.vy *= s;
      }

      ball.x += ball.vx * effDt;
      ball.y += ball.vy * effDt;

      const dx = ball.x - CX;
      const dy = ball.y - CY;
      const dist = Math.hypot(dx, dy);
      const theta = normalizeAngle(Math.atan2(dy, dx));
      const pan = clamp((ball.x - CX) / 480, -0.85, 0.85);

      if (this.firstUnbrokenIdx < this.ringCount) {
        // Handle cascading breaks when multiple tight rings are crossed in one sub-step
        while (this.firstUnbrokenIdx < this.ringCount) {
          const ri = this.firstUnbrokenIdx;
          const r = this.ringR[ri];
          const thick = this.ringThick[ri];
          const innerWall = r - thick * 0.5;
          const outerWall = r + thick * 0.5;
          const gapStart = normalizeAngle(this.ringGapAngle[ri] - this.ringGapSpan[ri] * 0.5);
          const inGap = isAngleInArc(theta, gapStart, this.ringGapSpan[ri]);

          if (inGap && dist >= outerWall) {
            this.ringBroken[ri] = 1;
            this.brokenCount++;
            this.firstUnbrokenIdx++;
            this.pulse = 0.85;
            this.noteStep++;

            if (this.ringCount <= 40 || (ri & 3) === 0) {
              this.fx.addShake(this.ringCount > 40 ? 4 : 7);
              const color = this.palette.colors[this.ringColorIdx[ri]];
              const pCount = this.ringCount > 40 ? 6 : 16;
              for (let k = 0; k < pCount; k++) {
                const a = (k / pCount) * Math.PI * 2;
                spawnParticles(
                  this.particles,
                  CX + Math.cos(a) * r,
                  CY + Math.sin(a) * r,
                  color,
                  1,
                  () => this.rng.next(),
                  90,
                  320,
                  3,
                  6.5,
                  0.55
                );
              }
              audioTrigger({
                type: 'ringBreak',
                intensity: 0.85,
                noteIndex: this.noteStep,
                pan,
              });
            }

            if (this.brokenCount >= this.ringCount && !this.won) {
              this.won = true;
              this.fx.addShake(15);
              this.fx.triggerSlowMo(0.6, 0.42);
              audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 2, pan: 0 });
              this.labels.push({
                x: CX,
                y: CY,
                vy: -50,
                text: 'ALL RINGS ESCAPED!',
                color: this.palette.accent,
                size: 58,
                life: 1.6,
                maxLife: 1.6,
              });
              break;
            }
          } else if (!inGap && dist + ball.radius >= innerWall && dist < outerWall + ball.radius) {
            const nx = dist > 1e-5 ? -dx / dist : 0;
            const ny = dist > 1e-5 ? -dy / dist : -1;
            ball.x = CX - nx * Math.max(0, innerWall - ball.radius);
            ball.y = CY - ny * Math.max(0, innerWall - ball.radius);

            const vDotN = ball.vx * nx + ball.vy * ny;
            if (vDotN < 0) {
              const tx = -ny;
              const ty = nx;
              const ringTangential = this.ringRotSpeed[ri] * speedMult * r * 0.14;

              ball.vx -= (1 + restitution) * vDotN * nx;
              ball.vy -= (1 + restitution) * vDotN * ny;
              ball.vx += tx * ringTangential + this.rng.range(-18, 18);
              ball.vy += ty * ringTangential;

              const minBounce = 360 * speedMult;
              const sp = Math.hypot(ball.vx, ball.vy);
              if (sp < minBounce && sp > 1e-4) {
                ball.vx = (ball.vx / sp) * minBounce;
                ball.vy = (ball.vy / sp) * minBounce;
              }

              if (growthRate > 0) {
                const maxAllowedR = Math.min(34, r * this.ringGapSpan[ri] * 0.28);
                ball.radius = Math.min(maxAllowedR, ball.radius * (1 + growthRate));
              }

              this.ringFlash[ri] = 1;
              this.bounceCount++;
              this.noteStep++;
              this.pulse = Math.max(this.pulse, 0.35);

              spawnParticles(
                this.particles,
                CX - nx * innerWall,
                CY - ny * innerWall,
                this.palette.colors[this.ringColorIdx[ri]],
                5,
                () => this.rng.next(),
                120,
                340,
                2.5,
                6,
                0.42
              );

              audioTrigger({
                type: 'bounce',
                intensity: clamp(Math.abs(vDotN) / 850, 0.3, 1),
                noteIndex: this.noteStep,
                pan,
              });
            }
            break;
          } else {
            break;
          }
        }
      } else {
        if (dist + ball.radius >= OUTER_ARENA_R) {
          const nx = dist > 1e-5 ? -dx / dist : 0;
          const ny = dist > 1e-5 ? -dy / dist : -1;
          ball.x = CX - nx * (OUTER_ARENA_R - ball.radius);
          ball.y = CY - ny * (OUTER_ARENA_R - ball.radius);
          const vDotN = ball.vx * nx + ball.vy * ny;
          if (vDotN < 0) {
            ball.vx -= (1 + Math.min(1.02, restitution)) * vDotN * nx;
            ball.vy -= (1 + Math.min(1.02, restitution)) * vDotN * ny;
            this.bounceCount++;
            this.noteStep++;
            audioTrigger({
              type: 'bounce',
              intensity: clamp(Math.abs(vDotN) / 900, 0.3, 1),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      }

      if (trailMax > 0) {
        const last = ball.trail[ball.trail.length - 1];
        if (!last || Math.hypot(ball.x - last.x, ball.y - last.y) > 5) {
          ball.trail.push({ x: ball.x, y: ball.y });
          if (ball.trail.length > trailMax) {
            ball.trail.shift();
          }
        }
      } else {
        ball.trail.length = 0;
      }
    }

    stepParticles(this.particles, effDt, gravity * 0.35);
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

    if (this.won) {
      ctx.save();
      ctx.strokeStyle = `${this.palette.accent}55`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(CX, CY, OUTER_ARENA_R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Center bold countdown watermark inside rings
    const remaining = this.ringCount - this.brokenCount;
    if (!this.won && this.ringCount >= 10) {
      ctx.save();
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = this.palette.text;
      ctx.font = '900 130px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(remaining), CX, CY);
      ctx.restore();
    }

    ctx.lineCap = 'round';
    for (let i = this.ringCount - 1; i >= 0; i--) {
      const broken = this.ringBroken[i] === 1;
      const breakAnim = this.ringBreakAnim[i];
      if (broken && breakAnim >= 1) continue;

      const gapHalf = this.ringGapSpan[i] * 0.5;
      const startAngle = this.ringGapAngle[i] + gapHalf;
      const endAngle = this.ringGapAngle[i] - gapHalf + Math.PI * 2;
      const r = broken ? this.ringR[i] + breakAnim * 65 : this.ringR[i];
      const alpha = broken ? 1 - breakAnim : 1;
      const color = this.palette.colors[this.ringColorIdx[i]];
      const flash = this.ringFlash[i];

      ctx.globalAlpha = alpha;
      ctx.lineWidth = this.ringThick[i];
      ctx.strokeStyle = flash > 0.25 ? '#ffffff' : color;
      ctx.beginPath();
      ctx.arc(CX, CY, r, startAngle, endAngle);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    for (const ball of this.balls) {
      if (ball.trail.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = ball.color;
        for (let i = 1; i < ball.trail.length; i++) {
          const t = i / ball.trail.length;
          ctx.globalAlpha = t * 0.42;
          ctx.lineWidth = Math.max(2, ball.radius * 1.45 * t);
          ctx.beginPath();
          ctx.moveTo(ball.trail[i - 1].x, ball.trail[i - 1].y);
          ctx.lineTo(ball.trail[i].x, ball.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      drawGlowCircle(ctx, ball.x, ball.y, ball.radius, ball.color, 1.65, 0.85);
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(ball.x - ball.radius * 0.28, ball.y - ball.radius * 0.28, ball.radius * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const sub = this.won
      ? `ALL ${this.ringCount} RINGS ESCAPED!`
      : `RINGS LEFT: ${remaining}  •  BOUNCES: ${this.bounceCount}`;
    drawTitleBanner(ctx, 1080, this.config.titleText, this.palette, sub);

    const progress = this.ringCount > 0 ? this.brokenCount / this.ringCount : 1;
    const barW = 540;
    const barH = 14;
    const barX = (1080 - barW) / 2;
    const barY = 1540;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    drawRoundRectPath(ctx, barX, barY, barW, barH, 7);
    ctx.fill();
    ctx.fillStyle = this.palette.accent;
    drawRoundRectPath(ctx, barX, barY, Math.max(14, barW * progress), barH, 7);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }
}
