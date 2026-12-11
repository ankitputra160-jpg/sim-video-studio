import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, resolveCircleCircle, SpatialHashGrid } from '../engine/physics';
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

interface FighterBall {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  color: string;
  flash: number;
  kills: number;
  alive: boolean;
  boostTimer: number;
  trail: Array<{ x: number; y: number }>;
}

interface PowerUpOrb {
  x: number;
  y: number;
  kind: 'heal' | 'fury';
  radius: number;
  pulse: number;
}

const CX = 540;
const CY = 960;
const INITIAL_ARENA_R = 445;

export class BallBattleSim implements Simulation {
  public readonly id = 'ballBattle';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new SpatialHashGrid<FighterBall>(72);

  private fighters: FighterBall[] = [];
  private aliveFighters: FighterBall[] = [];
  private powerUps: PowerUpOrb[] = [];
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  private arenaRadius = INITIAL_ARENA_R;
  private elapsed = 0;
  private powerUpTimer = 2.4;
  private noteStep = 0;
  private winAnnounced = false;
  private outroTimer = 0;
  private screenFlash = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.fighters = [];
    this.aliveFighters = [];
    this.powerUps = [];
    this.particles = [];
    this.labels = [];
    this.arenaRadius = INITIAL_ARENA_R;
    this.elapsed = 0;
    this.powerUpTimer = 2.2;
    this.noteStep = 0;
    this.winAnnounced = false;
    this.outroTimer = 0;
    this.screenFlash = 0;

    const count = clamp(Math.round(Number(config.ballCount ?? 6)), 2, 200);
    const startHp = clamp(Math.round(Number(config.startingHp ?? 100)), 40, 300);
    const baseSpeed = 380 * clamp(config.speed, 0.3, 2.5);
    const maxSafeR = Math.sqrt((INITIAL_ARENA_R * INITIAL_ARENA_R * 0.42) / count);
    const baseRadius = clamp(Math.min(50 - count * 0.3, maxSafeR), 10, 46);

