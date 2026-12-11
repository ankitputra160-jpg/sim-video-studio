import { clamp } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
  drawRoundRectPath,
  renderFloatingLabels,
  renderParticles,
  spawnParticles,
  stepFloatingLabels,
  stepParticles,
  type FloatingLabel,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

const CX = 540;
const CY = 1040;
const R_OUT = 438;
const R_IN = 56;

const SHAPE_STAGES = [
  { id: 'line', label: 'LINE', sides: 2, reachFrac: 0.22 },
  { id: 'triangle', label: 'TRIANGLE', sides: 3, reachFrac: 0.38 },
  { id: 'square', label: 'SQUARE', sides: 4, reachFrac: 0.54 },
  { id: 'hexagon', label: 'HEXAGON', sides: 6, reachFrac: 0.72 },
  { id: 'octagon', label: 'OCTAGON', sides: 8, reachFrac: 0.88 },
  { id: 'sphere', label: 'BALL', sides: 0, reachFrac: 1.02 },
];

interface SpiralBrick {
  idx: number;
  theta0: number;
  theta1: number;
  rInner0: number;
  rOuter0: number;
  rInner1: number;
  rOuter1: number;
  cx: number;
  cy: number;
  color: string;
  broken: boolean;
}

export class SpiralShatterSim implements Simulation {
  public readonly id = 'spiralShatter';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private fx = new CameraFX();

  private turns = 5;
  private bricks: SpiralBrick[] = [];
  private brokenCount = 0;
  private maxBrokenPct = 0;

