import { clamp } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlossyFlagOrb,
  drawMatteStudioBackdrop,
  drawRoundRectPath,
  FLAG_TEAMS,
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
const CY = 1000;
const ARENA_R = 425;
const ANCHOR_COUNT = 128;

interface FlagContender {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  teamIdx: number;
  color: string;
  name: string;
  alive: boolean;
  anchorCount: number;
  flash: number;
}

const TEAM_COLORS = [
  '#ef4444', // Spain/red
  '#3b82f6', // France/blue
  '#22c55e', // Brazil/green
  '#eab308', // Germany/gold
  '#f97316', // India/orange
  '#a855f7', // purple
  '#06b6d4', // Argentina/cyan
  '#ec4899', // pink
  '#10b981', // Nigeria
  '#f43f5e', // Japan
  '#84cc16', // lime
  '#60a5fa', // Korea
];

export class LineArenaSim implements Simulation {
  public readonly id = 'lineArena';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private fx = new CameraFX();

  private contenders: FlagContender[] = [];
  private anchorOwner = new Int16Array(ANCHOR_COUNT);
  private anchorX = new Float32Array(ANCHOR_COUNT);
  private anchorY = new Float32Array(ANCHOR_COUNT);

  private aliveCount = 4;
  private elapsed = 0;
  private noteStep = 0;
  private winnerIdx = -1;
  private outroTimer = 0;
  private stealGraceTimer = 0;

  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.fx.reset();
    this.particles = [];
    this.labels = [];
    this.elapsed = 0;
    this.noteStep = 0;
    this.winnerIdx = -1;
    this.outroTimer = 0;
    this.stealGraceTimer = 0;

    const count = clamp(Math.round(Number(config.ballCount ?? 4)), 2, 12);
    this.aliveCount = count;
    const radius = count > 8 ? 34 : count > 5 ? 38 : 44;
    const speedMult = clamp(Number(config.speed ?? 1), 0.4, 2.5);

