import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, lerp, resolveCircleCircle, SpatialHashGrid } from '../engine/physics';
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

interface MergeOrb {
  id: number;
  tier: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  angVel: number;
  spawnAnim: number;
  mergedThisStep: boolean;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

const TIER_RADII = [22, 30, 39, 49, 60, 72, 86, 102, 120, 140];
const TIER_POINTS = [10, 25, 60, 130, 280, 580, 1200, 2500, 5000, 10000];

const BOX_BOTTOM = 1545;
const BOX_TOP = 550;
const DROPPER_Y = 460;

export class ShapeMergerSim implements Simulation {
  public readonly id = 'shapeMerger';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new SpatialHashGrid<MergeOrb>(150);

  private orbs: MergeOrb[] = [];
  private shockwaves: Shockwave[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private boxWidth = 760;
  private maxTier = 9;
  private nextId = 1;
  private dropperX = 540;
  private targetDropX = 540;
  private nextTier = 0;
  private dropCooldown = 0.35;

  private score = 0;
  private combo = 0;
  private comboTimer = 0;
  private highestTier = 0;
  private noteStep = 0;
  private elapsed = 0;
  private overflowCount = 0;
  private finaleReached = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();

    this.orbs = [];
    this.shockwaves = [];
    this.particles = [];
    this.labels = [];

    this.boxWidth = clamp(Math.round(Number(config.containerWidth ?? 760)), 560, 920);
    this.maxTier = clamp(Math.round(Number(config.maxTier ?? 9)), 6, 10);
    this.nextId = 1;
    this.dropperX = 540;
    this.targetDropX = 540;
    this.nextTier = this.rng.int(0, 2);
    this.dropCooldown = 0.25;
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.highestTier = 0;
    this.noteStep = 0;
    this.elapsed = 0;
    this.overflowCount = 0;
    this.finaleReached = false;
    this.outroTimer = 0;

    const starterCount = clamp(Math.round(Number(config.ballCount ?? 4)), 0, 8);
    const left = 540 - this.boxWidth * 0.5 + 60;
    const right = 540 + this.boxWidth * 0.5 - 60;
    for (let i = 0; i < starterCount; i++) {
      const tier = this.rng.int(0, 2);
      const r = TIER_RADII[tier];
      this.orbs.push({
        id: this.nextId++,
        tier,
        x: this.rng.range(left, right),
        y: BOX_BOTTOM - r - i * 52,
        vx: this.rng.range(-40, 40),
        vy: 0,
        radius: r,
        angle: this.rng.range(0, Math.PI * 2),
        angVel: this.rng.range(-1.5, 1.5),
        spawnAnim: 1,
        mergedThisStep: false,
      });
    }
  }

  isFinished(): boolean {
    return this.finaleReached && this.outroTimer >= 1.2;
  }

  private getTierColor(tier: number): string {
    return this.palette.colors[tier % this.palette.colors.length];
  }

  private chooseNextDropX(): number {
    const left = 540 - this.boxWidth * 0.5 + TIER_RADII[this.nextTier] + 18;
    const right = 540 + this.boxWidth * 0.5 - TIER_RADII[this.nextTier] - 18;
    const smartAim = this.config.smartAim !== false;

    if (smartAim && this.rng.chance(0.75)) {
      const matching = this.orbs.filter((o) => o.tier === this.nextTier);
      if (matching.length > 0) {
        const pick = this.rng.pick(matching);
        return clamp(pick.x + this.rng.range(-36, 36), left, right);
      }
    }
    return this.rng.range(left, right);
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    const effDt = this.fx.step(dt, () => this.rng.next());
    if (this.finaleReached) {
      this.outroTimer += dt;
    }

    const speedMult = clamp(this.config.speed, 0.3, 2.5);
    const gravity = Math.max(300, this.config.gravity * 1350);
    const restitution = clamp(this.config.bounce, 0.15, 0.9);
    const dropRate = clamp(Number(this.config.dropRate ?? 1.35) * speedMult, 0.4, 3.2);

    const leftWall = 540 - this.boxWidth * 0.5;
    const rightWall = 540 + this.boxWidth * 0.5;

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }

    this.dropperX = lerp(this.dropperX, this.targetDropX, clamp(dt * 8 * speedMult, 0, 1));
    this.dropCooldown -= dt;
    if (!this.finaleReached && this.dropCooldown <= 0) {
      const r = TIER_RADII[this.nextTier];
      const spawnX = clamp(this.dropperX, leftWall + r + 8, rightWall - r - 8);
      this.orbs.push({
        id: this.nextId++,
        tier: this.nextTier,
        x: spawnX,
        y: DROPPER_Y + r + 10,
        vx: this.rng.range(-25, 25),
        vy: 140,
        radius: r,
        angle: this.rng.range(0, Math.PI * 2),
        angVel: this.rng.range(-1, 1),
        spawnAnim: 0.4,
        mergedThisStep: false,
      });

      audioTrigger({
        type: 'drop',
        intensity: 0.45,
        noteIndex: this.nextTier,
        pan: clamp((spawnX - 540) / 420, -0.85, 0.85),
      });

      this.nextTier = this.rng.int(0, Math.min(3, this.maxTier - 2));
      this.targetDropX = this.chooseNextDropX();
      this.dropCooldown = 1 / dropRate;
    }

    for (const o of this.orbs) {
      o.mergedThisStep = false;
      o.spawnAnim = Math.min(1, o.spawnAnim + dt * 5);
      o.vy += gravity * dt;
      o.vx *= Math.pow(0.992, dt * 60);
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.angle += o.angVel * dt;

      if (o.x - o.radius < leftWall) {
        o.x = leftWall + o.radius;
        if (o.vx < 0) o.vx = -o.vx * restitution;
        o.angVel = o.vy / Math.max(10, o.radius);
      } else if (o.x + o.radius > rightWall) {
        o.x = rightWall - o.radius;
        if (o.vx > 0) o.vx = -o.vx * restitution;
        o.angVel = -o.vy / Math.max(10, o.radius);
      }

      if (o.y + o.radius > BOX_BOTTOM) {
        o.y = BOX_BOTTOM - o.radius;
        if (o.vy > 0) o.vy = -o.vy * restitution;
        o.vx *= Math.pow(0.92, dt * 60);
        o.angVel = o.vx / Math.max(10, o.radius);
      }
    }

    const newOrbs: MergeOrb[] = [];
    const removeIds = new Set<number>();

