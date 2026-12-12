import { clamp, normalizeAngle } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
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
const R_IN = 215;
const R_OUT = 458;

interface GlassWedgeBlock {
  startAngle: number;
  endAngle: number;
  hp: number;
  maxHp: number;
  color: string;
  flash: number;
  shattered: boolean;
}

const WEDGE_COLORS = [
  '#831843',
  '#9d174d',
  '#be185d',
  '#a21caf',
  '#7e22ce',
  '#6d28d9',
  '#4f46e5',
  '#0284c7',
  '#0d9488',
  '#ca8a04',
  '#d97706',
];

export class GlassShatterSim implements Simulation {
  public readonly id = 'glassShatter';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private fx = new CameraFX();

  private blocks: GlassWedgeBlock[] = [];
  private currentBlockIdx = 0;
  private exitStartAngle = -Math.PI * 0.5 - 0.52;
  private exitEndAngle = -Math.PI * 0.5;

  private sweeperAngle = 0;
  private sweeperOmega = 0.145;
  private ballR = 0.5 * (R_IN + R_OUT);
  private ballAngle = 0;
  private ballVr = 0;
  private ballVAngle = 0;
  private ballRadius = 18;
  private hitDamage = 1;

  private shatterCount = 0;
  private totalInitialHp = 0;
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];
  private willPin = false;
  private finished = false;
  private outcome: 'escaped' | 'pinned' | null = null;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.fx.reset();
    this.particles = [];
    this.labels = [];
    this.finished = false;
    this.outcome = null;
    this.outroTimer = 0;
    this.shatterCount = 0;
    this.currentBlockIdx = 0;
    this.hitDamage = 1;

    const count = clamp(Math.round(Number(config.layerCount ?? 9)), 4, 12);
    const speedMult = clamp(Number(config.speed ?? 1), 0.4, 2.5);
    const endingMode = String(config.endingMode ?? 'escapes');
    const numberRule = String(config.numberRule ?? 'doubling');

    // Arrange blocks clockwise from 12:00 exit gap around almost 305 degrees
    const exitGap = 0.48;
    const totalArc = Math.PI * 2 - exitGap - 0.55;
    this.exitEndAngle = -Math.PI * 0.5;
    this.exitStartAngle = this.exitEndAngle - exitGap;

    // Last 3 blocks occupy top-left leading directly to EXIT!
    const arcPerBlock = totalArc / count;
    this.blocks = [];
    this.totalInitialHp = 0;

    // Distribute HP: doubling up to 2048 cleanly!
    const startPow = Math.max(1, 12 - count);
    for (let i = 0; i < count; i++) {
      const a0 = this.exitEndAngle + 0.52 + i * arcPerBlock;
      const a1 = a0 + arcPerBlock;
      let hp = 16;
      if (numberRule === 'doubling') {
        hp = Math.pow(2, startPow + i);
      } else if (numberRule === 'escalating') {
        hp = (i + 1) * 35;
      } else {
        hp = 40 + i * 25;
      }
      this.totalInitialHp += hp;
      this.blocks.push({
        startAngle: a0,
        endAngle: a1,
        hp,
        maxHp: hp,
        color: WEDGE_COLORS[(WEDGE_COLORS.length - count + i + WEDGE_COLORS.length) % WEDGE_COLORS.length],
        flash: 0,
        shattered: false,
      });
    }

    this.sweeperAngle = this.exitEndAngle + 0.04;
    // Calibrate sweeper angular velocity so total race sweeps smoothly in ~24-35s
    this.willPin =
      endingMode === 'pinned' || (endingMode === 'random' && this.rng.next() < 0.35);
    const willPin = this.willPin;
    this.sweeperOmega = (willPin ? 0.22 : 0.145) * speedMult;

    this.ballAngle = this.exitEndAngle + 0.28;
    this.ballR = (R_IN + R_OUT) * 0.5;
    this.ballVr = 420 * speedMult;
    this.ballVAngle = 2.6 * speedMult;
    this.ballRadius = clamp(Number(config.ballSize ?? 19), 12, 26);
  }

  isFinished(): boolean {
    return this.finished && this.outroTimer >= 1.8;
  }

  private getCurrentRemainingHits(): number {
    if (this.currentBlockIdx >= this.blocks.length) return 0;
    return this.blocks[this.currentBlockIdx].hp;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.finished) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(Number(this.config.speed ?? 1), 0.4, 2.5);

    for (const b of this.blocks) {
      if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * 6);
    }

    if (!this.finished) {
      this.sweeperAngle += this.sweeperOmega * effDt;
      if (!this.willPin && this.currentBlockIdx < this.blocks.length) {
        const curBlk = this.blocks[this.currentBlockIdx];
        const minPocket = (this.ballRadius / Math.max(200, this.ballR)) * 2.15;
        if (this.sweeperAngle > curBlk.startAngle - minPocket) {
          this.sweeperAngle = curBlk.startAngle - minPocket;
        }
      }
    }

    // Orbit + radial corridor physics inside ring sector [R_IN, R_OUT]
    const angularDrag = this.finished ? 0.96 : 1.0;
    this.ballVr += (this.rng.range(-180, 180)) * effDt;
    this.ballR += this.ballVr * effDt;
    this.ballAngle += this.ballVAngle * angularDrag * effDt;

    if (!this.finished) {
      // Bounce off inner & outer circular corridor walls
      if (this.ballR - this.ballRadius < R_IN) {
        this.ballR = R_IN + this.ballRadius;
        this.ballVr = Math.abs(this.ballVr) + 40;
      } else if (this.ballR + this.ballRadius > R_OUT) {
        this.ballR = R_OUT - this.ballRadius;
        this.ballVr = -Math.abs(this.ballVr) - 40;
      }

      const rMid = Math.max(200, this.ballR);
      const angHalfBall = this.ballRadius / rMid;

      // Bounce off approaching Sweeper Wall (left/trailing boundary)
      if (this.ballAngle - angHalfBall < this.sweeperAngle) {
        this.ballAngle = this.sweeperAngle + angHalfBall;
        this.ballVAngle = Math.max(1.8 * speedMult, Math.abs(this.ballVAngle) * 1.02);
        this.ballVr += this.rng.range(-140, 140);
      }

      // Check front boundary against active glass wedge block OR EXIT!
      if (this.currentBlockIdx < this.blocks.length) {
        const blk = this.blocks[this.currentBlockIdx];
        if (this.ballAngle + angHalfBall >= blk.startAngle) {
          this.ballAngle = blk.startAngle - angHalfBall;
          const pocketSpan = Math.max(0.06, blk.startAngle - this.sweeperAngle);
          // Pocket compression boosts strike speed + damage dynamically so 2048 breaks in intense rattle!
          const squeezeBoost = clamp(0.42 / pocketSpan, 1, 7.5);
          this.ballVAngle = -Math.max(2.0 * speedMult * Math.sqrt(squeezeBoost), Math.abs(this.ballVAngle));

          const dmg = Math.max(1, Math.round(this.hitDamage * clamp(squeezeBoost * 0.65, 1, 16)));
          blk.hp = Math.max(0, blk.hp - dmg);
          blk.flash = 1;

          const hx = CX + Math.cos(blk.startAngle) * this.ballR;
          const hy = CY + Math.sin(blk.startAngle) * this.ballR;
          spawnParticles(
            this.particles,
            hx,
            hy,
            '#fbcfe8',
            4,
            () => this.rng.next(),
            90,
            260,
            2,
            5,
            0.35
          );
          audioTrigger({
            type: 'bounce',
            intensity: clamp(0.45 + squeezeBoost * 0.08, 0.4, 0.95),
            noteIndex: Math.min(24, this.shatterCount * 2 + Math.floor(squeezeBoost)),
            pan: clamp((hx - CX) / R_OUT, -0.85, 0.85),
          });

          if (blk.hp <= 0) {
            blk.shattered = true;
            this.shatterCount++;
            this.currentBlockIdx++;
            // Power up strike slightly after each shattered glass wall so later 1024/2048 walls remain thrilling!
            this.hitDamage = Math.min(24, Math.max(1, Math.round(Math.pow(1.42, this.shatterCount))));
            this.fx.addShake(9);
            const midA = (blk.startAngle + blk.endAngle) * 0.5;
            const bx = CX + Math.cos(midA) * ((R_IN + R_OUT) * 0.5);
            const by = CY + Math.sin(midA) * ((R_IN + R_OUT) * 0.5);
            spawnParticles(
              this.particles,
              bx,
              by,
              blk.color,
              22,
              () => this.rng.next(),
              150,
              460,
              4,
              9,
              0.72
            );
            audioTrigger({
              type: 'shatter',
              intensity: 0.95,
              noteIndex: this.shatterCount + 4,
              pan: clamp((bx - CX) / R_OUT, -0.85, 0.85),
            });
          }

          // Check pinned condition if pocket crushed smaller than ball diameter!
          if (this.willPin && !blk.shattered && blk.startAngle - this.sweeperAngle <= angHalfBall * 1.45) {
            this.finished = true;
            this.outcome = 'pinned';
            this.fx.addShake(15);
            this.fx.triggerSlowMo(0.6, 0.45);
            audioTrigger({ type: 'shatter', intensity: 1, noteIndex: 1, pan: 0 });
            this.labels.push({
              x: CX,
              y: CY - 140,
              vy: -40,
              text: 'PINNED BY THE WALL!',
              color: '#fb7185',
              size: 54,
              life: 1.5,
              maxLife: 1.5,
            });
          }
        }
      } else {
        // All blocks shattered -> escaped through EXIT gap!
        const finalExitA = this.blocks[this.blocks.length - 1].endAngle + 0.15;
        if (this.ballAngle >= finalExitA && !this.finished) {
          this.finished = true;
          this.outcome = 'escaped';
          this.fx.addShake(16);
          this.fx.triggerSlowMo(0.7, 0.4);
          this.ballVr = 420;
          audioTrigger({ type: 'win', intensity: 1, noteIndex: 16, pan: 0 });
          const ex = CX + Math.cos(finalExitA) * 340;
          const ey = CY + Math.sin(finalExitA) * 340;
          spawnParticles(this.particles, ex, ey, '#fde047', 42, () => this.rng.next(), 180, 560, 4, 9, 1.0);
          this.labels.push({
            x: CX,
            y: CY - 140,
            vy: -45,
            text: 'ESCAPED 2048!',
            color: '#fde047',
            size: 62,
            life: 1.6,
            maxLife: 1.6,
          });
        }
      }
    }

    stepParticles(this.particles, effDt, 180);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(ctx, 1080, 1920, '#090f18', '#05080f', 'rgba(217, 70, 239, 0.1)', 0);

    ctx.save();
    this.fx.applyShake(ctx);

    // 1. Circular Ring Corridor walls (golden champagne rims)
    const activeEnd =
      this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].endAngle : this.exitStartAngle;
    const gapSpan = 0.52;
    const corridorStart = normalizeAngle(activeEnd);
    const corridorEnd = corridorStart + (Math.PI * 2 - gapSpan);

    ctx.save();
    ctx.fillStyle = '#070a12';
    ctx.beginPath();
    ctx.arc(CX, CY, R_OUT, 0, Math.PI * 2);
    ctx.arc(CX, CY, R_IN, Math.PI * 2, 0, true);
    ctx.fill();

    // Numbered Glass Wedge Blocks
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.shattered) continue;

      ctx.beginPath();
      ctx.arc(CX, CY, R_OUT, b.startAngle, b.endAngle);
      ctx.arc(CX, CY, R_IN, b.endAngle, b.startAngle, true);
      ctx.closePath();

      ctx.fillStyle = b.flash > 0.25 ? '#f472b6' : b.color;
      ctx.fill();

      // Subtle stained-glass fracture highlight & golden border
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#e2c07d';
      ctx.stroke();

      // Label value centered inside wedge
      const midA = (b.startAngle + b.endAngle) * 0.5;
      const midR = (R_IN + R_OUT) * 0.5;
      const tx = CX + Math.cos(midA) * midR;
      const ty = CY + Math.sin(midA) * midR;
      ctx.save();
      ctx.font = '900 32px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(String(b.hp), tx, ty);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(b.hp), tx, ty);
      ctx.restore();
    }

    // Outer & Inner Golden Corridor Rails (with EXIT gap open!)
    ctx.strokeStyle = '#e5c17b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(CX, CY, R_OUT, corridorStart, corridorEnd);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(CX, CY, R_IN, 0, Math.PI * 2);
    ctx.stroke();

    // Sweeper Wall (glowing radial laser gate)
    const sx0 = CX + Math.cos(this.sweeperAngle) * R_IN;
    const sy0 = CY + Math.sin(this.sweeperAngle) * R_IN;
    const sx1 = CX + Math.cos(this.sweeperAngle) * R_OUT;
    const sy1 = CY + Math.sin(this.sweeperAngle) * R_OUT;
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(sx0, sy0);
    ctx.lineTo(sx1, sy1);
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // EXIT label near top opening
    const exitMid = activeEnd + gapSpan * 0.5;
    ctx.fillStyle = '#facc15';
    ctx.font = '900 32px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('EXIT', CX + Math.cos(exitMid) * (R_OUT + 44), CY + Math.sin(exitMid) * (R_OUT + 44));

    // Center Chamber Giant Bold "HITS LEFT" Counter
    ctx.fillStyle = '#0c121e';
    ctx.beginPath();
    ctx.arc(CX, CY, R_IN - 4, 0, Math.PI * 2);
    ctx.fill();

    const hitsLeft = this.getCurrentRemainingHits();
    ctx.fillStyle = this.outcome === 'escaped' ? '#fde047' : '#e879f9';
    ctx.font = '900 108px "Inter", system-ui, sans-serif';
    ctx.fillText(this.outcome === 'escaped' ? '0' : String(hitsLeft), CX, CY - 14);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '800 28px "Inter", system-ui, sans-serif';
    ctx.fillText('HITS LEFT', CX, CY + 60);
    ctx.restore();

    // Trapped Bright Orb
    const bx = CX + Math.cos(this.ballAngle) * this.ballR;
    const by = CY + Math.sin(this.ballAngle) * this.ballR;
    drawGlowCircle(ctx, bx, by, this.ballRadius + 2, '#f472b6', 2.0, 0.7);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx, by, this.ballRadius * 0.85, 0, Math.PI * 2);
    ctx.fill();

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    // Bold Impact Hook Title
    const title = this.config.titleText?.trim() || 'CAN IT REACH 2048?';
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 72px Impact, "Arial Black", "Inter", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(title.toUpperCase(), CX, 200, 960);

    const lastHp = this.blocks.length > 0 ? this.blocks[this.blocks.length - 1].maxHp : 2048;
    const firstHp = this.blocks.length > 0 ? this.blocks[0].maxHp : 1;
    ctx.fillStyle = '#facc15';
    ctx.font = '800 32px "Inter", system-ui, sans-serif';
    ctx.fillText(`${firstHp}  →  ${lastHp}`, CX, 276);
    ctx.restore();

    ctx.restore();
  }
}