    this.contenders = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 - Math.PI * 0.75;
      const dist = 215;
      const moveA = a + this.rng.range(1.1, 2.1);
      const sp = (310 + this.rng.range(20, 110)) * speedMult;
      const teamIdx = (i + Math.floor(this.rng.next() * 2)) % FLAG_TEAMS.length;
      const spec = FLAG_TEAMS[teamIdx];
      this.contenders.push({
        x: CX + Math.cos(a) * dist,
        y: CY + Math.sin(a) * dist,
        vx: Math.cos(moveA) * sp,
        vy: Math.sin(moveA) * sp,
        radius,
        teamIdx,
        color: TEAM_COLORS[i % TEAM_COLORS.length],
        name: spec.name,
        alive: true,
        anchorCount: 0,
        flash: 0,
      });
    }

    // Divide circumference anchors symmetrically into equal contender wedges
    for (let a = 0; a < ANCHOR_COUNT; a++) {
      const ang = (a / ANCHOR_COUNT) * Math.PI * 2 - Math.PI * 0.75;
      this.anchorX[a] = CX + Math.cos(ang) * (ARENA_R - 4);
      this.anchorY[a] = CY + Math.sin(ang) * (ARENA_R - 4);
      const owner = Math.min(count - 1, Math.floor((a / ANCHOR_COUNT) * count));
      this.anchorOwner[a] = owner;
    }
    this.recountAnchors();
  }

  private recountAnchors(): void {
    for (const c of this.contenders) c.anchorCount = 0;
    for (let a = 0; a < ANCHOR_COUNT; a++) {
      const o = this.anchorOwner[a];
      if (o >= 0 && o < this.contenders.length) {
        this.contenders[o].anchorCount++;
      }
    }
  }

  isFinished(): boolean {
    return this.winnerIdx >= 0 && this.outroTimer >= 1.8;
  }

  private checkEliminations(audioTrigger: AudioTriggerFn): void {
    let alive = 0;
    let survivor = -1;
    for (let i = 0; i < this.contenders.length; i++) {
      const c = this.contenders[i];
      if (c.alive && c.anchorCount <= 0) {
        c.alive = false;
        this.fx.addShake(9);
        spawnParticles(
          this.particles,
          c.x,
          c.y,
          c.color,
          26,
          () => this.rng.next(),
          140,
          440,
          4,
          9,
          0.75
        );
        audioTrigger({
          type: 'eliminate',
          intensity: 0.92,
          noteIndex: ++this.noteStep,
          pan: clamp((c.x - CX) / ARENA_R, -0.8, 0.8),
        });
      }
      if (c.alive) {
        alive++;
        survivor = i;
      }
    }
    this.aliveCount = alive;

    if (alive === 1 && this.winnerIdx < 0 && survivor >= 0) {
      this.winnerIdx = survivor;
      const win = this.contenders[survivor];
      // Claim all 100% remaining rim lines cleanly for winner!
      for (let a = 0; a < ANCHOR_COUNT; a++) this.anchorOwner[a] = survivor;
      this.recountAnchors();
      this.fx.triggerSlowMo(0.65, 0.42);
      this.fx.addShake(14);
      audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 5, pan: 0 });
      spawnParticles(this.particles, win.x, win.y, '#fde047', 40, () => this.rng.next(), 180, 560, 4, 10, 1.1);
      this.labels.push({
        x: CX,
        y: CY,
        vy: -45,
        text: `${win.name.toUpperCase()} SURVIVES!`,
        color: '#fde047',
        size: 56,
        life: 1.6,
        maxLife: 1.6,
      });
    }
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.winnerIdx >= 0) {
      this.outroTimer += dt;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(Number(this.config.speed ?? 1), 0.4, 2.5);
    const baseGravity = clamp(Number(this.config.gravity ?? 0.5), 0, 2) * 140;

    for (const c of this.contenders) {
      if (!c.alive) continue;
      if (c.flash > 0) c.flash = Math.max(0, c.flash - dt * 5);

      c.vy += baseGravity * effDt;
      c.vx += this.rng.range(-40, 40) * effDt;
      c.vy += this.rng.range(-40, 40) * effDt;

      const sp = Math.hypot(c.vx, c.vy);
      const targetSp = 360 * speedMult;
      if (sp > 1e-3) {
        const adj = sp + (targetSp - sp) * Math.min(1, dt * 1.5);
        c.vx = (c.vx / sp) * adj;
        c.vy = (c.vy / sp) * adj;
      }

      c.x += c.vx * effDt;
      c.y += c.vy * effDt;

      // Rim bounce claims adjacent perimeter anchors (aggressive territory warfare!)
      const dx = c.x - CX;
      const dy = c.y - CY;
      const dist = Math.hypot(dx, dy);
      if (dist + c.radius > ARENA_R && dist > 1e-4) {
        const nx = dx / dist;
        const ny = dy / dist;
        c.x = CX + nx * (ARENA_R - c.radius);
        c.y = CY + ny * (ARENA_R - c.radius);
        const dot = c.vx * nx + c.vy * ny;
        if (dot > 0) {
          c.vx -= 2 * dot * nx;
          c.vy -= 2 * dot * ny;
          c.vx += -ny * this.rng.range(-65, 65);
          c.vy += nx * this.rng.range(-65, 65);
        }

        // Claim nearby anchors along the rim where the orb struck!
        if (this.winnerIdx < 0) {
          const hitAng = Math.atan2(ny, nx);
          const normHit = ((hitAng + Math.PI * 0.75) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          const centerAnchor = Math.floor((normHit / (Math.PI * 2)) * ANCHOR_COUNT);
          const ci = this.contenders.indexOf(c);
          let stole = 0;
          const reach = this.elapsed > 14 ? 7 : 4;
          for (let off = -reach; off <= reach; off++) {
            const idx = (centerAnchor + off + ANCHOR_COUNT) % ANCHOR_COUNT;
            if (this.anchorOwner[idx] !== ci) {
              this.anchorOwner[idx] = ci;
              stole++;
            }
          }
          if (stole > 0) {
            c.flash = 0.75;
            this.recountAnchors();
            audioTrigger({
              type: 'bounce',
              intensity: 0.45,
              noteIndex: ++this.noteStep,
              pan: clamp(dx / ARENA_R, -0.8, 0.8),
            });
            this.checkEliminations(audioTrigger);
          }
        }
      }
    }

    // Orb-to-orb collisions: dominant or faster orb steals rival territory lines!
    for (let i = 0; i < this.contenders.length; i++) {
      const a = this.contenders[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.contenders.length; j++) {
        const b = this.contenders[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minD = a.radius + b.radius;
        const dSq = dx * dx + dy * dy;
        if (dSq > 0.001 && dSq < minD * minD) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (minD - d) * 0.5;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vDotN = rvx * nx + rvy * ny;
          if (vDotN < 0) {
            a.vx += vDotN * nx;
            a.vy += vDotN * ny;
            b.vx -= vDotN * nx;
            b.vy -= vDotN * ny;
          }

          if (this.winnerIdx < 0) {
            const spA = Math.hypot(a.vx, a.vy);
            const spB = Math.hypot(b.vx, b.vy);
            const taker = spA >= spB ? i : j;
            const loser = taker === i ? j : i;
            let stolen = 0;
            const maxSteal = this.elapsed > 18 ? 10 : 5;
            for (let k = 0; k < ANCHOR_COUNT && stolen < maxSteal; k++) {
              const idx = (k * 7 + this.noteStep) % ANCHOR_COUNT;
              if (this.anchorOwner[idx] === loser) {
                this.anchorOwner[idx] = taker;
                stolen++;
              }
            }
            if (stolen > 0) {
              this.contenders[taker].flash = 1;
              this.recountAnchors();
              audioTrigger({
                type: 'clash',
                intensity: 0.72,
                noteIndex: ++this.noteStep,
                pan: clamp((a.x - CX) / ARENA_R, -0.8, 0.8),
              });
              this.checkEliminations(audioTrigger);
            }
          }
        }
      }
    }

    // Sudden death sweep boost if match runs past 22s
    if (this.winnerIdx < 0 && this.aliveCount > 1 && this.elapsed > 15) {
      this.stealGraceTimer += dt;
      if (this.stealGraceTimer >= 0.32) {
        this.stealGraceTimer = 0;
        let leader = -1;
        let weakest = -1;
        let maxA = -1;
        let minA = 9999;
        for (let i = 0; i < this.contenders.length; i++) {
          const c = this.contenders[i];
          if (!c.alive) continue;
          if (c.anchorCount > maxA) {
            maxA = c.anchorCount;
            leader = i;
          }
          if (c.anchorCount < minA) {
            minA = c.anchorCount;
            weakest = i;
          }
        }
        if (leader >= 0 && weakest >= 0 && leader !== weakest) {
          let moved = 0;
          for (let a = 0; a < ANCHOR_COUNT && moved < 5; a++) {
            if (this.anchorOwner[a] === weakest) {
              this.anchorOwner[a] = leader;
              moved++;
            }
          }
          this.recountAnchors();
          this.checkEliminations(audioTrigger);
        }
      }
    }

    stepParticles(this.particles, effDt, 140);
    stepFloatingLabels(this.labels, dt);
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(ctx, 1080, 1920, '#300b35', '#741e19', 'rgba(88, 28, 135, 0.25)', 0);

    ctx.save();
    this.fx.applyShake(ctx);

    // 1. Arena Disc + Clipped Web-Fan Territory Rays (batched per contender!)
    ctx.save();
    ctx.beginPath();
    ctx.arc(CX, CY, ARENA_R, 0, Math.PI * 2);
    ctx.fillStyle = '#180c36';
    ctx.fill();
    ctx.clip();

    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.72;
    for (let i = 0; i < this.contenders.length; i++) {
      const c = this.contenders[i];
      if (!c.alive && this.winnerIdx !== i) continue;
      ctx.strokeStyle = c.color;
      ctx.beginPath();
      for (let a = 0; a < ANCHOR_COUNT; a++) {
        if (this.anchorOwner[a] !== i) continue;
        ctx.moveTo(this.anchorX[a], this.anchorY[a]);
        ctx.lineTo(c.x, c.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // Metallic parchment arena rim
    ctx.save();
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#c8bdab';
    ctx.beginPath();
    ctx.arc(CX, CY, ARENA_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 2. Contender Flag Orbs
    for (const c of this.contenders) {
      if (!c.alive) continue;
      drawGlossyFlagOrb(ctx, c.x, c.y, c.radius, c.teamIdx, c.flash > 0.2 ? '#ffffff' : c.color, true);
    }

    renderParticles(ctx, this.particles);
    renderFloatingLabels(ctx, this.labels);
    ctx.restore();

    // 3. Top Header: Bold Outlined Hook Title + Stacked Multi-Color % Dominance Bar
    const title = this.config.titleText?.trim() || 'WHICH FLAG SURVIVES?';
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 66px Impact, "Arial Black", "Inter", sans-serif';
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#09090b';
    ctx.strokeText(title.toUpperCase(), CX, 200, 960);
    ctx.fillStyle = '#fef08a';
    ctx.fillText(title.toUpperCase(), CX, 200, 960);

    // Find leader
    let leader = this.contenders[0];
    for (const c of this.contenders) {
      if (c.anchorCount > (leader?.anchorCount ?? -1)) leader = c;
    }

    ctx.font = '800 24px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = leader?.color ?? '#fde047';
    ctx.fillText(`${(leader?.name ?? 'TEAM').toUpperCase()} LEADS`, 94, 278);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`${this.aliveCount} LEFT`, 986, 278);

    // Stacked percentage pill bar
    const barX = 94;
    const barY = 300;
    const barW = 892;
    const barH = 38;
    drawRoundRectPath(ctx, barX, barY, barW, barH, 19);
    ctx.save();
    ctx.clip();
    let curX = barX;
    ctx.textAlign = 'center';
    ctx.font = '800 21px "Inter", system-ui, sans-serif';
    for (const c of this.contenders) {
      if (c.anchorCount <= 0) continue;
      const frac = c.anchorCount / ANCHOR_COUNT;
      const segW = frac * barW;
      ctx.fillStyle = c.color;
      ctx.fillRect(curX, barY, segW + 1, barH);
      if (segW > 52) {
        ctx.fillStyle = '#ffffff';
        ctx.fillText(`${Math.round(frac * 100)}%`, curX + segW * 0.5, barY + barH * 0.5 + 1);
      }
      curX += segW;
    }
    ctx.restore();

    // 4. Bottom Team Strip + Engagement CTA
    const spacing = Math.min(220, 900 / Math.max(1, this.contenders.length));
    const startX = CX - ((this.contenders.length - 1) * spacing) / 2;
    const rowY = 1525;
    ctx.textAlign = 'left';
    for (let i = 0; i < this.contenders.length; i++) {
      const c = this.contenders[i];
      const rx = startX + i * spacing - 50;
      ctx.globalAlpha = c.alive ? 1 : 0.35;
      drawGlossyFlagOrb(ctx, rx, rowY, 22, c.teamIdx, c.color, false);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 23px "Inter", system-ui, sans-serif';
      ctx.fillText(c.name, rx + 30, rowY - 8, spacing - 50);
      ctx.fillStyle = c.color;
      ctx.font = '800 20px "Inter", system-ui, sans-serif';
      const pct = Math.round((c.anchorCount / ANCHOR_COUNT) * 100);
      ctx.fillText(c.alive ? `${pct}%` : 'OUT', rx + 30, rowY + 18);
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '700 26px "Inter", system-ui, sans-serif';
    ctx.fillText('Comment your pick', CX, 1625);
    ctx.restore();

    ctx.restore();
  }
}