    this.grid.forEachPair(this.orbs, (a, b) => {
      if (removeIds.has(a.id) || removeIds.has(b.id) || a.mergedThisStep || b.mergedThisStep) {
        return;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minDist = a.radius + b.radius;
      if (dx * dx + dy * dy >= minDist * minDist) return;

      if (a.tier === b.tier && a.tier < this.maxTier - 1) {
        a.mergedThisStep = true;
        b.mergedThisStep = true;
        removeIds.add(a.id);
        removeIds.add(b.id);

        const nextT = a.tier + 1;
        const newR = TIER_RADII[nextT];
        const mx = clamp((a.x + b.x) * 0.5, leftWall + newR + 4, rightWall - newR - 4);
        const my = Math.min(BOX_BOTTOM - newR, (a.y + b.y) * 0.5);
        const color = this.getTierColor(nextT);

        newOrbs.push({
          id: this.nextId++,
          tier: nextT,
          x: mx,
          y: my,
          vx: (a.vx + b.vx) * 0.35,
          vy: -135,
          radius: newR,
          angle: 0,
          angVel: this.rng.range(-2, 2),
          spawnAnim: 0.25,
          mergedThisStep: false,
        });

        for (const other of this.orbs) {
          if (other.id === a.id || other.id === b.id) continue;
          const odx = other.x - mx;
          const ody = other.y - my;
          const od = Math.hypot(odx, ody);
          if (od > 1 && od < newR * 3.2) {
            const push = (1 - od / (newR * 3.2)) * 220;
            other.vx += (odx / od) * push;
            other.vy += (ody / od) * push - 60;
          }
        }

        this.combo++;
        this.fx.addShake(Math.min(10, 3 + nextT));
        this.comboTimer = 1.25;
        this.noteStep = this.combo > 1 ? this.noteStep + 1 : nextT + 1;
        this.highestTier = Math.max(this.highestTier, nextT);

        const pts = TIER_POINTS[nextT] * Math.max(1, this.combo);
        this.score += pts;

        this.shockwaves.push({
          x: mx,
          y: my,
          radius: newR * 0.6,
          maxRadius: newR * 2.5,
          color,
          alpha: 0.9,
        });

        spawnParticles(
          this.particles,
          mx,
          my,
          color,
          14 + nextT * 2,
          () => this.rng.next(),
          130,
          450,
          3,
          8,
          0.55
        );

        this.labels.push({
          x: mx,
          y: my - newR * 0.4,
          vy: -95,
          text: this.combo > 1 ? `+${pts} (${this.combo}x!)` : `+${pts}`,
          color,
          size: this.combo > 1 ? 40 : 32,
          life: 0.9,
          maxLife: 0.9,
        });

        audioTrigger({
          type: this.combo >= 2 ? 'combo' : 'merge',
          intensity: clamp(0.45 + nextT * 0.08, 0.4, 1),
          noteIndex: this.noteStep,
          pan: clamp((mx - 540) / 420, -0.85, 0.85),
        });

        if (nextT >= this.maxTier - 1 && !this.finaleReached) {
          this.finaleReached = true;
          this.fx.addShake(14);
          this.fx.triggerSlowMo(0.55, 0.42);
          this.labels.push({
            x: 540,
            y: 780,
            vy: -35,
            text: 'MAX TIER UNLOCKED!',
            color: this.palette.accent,
            size: 54,
            life: 1.8,
            maxLife: 1.8,
          });
          audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
        }
      } else {
        resolveCircleCircle(a, b, restitution);
      }
    });

    if (removeIds.size > 0 || newOrbs.length > 0) {
      this.orbs = this.orbs.filter((o) => !removeIds.has(o.id)).concat(newOrbs);
    }

    const overflowing = this.orbs.filter((o) => o.y < BOX_TOP + 35 && Math.abs(o.vy) < 90);
    if (!this.finaleReached && (overflowing.length >= 2 || this.orbs.length > 40)) {
      const purged = this.orbs.filter((o) => o.tier <= 1).slice(0, 6);
      if (purged.length > 0) {
        const purgeSet = new Set(purged.map((p) => p.id));
        for (const p of purged) {
          spawnParticles(
            this.particles,
            p.x,
            p.y,
            this.getTierColor(p.tier),
            8,
            () => this.rng.next(),
            140,
            380,
            3,
            7,
            0.5
          );
        }
        this.orbs = this.orbs.filter((o) => !purgeSet.has(o.id));
        this.overflowCount++;
        this.labels.push({
          x: 540,
          y: BOX_TOP + 90,
          vy: -60,
          text: 'OVERFLOW CLEAR!',
          color: this.palette.accent,
          size: 36,
          life: 0.9,
          maxLife: 0.9,
        });
        audioTrigger({ type: 'ringBreak', intensity: 0.7, noteIndex: this.noteStep + 2, pan: 0 });
      }
    }

    // Also end cleanly after sustained run / overflow finale
    if (!this.finaleReached && (this.overflowCount >= 2 || (this.elapsed >= 18 && this.highestTier >= 5))) {
      this.finaleReached = true;
      this.labels.push({
        x: 540,
        y: 800,
        vy: -35,
        text: `FINAL SCORE: ${this.score.toLocaleString()}!`,
        color: this.palette.accent,
        size: 50,
        life: 1.6,
        maxLife: 1.6,
      });
      audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius = lerp(sw.radius, sw.maxRadius, clamp(dt * 9, 0, 1));
      sw.alpha -= dt * 2.4;
      if (sw.alpha <= 0) {
        const last = this.shockwaves.length - 1;
        if (i !== last) this.shockwaves[i] = this.shockwaves[last];
        this.shockwaves.pop();
      }
    }

    stepParticles(this.particles, effDt, gravity * 0.25);
    stepFloatingLabels(this.labels, dt);
  }

