import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, isAngleInArc, normalizeAngle } from '../engine/physics';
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

interface Ring {
  index: number;
  radius: number;
  thickness: number;
  gapAngle: number;
  gapSpan: number;
  rotSpeed: number;
  color: string;
  broken: boolean;
  flash: number;
  breakAnim: number;
}

interface EscapeBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
  escapedAll: boolean;
}

const CX = 540;
const CY = 980;
const OUTER_ARENA_R = 490;

export class RingEscapeSim implements Simulation {
  public readonly id = 'ringEscape';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;

  private rings: Ring[] = [];
  private balls: EscapeBall[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private bounceCount = 0;
  private brokenCount = 0;
  private noteStep = 0;
  private pulse = 0;
  private won = false;
  private elapsed = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.particles = [];
    this.labels = [];
    this.bounceCount = 0;
    this.brokenCount = 0;
    this.noteStep = 0;
    this.pulse = 0;
    this.won = false;
    this.elapsed = 0;

    const ringCount = clamp(Math.round(Number(config.ringCount ?? 10)), 4, 20);
    const gapDeg = clamp(Number(config.gapSize ?? 48), 24, 95);
    const gapSpan = (gapDeg * Math.PI) / 180;
    const minR = 125;
    const maxR = 465;
    const stepR = ringCount > 1 ? (maxR - minR) / (ringCount - 1) : 0;

    this.rings = [];
    for (let i = 0; i < ringCount; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const baseSpeed = 0.65 + (i / ringCount) * 0.75 + this.rng.range(-0.15, 0.25);
      this.rings.push({
        index: i,
        radius: minR + i * stepR,
        thickness: clamp(stepR * 0.34, 8, 15),
        gapAngle: this.rng.range(0, Math.PI * 2),
        gapSpan: gapSpan * (1 + (i / ringCount) * 0.12),
        rotSpeed: dir * baseSpeed,
        color: this.palette.colors[i % this.palette.colors.length],
        broken: false,
        flash: 0,
        breakAnim: 0,
      });
    }

    const ballCount = clamp(Math.round(Number(config.ballCount ?? 1)), 1, 5);
    this.balls = [];
    for (let i = 0; i < ballCount; i++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const launchSpeed = (340 + this.rng.range(0, 140)) * clamp(config.speed, 0.3, 2.5);
      const offsetR = ballCount > 1 ? 24 : 0;
      const spawnAngle = (i / ballCount) * Math.PI * 2;
      this.balls.push({
        x: CX + Math.cos(spawnAngle) * offsetR,
        y: CY - 18 + Math.sin(spawnAngle) * offsetR,
        vx: Math.cos(angle) * launchSpeed,
        vy: Math.sin(angle) * launchSpeed - 90,
        radius: clamp(18 - ballCount * 1.2, 11, 20),
        color: this.palette.colors[(i * 2) % this.palette.colors.length],
        trail: [],
        escapedAll: false,
      });
    }
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    this.pulse = Math.max(0, this.pulse - dt * 3.5);
    const speedMult = clamp(this.config.speed, 0.25, 3);
    const gravity = this.config.gravity * 900;
    const restitution = clamp(this.config.bounce, 0.4, 1.18);
    const growthRate = clamp(Number(this.config.growthRate ?? 0.015), 0, 0.06);
    const trailMax = clamp(Math.round(Number(this.config.trailLength ?? 24)), 0, 48);

    // Rotate active rings and decay shatter animations
    for (const ring of this.rings) {
      if (!ring.broken) {
        ring.gapAngle = normalizeAngle(ring.gapAngle + ring.rotSpeed * speedMult * dt);
        ring.flash = Math.max(0, ring.flash - dt * 4);
      } else if (ring.breakAnim < 1) {
        ring.breakAnim = Math.min(1, ring.breakAnim + dt * 2.4);
      }
    }

    const activeRing = this.rings.find((r) => !r.broken) ?? null;

    for (const ball of this.balls) {
      ball.vy += gravity * dt;

      // Keep minimum kinetic energy so ball never stalls at bottom
      const maxSpeed = 1450 * speedMult;
      const curSpeed = Math.hypot(ball.vx, ball.vy);
      if (curSpeed > maxSpeed) {
        const s = maxSpeed / curSpeed;
        ball.vx *= s;
        ball.vy *= s;
      }

      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;

      const dx = ball.x - CX;
      const dy = ball.y - CY;
      const dist = Math.hypot(dx, dy);
      const theta = normalizeAngle(Math.atan2(dy, dx));
      const pan = clamp((ball.x - CX) / 480, -0.85, 0.85);

      if (activeRing) {
        const innerWall = activeRing.radius - activeRing.thickness * 0.5;
        const outerWall = activeRing.radius + activeRing.thickness * 0.5;
        const gapStart = normalizeAngle(activeRing.gapAngle - activeRing.gapSpan * 0.5);
        const inGap = isAngleInArc(theta, gapStart, activeRing.gapSpan);

        if (inGap && dist >= outerWall) {
          // Ball escaped through the ring gap! Shatter this ring
          activeRing.broken = true;
          this.brokenCount++;
          this.pulse = 1;
          this.noteStep += 2;

          // Burst particles along the ring
          for (let k = 0; k < 24; k++) {
            const a = (k / 24) * Math.PI * 2;
            spawnParticles(
              this.particles,
              CX + Math.cos(a) * activeRing.radius,
              CY + Math.sin(a) * activeRing.radius,
              activeRing.color,
              2,
              () => this.rng.next(),
              90,
              320,
              3,
              7,
              0.65
            );
          }

          this.labels.push({
            x: ball.x,
            y: ball.y - 30,
            vy: -110,
            text: `RING ${activeRing.index + 1} BREAK!`,
            color: activeRing.color,
            size: 32,
            life: 0.75,
            maxLife: 0.75,
          });

          audioTrigger({
            type: 'ringBreak',
            intensity: 0.9,
            noteIndex: this.noteStep,
            pan,
          });

          if (this.brokenCount >= this.rings.length && !this.won) {
            this.won = true;
            audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 2, pan: 0 });
            this.labels.push({
              x: CX,
              y: CY,
              vy: -55,
              text: 'ESCAPED!',
              color: this.palette.accent,
              size: 64,
              life: 1.6,
              maxLife: 1.6,
            });
          }
        } else if (!inGap && dist + ball.radius >= innerWall && dist < outerWall + ball.radius) {
          // Bounce off inner ring surface
          const nx = dist > 1e-5 ? -dx / dist : 0;
          const ny = dist > 1e-5 ? -dy / dist : -1;
          ball.x = CX - nx * Math.max(0, innerWall - ball.radius);
          ball.y = CY - ny * Math.max(0, innerWall - ball.radius);

          const vDotN = ball.vx * nx + ball.vy * ny;
          if (vDotN < 0) {
            // Tangential velocity imparted by rotating ring surface
            const tx = -ny;
            const ty = nx;
            const ringTangential = activeRing.rotSpeed * speedMult * activeRing.radius * 0.14;

            ball.vx -= (1 + restitution) * vDotN * nx;
            ball.vy -= (1 + restitution) * vDotN * ny;
            ball.vx += tx * ringTangential + this.rng.range(-18, 18);
            ball.vy += ty * ringTangential;

            // Ensure minimum bounce energy so ball keeps rising
            const minBounce = 340 * speedMult;
            const sp = Math.hypot(ball.vx, ball.vy);
            if (sp < minBounce && sp > 1e-4) {
              ball.vx = (ball.vx / sp) * minBounce;
              ball.vy = (ball.vy / sp) * minBounce;
            }

            if (growthRate > 0) {
              const maxAllowedR = Math.min(34, activeRing.radius * activeRing.gapSpan * 0.28);
              ball.radius = Math.min(maxAllowedR, ball.radius * (1 + growthRate));
            }

            activeRing.flash = 1;
            this.bounceCount++;
            this.noteStep++;
            this.pulse = Math.max(this.pulse, 0.35);

            const hitX = CX - nx * innerWall;
            const hitY = CY - ny * innerWall;
            spawnParticles(
              this.particles,
              hitX,
              hitY,
              activeRing.color,
              9,
              () => this.rng.next(),
              120,
              360,
              3,
              6.5,
              0.45
            );

            audioTrigger({
              type: 'bounce',
              intensity: clamp(Math.abs(vDotN) / 850, 0.25, 1),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      } else {
        // All rings broken: bounce inside outer showcase boundary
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
            spawnParticles(
              this.particles,
              ball.x,
              ball.y,
              ball.color,
              10,
              () => this.rng.next(),
              140,
              400,
              3,
              7,
              0.5
            );
            audioTrigger({
              type: 'bounce',
              intensity: clamp(Math.abs(vDotN) / 900, 0.3, 1),
              noteIndex: this.noteStep,
              pan,
            });
          }
        }
      }

      // Update trail once per visual frame rate (~every sub-step if small or capped)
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

    stepParticles(this.particles, dt, gravity * 0.35);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.pulse);

    // Subtle outer boundary halo after rings break
    if (this.won) {
      ctx.save();
      ctx.strokeStyle = `${this.palette.accent}55`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(CX, CY, OUTER_ARENA_R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw rings (outer to inner)
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      if (ring.broken && ring.breakAnim >= 1) continue;

      ctx.save();
      const gapHalf = ring.gapSpan * 0.5;
      const startAngle = ring.gapAngle + gapHalf;
      const endAngle = ring.gapAngle - gapHalf + Math.PI * 2;

      const r = ring.broken ? ring.radius + ring.breakAnim * 70 : ring.radius;
      const alpha = ring.broken ? 1 - ring.breakAnim : 1;

      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.lineWidth = ring.thickness;
      ctx.strokeStyle = ring.flash > 0.1 ? '#ffffff' : ring.color;

      if (ring.flash > 0.05) {
        ctx.shadowColor = ring.color;
        ctx.shadowBlur = 24 * ring.flash;
      }

      ctx.beginPath();
      ctx.arc(CX, CY, r, startAngle, endAngle);
      ctx.stroke();
      ctx.restore();
    }

    // Draw ball trails & balls
    for (const ball of this.balls) {
      if (ball.trail.length > 1) {
        for (let i = 1; i < ball.trail.length; i++) {
          const t = i / ball.trail.length;
          ctx.save();
          ctx.globalAlpha = t * 0.45;
          ctx.strokeStyle = ball.color;
          ctx.lineWidth = Math.max(2, ball.radius * 1.45 * t);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(ball.trail[i - 1].x, ball.trail[i - 1].y);
          ctx.lineTo(ball.trail[i].x, ball.trail[i].y);
          ctx.stroke();
          ctx.restore();
        }
      }

      ctx.save();
      ctx.shadowColor = ball.color;
      ctx.shadowBlur = 22;
      ctx.fillStyle = ball.color;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
      ctx.fill();

      // Inner bright core
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(
        ball.x - ball.radius * 0.28,
        ball.y - ball.radius * 0.28,
        ball.radius * 0.32,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);

    const remaining = this.rings.length - this.brokenCount;
    const sub = this.won
      ? `ALL ${this.rings.length} RINGS ESCAPED!`
      : `RINGS LEFT: ${remaining}  •  BOUNCES: ${this.bounceCount}`;
    drawTitleBanner(ctx, 1080, this.config.titleText, this.palette, sub);

    // Bottom progress bar inside safe zone
    const progress = this.rings.length > 0 ? this.brokenCount / this.rings.length : 1;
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