  private stageIdx = 0;
  private projTheta = 0;
  private projMaxTheta = 1;
  private projAngularSp = 0;
  private projSpin = 0;
  private projX = CX;
  private projY = CY;
  private stageCooldown = 0;

  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];
  private won = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.fx.reset();
    this.particles = [];
    this.labels = [];
    this.won = false;
    this.outroTimer = 0;
    this.stageIdx = 0;
    this.maxBrokenPct = 0;
    this.stageCooldown = 0;

    this.turns = clamp(Math.round(Number(config.spiralTurns ?? 5)), 3, 7);
    this.buildSpiralBricks();
    this.startStage(0);
  }

  private buildSpiralBricks(): void {
    this.bricks = [];
    this.brokenCount = 0;
    const totalAngle = this.turns * Math.PI * 2;
    const brickCount = this.turns * 44; // ~220 crisp glass bricks
    const turnPitch = (R_OUT - R_IN) / this.turns;
    const dTheta = totalAngle / brickCount;

    for (let i = 0; i < brickCount; i++) {
      // Spiral inward from outer entrance (t=0, r=R_OUT) to center skull (t=totalAngle, r=R_IN)
      const th0 = i * dTheta;
      const th1 = (i + 1) * dTheta;
      const frac0 = th0 / totalAngle;
      const frac1 = th1 / totalAngle;

      const rOut0 = R_OUT - frac0 * (R_OUT - R_IN - turnPitch * 0.85);
      const rIn0 = Math.max(R_IN, rOut0 - turnPitch * 0.88);
      const rOut1 = R_OUT - frac1 * (R_OUT - R_IN - turnPitch * 0.85);
      const rIn1 = Math.max(R_IN, rOut1 - turnPitch * 0.88);

      const midA = (th0 + th1) * 0.5;
      const midR = (rIn0 + rOut0) * 0.5;
      const hue = 152 + frac0 * 58; // Crisp emerald green outer -> electric sky blue inner!
      const light = 54 - frac0 * 8;

      this.bricks.push({
        idx: i,
        theta0: th0,
        theta1: th1,
        rInner0: rIn0,
        rOuter0: rOut0,
        rInner1: rIn1,
        rOuter1: rOut1,
        cx: CX + Math.cos(midA) * midR,
        cy: CY + Math.sin(midA) * midR,
        color: `hsl(${hue}, 82%, ${light}%)`,
        broken: false,
      });
    }
  }

  private startStage(idx: number): void {
    this.stageIdx = idx;
    this.projTheta = 0;
    const totalAngle = this.turns * Math.PI * 2;
    this.projMaxTheta = totalAngle;
    const speedMult = clamp(Number(this.config.speed ?? 1), 0.4, 2.4);
    this.projAngularSp = (5.4 + idx * 1.15) * speedMult;
    this.projSpin = 0;
    this.stageCooldown = 0;

    // Reset glass on each new round unless continuous mode selected
    if (String(this.config.spiralRegrow ?? 'regrow') === 'regrow' && idx > 0) {
      for (const b of this.bricks) b.broken = false;
      this.brokenCount = 0;
    }
    this.updateProjectilePosition();
  }

  private updateProjectilePosition(): void {
    const turnPitch = (R_OUT - R_IN) / this.turns;
    const frac = clamp(this.projTheta / Math.max(0.01, this.projMaxTheta), 0, 1);
    const rCenter = R_OUT - frac * (R_OUT - R_IN - turnPitch * 0.45) - turnPitch * 0.44;
    const osc = Math.sin(this.projTheta * 3.8) * turnPitch * 0.14;
    this.projX = CX + Math.cos(this.projTheta) * (rCenter + osc);
    this.projY = CY + Math.sin(this.projTheta) * (rCenter + osc);
  }

  isFinished(): boolean {
    return this.won && this.outroTimer >= 1.35;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.won) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const stage = SHAPE_STAGES[Math.min(this.stageIdx, SHAPE_STAGES.length - 1)];

    if (!this.won) {
      if (this.stageCooldown > 0) {
        this.stageCooldown -= dt;
        if (this.stageCooldown <= 0 && this.stageIdx + 1 < SHAPE_STAGES.length) {
          this.startStage(this.stageIdx + 1);
        }
      } else {
        const targetTheta = this.projMaxTheta * stage.reachFrac;
        const fracDone = this.projTheta / Math.max(0.01, targetTheta);
        // Earlier shapes decelerate cleanly as energy drains; final BALL accelerates to the center!
        const energyFactor =
          this.stageIdx === SHAPE_STAGES.length - 1
            ? 1.15 + fracDone * 0.35
            : Math.max(0.18, 1.1 - fracDone * 0.92);

        const dTheta = this.projAngularSp * energyFactor * effDt;
        this.projTheta += dTheta;
        this.projSpin += effDt * (8 + this.stageIdx * 2);
        this.updateProjectilePosition();

        // Shatter all bricks swept by projectile theta!
        for (let i = 0; i < this.bricks.length; i++) {
          const b = this.bricks[i];
          if (!b.broken && this.projTheta >= b.theta0) {
            b.broken = true;
            this.brokenCount++;
            const pct = (this.brokenCount / this.bricks.length) * 100;
            if (pct > this.maxBrokenPct) this.maxBrokenPct = pct;

            if ((i & 1) === 0) {
              spawnParticles(
                this.particles,
                b.cx,
                b.cy,
                b.color,
                4,
                () => this.rng.next(),
                100,
                340,
                3,
                6.5,
                0.45
              );
            }
            if ((i % 3) === 0) {
              this.fx.addShake(3.2);
              audioTrigger({
                type: 'shatter',
                profile: 'spiral',
                intensity: 0.72,
                noteIndex: Math.floor((b.idx / this.bricks.length) * 24),
                pan: clamp((b.cx - CX) / R_OUT, -0.85, 0.85),
              });
            }
          }
        }

        // Check stage end or finale!
        if (this.stageIdx === SHAPE_STAGES.length - 1 && this.brokenCount >= this.bricks.length) {
          this.won = true;
          this.fx.addShake(18);
          this.fx.triggerSlowMo(0.65, 0.4);
          audioTrigger({ type: 'win', profile: 'spiral', intensity: 1, noteIndex: 22, pan: 0 });
          spawnParticles(this.particles, CX, CY, '#5eead4', 60, () => this.rng.next(), 180, 680, 4, 10, 1.15);
          this.labels.push({
            x: CX,
            y: CY,
            vy: -50,
            text: 'CORE SHATTERED!',
            color: '#5eead4',
            size: 62,
            life: 1.5,
            maxLife: 1.5,
          });
        } else if (this.stageIdx < SHAPE_STAGES.length - 1 && this.projTheta >= targetTheta) {
          this.stageCooldown = 0.28;
          audioTrigger({ type: 'drop', intensity: 0.5, noteIndex: this.stageIdx + 2, pan: 0 });
        }
      }
    }

    stepParticles(this.particles, effDt, 160);
    stepFloatingLabels(this.labels, dt);
  }

  private drawShapeIcon(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    sides: number,
    angle: number,
    fill: string
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    if (sides === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (sides === 2) {
      drawRoundRectPath(ctx, -r * 1.1, -4, r * 2.2, 8, 4);
      ctx.fill();
    } else {
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2 - Math.PI * 0.5;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(ctx, 1080, 1920, '#07090e', '#030407', 'rgba(20, 184, 166, 0.1)', this.won ? 0.28 : 0);

    ctx.save();
    this.fx.applyShake(ctx);

    // 1. Stained-Glass Spiral Brick Tiles
    ctx.save();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#071318';
    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      if (b.broken) continue;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(CX + Math.cos(b.theta0) * b.rInner0, CY + Math.sin(b.theta0) * b.rInner0);
      ctx.lineTo(CX + Math.cos(b.theta0) * b.rOuter0, CY + Math.sin(b.theta0) * b.rOuter0);
      ctx.lineTo(CX + Math.cos(b.theta1) * b.rOuter1, CY + Math.sin(b.theta1) * b.rOuter1);
      ctx.lineTo(CX + Math.cos(b.theta1) * b.rInner1, CY + Math.sin(b.theta1) * b.rInner1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Crisp White Spiral Track Divider Wall
    const totalAngle = this.turns * Math.PI * 2;
    const turnPitch = (R_OUT - R_IN) / this.turns;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    const steps = this.turns * 72;
    for (let s = 0; s <= steps; s++) {
      const th = (s / steps) * totalAngle;
      const frac = th / totalAngle;
      const r = R_OUT - frac * (R_OUT - R_IN - turnPitch * 0.85);
      const px = CX + Math.cos(th) * r;
      const py = CY + Math.sin(th) * r;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    // 2. Center Core Skull / Gem Target
    if (!this.won) {
      drawGlowCircle(ctx, CX, CY, 44, '#14b8a6', 1.7, 0.55);
      ctx.save();
      ctx.fillStyle = '#0b1116';
      ctx.beginPath();
      ctx.arc(CX, CY, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 32px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', CX, CY + 2);
      ctx.restore();
    }

    // 3. Active Carving Shape Projectile
    if (!this.won) {
      const stage = SHAPE_STAGES[Math.min(this.stageIdx, SHAPE_STAGES.length - 1)];
      drawGlowCircle(ctx, this.projX, this.projY, 24, '#ffffff', 1.9, 0.55);
      this.drawShapeIcon(ctx, this.projX, this.projY, 22, stage.sides, this.projSpin, '#f8fafc');
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    // 4. Top Header + 6-Stage Evolution Capsule Tracker (exact spiral_shatter_2 layout!)
    const title = this.config.titleText?.trim() || 'Which shape reaches the center?';
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 46px "Inter", system-ui, sans-serif';
    ctx.fillText(title, CX, 195, 960);

    drawRoundRectPath(ctx, 70, 260, 940, 146, 73);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Connector line across stages
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(155, 320);
    ctx.lineTo(925, 320);
    ctx.stroke();

    for (let s = 0; s < SHAPE_STAGES.length; s++) {
      const st = SHAPE_STAGES[s];
      const sx = 155 + (s / (SHAPE_STAGES.length - 1)) * 770;
      const sy = 320;
      const isCurrent = s === this.stageIdx && !this.won;
      const isPast = s < this.stageIdx || this.won;

      if (isCurrent) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(sx, sy, 38, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.drawShapeIcon(
        ctx,
        sx,
        sy,
        isCurrent ? 22 : 16,
        st.sides,
        isCurrent ? this.projSpin : 0,
        isCurrent ? '#ffffff' : isPast ? '#64748b' : '#475569'
      );

      if (isPast && !this.won) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(sx - 18, sy - 18);
        ctx.lineTo(sx + 18, sy + 18);
        ctx.moveTo(sx + 18, sy - 18);
        ctx.lineTo(sx - 18, sy + 18);
        ctx.stroke();
      }

      ctx.fillStyle = isCurrent ? '#ffffff' : '#64748b';
      ctx.font = '700 18px "Inter", system-ui, sans-serif';
      ctx.fillText(st.label, sx, 376);
    }

    // Bottom Glass Broken % Status
    const pct = this.won ? 100 : (this.brokenCount / Math.max(1, this.bricks.length)) * 100;
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 32px "Inter", system-ui, sans-serif';
    ctx.fillText(`Glass broken: ${pct.toFixed(1)}%`, CX, 1555);
    ctx.restore();

    ctx.restore();
  }
}