  private drawPolygon(
    ctx: CanvasRenderingContext2D,
    sides: number,
    radius: number,
    star = false
  ): void {
    ctx.beginPath();
    const pts = star ? sides * 2 : sides;
    for (let i = 0; i < pts; i++) {
      const r = star && i % 2 === 1 ? radius * 0.48 : radius;
      const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  private drawOrb(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    tier: number,
    angle: number,
    scale = 1
  ): void {
    const color = this.getTierColor(tier);
    const r = radius * scale;

    drawGlowCircle(ctx, x, y, r, color, 1.28, 0.18);

    ctx.save();
    ctx.translate(x, y);

    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(10, 12, 24, 0.42)';
    const innerR = r * 0.56;
    if (tier === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, innerR * 0.65, 0, Math.PI * 2);
      ctx.fill();
    } else if (tier === 1) {
      this.drawPolygon(ctx, 3, innerR);
      ctx.fill();
    } else if (tier === 2) {
      this.drawPolygon(ctx, 4, innerR);
      ctx.fill();
    } else if (tier === 3) {
      this.drawPolygon(ctx, 5, innerR);
      ctx.fill();
    } else if (tier === 4) {
      this.drawPolygon(ctx, 6, innerR);
      ctx.fill();
    } else {
      this.drawPolygon(ctx, 5 + (tier % 3), innerR * 1.08, true);
      ctx.fill();
    }
    ctx.restore();

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.arc(-r * 0.3, -r * 0.3, r * 0.22, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.combo > 1 ? 0.45 : 0);
    ctx.save();
    this.fx.applyShake(ctx);

    const leftWall = 540 - this.boxWidth * 0.5;
    const rightWall = 540 + this.boxWidth * 0.5;

    ctx.save();
    drawRoundRectPath(ctx, leftWall, BOX_TOP, this.boxWidth, BOX_BOTTOM - BOX_TOP, 28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.fill();

    ctx.strokeStyle = this.palette.border;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leftWall, BOX_TOP);
    ctx.lineTo(leftWall, BOX_BOTTOM - 28);
    ctx.quadraticCurveTo(leftWall, BOX_BOTTOM, leftWall + 28, BOX_BOTTOM);
    ctx.lineTo(rightWall - 28, BOX_BOTTOM);
    ctx.quadraticCurveTo(rightWall, BOX_BOTTOM, rightWall, BOX_BOTTOM - 28);
    ctx.lineTo(rightWall, BOX_TOP);
    ctx.stroke();

    ctx.setLineDash([14, 14]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(leftWall + 16, BOX_TOP + 24);
    ctx.lineTo(rightWall - 16, BOX_TOP + 24);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    if (!this.finaleReached) {
      const nextR = TIER_RADII[this.nextTier];
      const dropX = clamp(this.dropperX, leftWall + nextR + 8, rightWall - nextR - 8);
      ctx.save();
      ctx.setLineDash([8, 10]);
      ctx.strokeStyle = `${this.getTierColor(this.nextTier)}55`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(dropX, DROPPER_Y + nextR);
      ctx.lineTo(dropX, BOX_BOTTOM - 20);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      this.drawOrb(ctx, dropX, DROPPER_Y, nextR, this.nextTier, 0, 1);
    }

    for (const sw of this.shockwaves) {
      ctx.save();
      ctx.globalAlpha = clamp(sw.alpha, 0, 1);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const o of this.orbs) {
      const popScale = o.spawnAnim < 1 ? 0.5 + 0.5 * Math.sin((o.spawnAnim * Math.PI) / 2) : 1;
      this.drawOrb(ctx, o.x, o.y, o.radius, o.tier, o.angle, popScale);
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    ctx.save();
    const ladderCount = Math.min(this.maxTier, 9);
    const ladderStep = 56;
    const ladderStartX = 540 - ((ladderCount - 1) * ladderStep) / 2;
    for (let t = 0; t < ladderCount; t++) {
      const lx = ladderStartX + t * ladderStep;
      const ly = 376;
      const lr = 10 + t * 1.4;
      ctx.globalAlpha = t <= this.highestTier ? 1 : 0.35;
      ctx.fillStyle = this.getTierColor(t);
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const sub =
      this.combo >= 2
        ? `SCORE: ${this.score.toLocaleString()}  •  COMBO x${this.combo}!`
        : `SCORE: ${this.score.toLocaleString()}  •  TIER ${this.highestTier + 1}/${this.maxTier}`;
    drawTitleBanner(ctx, 1080, this.config.titleText, this.palette, sub);

    ctx.restore();
  }
}