    for (let i = 0; i < count; i++) {
      const slotAngle = (i / count) * Math.PI * 2 + this.rng.range(-0.15, 0.15);
      const ringFrac = count > 24 ? this.rng.range(0.2, 0.82) : 0.56;
      const moveAngle = this.rng.range(0, Math.PI * 2);
      const speed = baseSpeed * this.rng.range(0.88, 1.15);

      const f: FighterBall = {
        id: i + 1,
        x: CX + Math.cos(slotAngle) * (INITIAL_ARENA_R * ringFrac),
        y: CY + Math.sin(slotAngle) * (INITIAL_ARENA_R * ringFrac),
        vx: Math.cos(moveAngle) * speed,
        vy: Math.sin(moveAngle) * speed,
        radius: baseRadius,
        hp: startHp,
        maxHp: startHp,
        color: this.palette.colors[i % this.palette.colors.length],
        flash: 0,
        kills: 0,
        alive: true,
        boostTimer: 0,
        trail: [],
      };
      this.fighters.push(f);
      this.aliveFighters.push(f);
    }
  }

  isFinished(): boolean {
    return this.winAnnounced && this.outroTimer >= 1.5;
  }

  private getArenaBounds(): { radius: number; isBox: boolean } {
    const isBox = String(this.config.arenaShape ?? 'circle') === 'roundedBox';
    return { radius: this.arenaRadius, isBox };
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.winAnnounced) {
      this.outroTimer += dt;
    }
    const effDt = this.fx.step(dt, () => this.rng.next());
    this.screenFlash = Math.max(0, this.screenFlash - dt * 3);

    const speedMult = clamp(this.config.speed, 0.3, 2.5);
    const gravity = this.config.gravity * 480;
    const restitution = clamp(this.config.bounce, 0.6, 1.15);
    const shrinkEnabled = this.config.shrinkArena !== false;
    const powerUpsEnabled = this.config.powerUps !== false;
    const denseMode = this.fighters.length > 24;

    const targetDur = this.config.autoDuration
      ? Math.min(24, (this.config.maxDuration ?? 45) * 0.58)
      : this.config.duration;
    const shrinkStart = Math.max(3, targetDur * 0.3);

    if (shrinkEnabled && this.elapsed > shrinkStart && !this.winAnnounced) {
      const shrinkProgress = clamp(
        (this.elapsed - shrinkStart) / Math.max(3, targetDur - shrinkStart),
        0,
        1
      );
      this.arenaRadius = INITIAL_ARENA_R - shrinkProgress * 245;
    }

    if (powerUpsEnabled && !this.winAnnounced) {
      this.powerUpTimer -= effDt;
      if (this.powerUpTimer <= 0 && this.powerUps.length < 2) {
        const angle = this.rng.range(0, Math.PI * 2);
        const r = this.rng.range(0, Math.max(40, this.arenaRadius - 90));
        this.powerUps.push({
          x: CX + Math.cos(angle) * r,
          y: CY + Math.sin(angle) * r,
          kind: this.rng.chance(0.55) ? 'heal' : 'fury',
          radius: 20,
          pulse: 0,
        });
        this.powerUpTimer = this.rng.range(2.6, 4.2);
      }
    }

    for (const p of this.powerUps) {
      p.pulse += effDt * 5;
    }

    const { radius: boundR, isBox } = this.getArenaBounds();
    const minFighterSpeed = 295 * speedMult;
    const maxFighterSpeed = 940 * speedMult;
    const maxSafeR = Math.sqrt((INITIAL_ARENA_R * INITIAL_ARENA_R * 0.42) / this.fighters.length);
    const baseR = clamp(Math.min(50 - this.fighters.length * 0.3, maxSafeR), 10, 46);

    for (const f of this.aliveFighters) {
      f.flash = Math.max(0, f.flash - dt * 5);
      f.boostTimer = Math.max(0, f.boostTimer - effDt);

      const hpRatio = clamp(f.hp / f.maxHp, 0.25, 1.45);
      f.radius = baseR * (0.72 + 0.32 * hpRatio);
      f.vy += gravity * effDt;

      const curSp = Math.hypot(f.vx, f.vy);
      if (curSp < minFighterSpeed && curSp > 1e-4) {
        const s = minFighterSpeed / curSp;
        f.vx *= s;
        f.vy *= s;
      } else if (curSp > maxFighterSpeed) {
        const s = maxFighterSpeed / curSp;
        f.vx *= s;
        f.vy *= s;
      }

      f.x += f.vx * effDt;
      f.y += f.vy * effDt;

      const pan = clamp((f.x - CX) / 450, -0.85, 0.85);

      if (isBox) {
        if (f.x - f.radius < CX - boundR) {
          f.x = CX - boundR + f.radius;
          if (f.vx < 0) f.vx = -f.vx * restitution;
        } else if (f.x + f.radius > CX + boundR) {
          f.x = CX + boundR - f.radius;
          if (f.vx > 0) f.vx = -f.vx * restitution;
        }
        if (f.y - f.radius < CY - boundR) {
          f.y = CY - boundR + f.radius;
          if (f.vy < 0) f.vy = -f.vy * restitution;
        } else if (f.y + f.radius > CY + boundR) {
          f.y = CY + boundR - f.radius;
          if (f.vy > 0) f.vy = -f.vy * restitution;
        }
      } else {
        const dx = f.x - CX;
        const dy = f.y - CY;
        const dist = Math.hypot(dx, dy);
        if (dist + f.radius > boundR) {
          const nx = dist > 1e-5 ? -dx / dist : 0;
          const ny = dist > 1e-5 ? -dy / dist : -1;
          f.x = CX - nx * Math.max(0, boundR - f.radius);
          f.y = CY - ny * Math.max(0, boundR - f.radius);
          const vDotN = f.vx * nx + f.vy * ny;
          if (vDotN < 0) {
            f.vx -= (1 + restitution) * vDotN * nx;
            f.vy -= (1 + restitution) * vDotN * ny;
          }
        }
      }

      for (let pi = this.powerUps.length - 1; pi >= 0; pi--) {
        const pu = this.powerUps[pi];
        if (Math.hypot(f.x - pu.x, f.y - pu.y) <= f.radius + pu.radius) {
          if (pu.kind === 'heal') {
            f.hp = Math.min(f.maxHp * 1.35, f.hp + Math.round(f.maxHp * 0.25));
            this.labels.push({
              x: pu.x,
              y: pu.y,
              vy: -90,
              text: '+HP!',
              color: '#4ade80',
              size: 32,
              life: 0.75,
              maxLife: 0.75,
            });
          } else {
            f.boostTimer = 4.0;
            this.labels.push({
              x: pu.x,
              y: pu.y,
              vy: -90,
              text: '2X FURY!',
              color: '#facc15',
              size: 34,
              life: 0.85,
              maxLife: 0.85,
            });
          }
          spawnParticles(
            this.particles,
            pu.x,
            pu.y,
            pu.kind === 'heal' ? '#4ade80' : '#facc15',
            10,
            () => this.rng.next(),
            120,
            340,
            3,
            7,
            0.45
          );
          this.noteStep++;
          audioTrigger({ type: 'combo', intensity: 0.65, noteIndex: this.noteStep + 3, pan });
          this.powerUps.splice(pi, 1);
        }
      }

      if (!denseMode) {
        const last = f.trail[f.trail.length - 1];
        if (!last || Math.hypot(f.x - last.x, f.y - last.y) > 7) {
          f.trail.push({ x: f.x, y: f.y });
          if (f.trail.length > 10) f.trail.shift();
        }
      }
    }

    // O(N) spatial hash collisions
    this.grid.forEachPair(this.aliveFighters, (a, b) => {
      if (!a.alive || !b.alive) return;
      const impact = resolveCircleCircle(a, b, Math.max(0.85, restitution));
      if (impact > 40) {
        const hitX = (a.x + b.x) * 0.5;
        const hitY = (a.y + b.y) * 0.5;
        const pan = clamp((hitX - CX) / 440, -0.85, 0.85);

        const baseDmg = clamp(Math.round(impact / 36), 7, 26);
        const dmgToB = Math.round(baseDmg * (a.boostTimer > 0 ? 1.85 : 1) * this.rng.range(0.85, 1.15));
        const dmgToA = Math.round(baseDmg * (b.boostTimer > 0 ? 1.85 : 1) * this.rng.range(0.85, 1.15));

        a.hp -= dmgToA;
        b.hp -= dmgToB;
        a.flash = 1;
        b.flash = 1;
        this.noteStep++;

        if (!denseMode || (this.noteStep & 3) === 0) {
          spawnParticles(
            this.particles,
            hitX,
            hitY,
            '#ffffff',
            denseMode ? 2 : 5,
            () => this.rng.next(),
            140,
            380,
            2.5,
            5.5,
            0.32
          );
          audioTrigger({
            type: 'clash',
            intensity: clamp(impact / 750, 0.3, 0.95),
            noteIndex: this.noteStep,
            pan,
          });
        }

        if (b.hp <= 0 && b.alive) {
          this.eliminateFighter(b, a, audioTrigger, denseMode);
        }
        if (a.hp <= 0 && a.alive) {
          this.eliminateFighter(a, b, audioTrigger, denseMode);
        }
      }
    });

    // Rebuild compact alive list when needed
    let aliveCount = 0;
    for (let i = 0; i < this.aliveFighters.length; i++) {
      if (this.aliveFighters[i].alive) aliveCount++;
    }
    if (aliveCount < this.aliveFighters.length) {
      this.aliveFighters = this.aliveFighters.filter((f) => f.alive);
    }

    if (this.aliveFighters.length <= 1 && !this.winAnnounced) {
      this.winAnnounced = true;
      const champ = this.aliveFighters[0];
      this.screenFlash = 0.85;
      this.fx.addShake(15);
      this.fx.triggerSlowMo(0.65, 0.4);
      if (champ) {
        spawnParticles(
          this.particles,
          champ.x,
          champ.y,
          champ.color,
          36,
          () => this.rng.next(),
          180,
          620,
          4,
          10,
          1.0
        );
        this.labels.push({
          x: CX,
          y: CY - 140,
          vy: -35,
          text: `CHAMPION #${champ.id}!`,
          color: champ.color,
          size: 62,
          life: 2.2,
          maxLife: 2.2,
        });
      }
      audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
    }

    stepParticles(this.particles, effDt, gravity * 0.4);
    stepFloatingLabels(this.labels, dt);
  }

  private eliminateFighter(
    victim: FighterBall,
    attacker: FighterBall,
    audioTrigger: AudioTriggerFn,
    denseMode: boolean
  ): void {
    victim.alive = false;
    victim.hp = 0;
    attacker.kills++;
    attacker.hp = Math.min(attacker.maxHp * 1.4, attacker.hp + Math.round(attacker.maxHp * 0.16));
    this.screenFlash = 0.4;
    if (!denseMode) this.fx.addShake(8);

    spawnParticles(
      this.particles,
      victim.x,
      victim.y,
      victim.color,
      denseMode ? 8 : 22,
      () => this.rng.next(),
      160,
      540,
      3.5,
      8.5,
      0.7
    );

    if (!denseMode || this.aliveFighters.length <= 16) {
      this.labels.push({
        x: victim.x,
        y: victim.y,
        vy: -95,
        text: `KO! #${victim.id}`,
        color: victim.color,
        size: 38,
        life: 0.9,
        maxLife: 0.9,
      });
    }

    audioTrigger({
      type: 'eliminate',
      intensity: 0.95,
      noteIndex: this.noteStep,
      pan: clamp((victim.x - CX) / 440, -0.85, 0.85),
    });
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawStudioBackground(ctx, 1080, 1920, this.palette, this.screenFlash);

    ctx.save();
    this.fx.applyShake(ctx);

    const { radius: boundR, isBox } = this.getArenaBounds();
    const shrinking = boundR < INITIAL_ARENA_R - 4;

    ctx.save();
    if (shrinking) {
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 22;
      ctx.strokeStyle = '#ff3b6b';
      if (isBox) {
        drawRoundRectPath(ctx, CX - boundR, CY - boundR, boundR * 2, boundR * 2, 46);
      } else {
        ctx.beginPath();
        ctx.arc(CX, CY, boundR, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.lineWidth = 10;
    ctx.strokeStyle = shrinking ? '#ff3b6b' : this.palette.border;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    if (isBox) {
      drawRoundRectPath(ctx, CX - boundR, CY - boundR, boundR * 2, boundR * 2, 46);
    } else {
      ctx.beginPath();
      ctx.arc(CX, CY, boundR, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    for (const pu of this.powerUps) {
      const scale = 1 + Math.sin(pu.pulse) * 0.14;
      const color = pu.kind === 'heal' ? '#4ade80' : '#facc15';
      drawGlowCircle(ctx, pu.x, pu.y, pu.radius * scale, color, 1.65, 0.85);
      ctx.save();
      ctx.fillStyle = '#090b14';
      ctx.font = '900 22px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pu.kind === 'heal' ? '+' : '⚡', pu.x, pu.y + 1);
      ctx.restore();
    }

    const denseMode = this.fighters.length > 24;
    for (const f of this.aliveFighters) {
      if (!denseMode && f.trail.length > 1) {
        ctx.save();
        ctx.strokeStyle = f.color;
        ctx.lineCap = 'round';
        for (let i = 1; i < f.trail.length; i++) {
          const t = i / f.trail.length;
          ctx.globalAlpha = t * 0.35;
          ctx.lineWidth = f.radius * 1.25 * t;
          ctx.beginPath();
          ctx.moveTo(f.trail[i - 1].x, f.trail[i - 1].y);
          ctx.lineTo(f.trail[i].x, f.trail[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (f.boostTimer > 0) {
        ctx.save();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 4;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius + 7, this.elapsed * 5, this.elapsed * 5 + Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      drawGlowCircle(ctx, f.x, f.y, f.radius, f.flash > 0.35 ? '#ffffff' : f.color, 1.4, f.flash > 0.1 ? 0.95 : 0.65);

      if (!denseMode || f.radius >= 20) {
        ctx.save();
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#070912';
        ctx.font = `900 ${Math.round(f.radius * 0.6)}px "Inter", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.max(0, Math.ceil(f.hp))), f.x, f.y + 1);
        ctx.restore();
      }
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    const alive = this.aliveFighters;
    const subtitle =
      alive.length === 1
        ? `WINNER: ORB #${alive[0].id} (${alive[0].kills} KO)`
        : `${alive.length} / ${this.fighters.length} REMAINING`;
    drawTitleBanner(ctx, 1080, this.config.titleText, this.palette, subtitle);

    if (this.fighters.length <= 12) {
      ctx.save();
      const cols = Math.min(4, this.fighters.length);
      const cardW = 200;
      const cardH = 44;
      const gap = 14;
      const rows = Math.ceil(this.fighters.length / cols);
      const startY = 1465;

      for (let idx = 0; idx < this.fighters.length; idx++) {
        const f = this.fighters[idx];
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        const itemsInRow = row === rows - 1 ? this.fighters.length - row * cols : cols;
        const totalRowW = itemsInRow * cardW + (itemsInRow - 1) * gap;
        const x = (1080 - totalRowW) / 2 + col * (cardW + gap);
        const y = startY + row * (cardH + 10);

        ctx.globalAlpha = f.alive ? 1 : 0.35;
        drawRoundRectPath(ctx, x, y, cardW, cardH, 12);
        ctx.fillStyle = 'rgba(6, 8, 20, 0.72)';
        ctx.fill();
        ctx.strokeStyle = f.alive ? f.color : 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 2;
        ctx.stroke();

        const hpFrac = clamp(f.hp / f.maxHp, 0, 1);
        drawRoundRectPath(ctx, x + 4, y + cardH - 10, (cardW - 8) * hpFrac, 6, 3);
        ctx.fillStyle = f.color;
        ctx.fill();

        ctx.fillStyle = this.palette.text;
        ctx.font = '800 20px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`#${f.id}`, x + 12, y + 18);
        ctx.textAlign = 'right';
        ctx.fillText(f.alive ? `${Math.ceil(f.hp)}` : 'KO', x + cardW - 12, y + 18);
      }
      ctx.restore();
    }

    ctx.restore();
  }
}
