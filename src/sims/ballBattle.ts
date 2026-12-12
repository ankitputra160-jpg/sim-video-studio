import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp, FlatSpatialHash, normalizeAngle } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawGlossyFlagOrb,
  drawMatteStudioBackdrop,
  drawRoundRectPath,
  drawTitleBanner,
  FLAG_TEAMS,
  renderParticles,
  spawnParticles,
  stepParticles,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

const CX = 540;
const CY = 1010;
const TRACK_MID_R = 310;
const TRACK_HALF_W = 104;
const ARENA_R = 450;
const MAX_ORBS = 204;

interface EliminationSlot {
  teamIdx: number;
  name: string;
  place: number;
}

function sampleTrackPoint(
  shape: string,
  angle: number,
  radialOffset: number
): { x: number; y: number; tx: number; ty: number; nx: number; ny: number } {
  const a = normalizeAngle(angle);
  const cos = Math.cos(a);
  const sin = Math.sin(a);

  let baseR = TRACK_MID_R;
  if (shape === 'circuit') {
    // Superellipse rounded square (n=4.2) for sleek stadium track look
    const c4 = Math.pow(Math.abs(cos), 4.2);
    const s4 = Math.pow(Math.abs(sin), 4.2);
    baseR = TRACK_MID_R * Math.pow(c4 + s4, -1 / 4.2) * 0.94;
  } else if (shape === 'diamond') {
    const c2 = Math.pow(Math.abs(cos), 1.45);
    const s2 = Math.pow(Math.abs(sin), 1.45);
    baseR = TRACK_MID_R * Math.pow(c2 + s2, -1 / 1.45) * 0.96;
  } else if (shape === 'clover') {
    baseR = TRACK_MID_R * (0.94 + 0.14 * Math.cos(a * 4));
  }

  const r = baseR + radialOffset;
  const x = CX + cos * r;
  const y = CY + sin * r;

  // Approximate unit tangent clockwise (increasing angle)
  const eps = 0.02;
  const a2 = a + eps;
  const cos2 = Math.cos(a2);
  const sin2 = Math.sin(a2);
  let r2 = TRACK_MID_R;
  if (shape === 'circuit') {
    r2 =
      TRACK_MID_R *
      Math.pow(Math.pow(Math.abs(cos2), 4.2) + Math.pow(Math.abs(sin2), 4.2), -1 / 4.2) *
      0.94;
  } else if (shape === 'diamond') {
    r2 =
      TRACK_MID_R *
      Math.pow(Math.pow(Math.abs(cos2), 1.45) + Math.pow(Math.abs(sin2), 1.45), -1 / 1.45) *
      0.96;
  } else if (shape === 'clover') {
    r2 = TRACK_MID_R * (0.94 + 0.14 * Math.cos(a2 * 4));
  }
  const dx = CX + cos2 * (r2 + radialOffset) - x;
  const dy = CY + sin2 * (r2 + radialOffset) - y;
  const dLen = Math.hypot(dx, dy) || 1;
  const tx = dx / dLen;
  const ty = dy / dLen;
  return { x, y, tx, ty, nx: cos, ny: sin };
}

export class BallBattleSim implements Simulation {
  public readonly id = 'ballBattle';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private palette!: ColorPalette;
  private fx = new CameraFX();
  private grid = new FlatSpatialHash(1080, 1920, 86, MAX_ORBS);

  private trackShape = 'circuit';
  private isTrackRaceMode = true;
  private totalCount = 8;
  private aliveCount = 8;

  // Track-race arrays & brawl arrays unified in TypedArrays
  private orbX = new Float32Array(MAX_ORBS);
  private orbY = new Float32Array(MAX_ORBS);
  private orbVx = new Float32Array(MAX_ORBS);
  private orbVy = new Float32Array(MAX_ORBS);
  private orbRadius = new Float32Array(MAX_ORBS);
  private orbHp = new Float32Array(MAX_ORBS);
  private orbMaxHp = new Float32Array(MAX_ORBS);
  private orbAngle = new Float32Array(MAX_ORBS);
  private orbProgress = new Float32Array(MAX_ORBS);
  private orbLane = new Float32Array(MAX_ORBS);
  private orbLaneVel = new Float32Array(MAX_ORBS);
  private orbAngularSpd = new Float32Array(MAX_ORBS);
  private orbFlash = new Float32Array(MAX_ORBS);
  private orbHitCd = new Float32Array(MAX_ORBS);
  private orbAlive = new Uint8Array(MAX_ORBS);
  private orbTeam = new Uint8Array(MAX_ORBS);
  private orbRank = new Int32Array(MAX_ORBS);

  private rankedIndices: number[] = [];
  private eliminatedOrder: EliminationSlot[] = [];
  private particles: Particle[] = [];

  private elapsed = 0;
  private koTimer = 0;
  private koInterval = 2.6;
  private noteStep = 0;
  private winnerIdx = -1;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.eliminatedOrder = [];
    this.elapsed = 0;
    this.koTimer = 0;
    this.noteStep = 0;
    this.winnerIdx = -1;
    this.outroTimer = 0;

    this.trackShape = String(config.trackShape ?? 'circuit');
    this.totalCount = clamp(Math.round(Number(config.ballCount ?? 8)), 2, 200);
    this.isTrackRaceMode = this.totalCount <= 16 && this.trackShape !== 'arena';
    this.aliveCount = this.totalCount;

    // Paced knockout interval so full race always finishes crisply inside ~22-36s
    this.koInterval = this.isTrackRaceMode
      ? clamp(28 / Math.max(2, this.totalCount), 1.45, 3.6)
      : clamp(24 / Math.max(2, this.totalCount), 0.14, 1.8);

    const startTop = -Math.PI * 0.5;
    const brawlRadius =
      this.totalCount > 80
        ? 17
        : this.totalCount > 28
        ? 24
        : clamp(Number(config.ballSize ?? 32), 18, 44);
    const trackRadius = this.totalCount > 10 ? 24 : 29;
    const rawHp = clamp(Math.round(Number(config.orbHp ?? 6)), 2, 24);
    const baseHp = this.totalCount > 24 ? Math.max(rawHp, Math.round(7 + this.totalCount * 0.06)) : rawHp;
    const speedMult = clamp(this.config.speed, 0.4, 2.6);

    this.rankedIndices = [];
    for (let i = 0; i < this.totalCount; i++) {
      this.orbAlive[i] = 1;
      this.orbTeam[i] = i % FLAG_TEAMS.length;
      this.orbFlash[i] = 0;
      this.orbHitCd[i] = 0;
      this.orbRank[i] = i + 1;
      this.rankedIndices.push(i);

      if (this.isTrackRaceMode) {
        const laneOff = ((i % 2 === 0 ? -1 : 1) * (18 + (i % 4) * 14));
        const initA = startTop + 0.08 + i * 0.06;
        this.orbAngle[i] = initA;
        this.orbProgress[i] = 0.08 + i * 0.06;
        this.orbLane[i] = laneOff;
        this.orbLaneVel[i] = this.rng.range(-40, 40);
        this.orbAngularSpd[i] = (1.35 + this.rng.range(-0.18, 0.22)) * speedMult;
        this.orbRadius[i] = trackRadius;
        const pt = sampleTrackPoint(this.trackShape, initA, laneOff);
        this.orbX[i] = pt.x;
        this.orbY[i] = pt.y;
        this.orbVx[i] = 0;
        this.orbVy[i] = 0;
      } else {
        const ringLayer = i / this.totalCount;
        const angle = i * 2.39996 + this.rng.range(-0.1, 0.1);
        const dist = (ARENA_R - brawlRadius - 30) * Math.sqrt(0.12 + ringLayer * 0.84);
        const launch = (260 + this.rng.range(40, 220)) * speedMult;
        const vAng = this.rng.range(0, Math.PI * 2);
        this.orbX[i] = CX + Math.cos(angle) * dist;
        this.orbY[i] = CY + Math.sin(angle) * dist;
        this.orbVx[i] = Math.cos(vAng) * launch;
        this.orbVy[i] = Math.sin(vAng) * launch;
        this.orbRadius[i] = brawlRadius;
        this.orbHp[i] = baseHp;
        this.orbMaxHp[i] = baseHp;
        this.orbProgress[i] = baseHp;
      }
    }
  }

  isFinished(): boolean {
    return this.winnerIdx >= 0 && this.outroTimer >= 1.8;
  }

  private eliminateOrb(idx: number, audioTrigger: AudioTriggerFn): void {
    if (this.orbAlive[idx] !== 1 || this.aliveCount <= 1) return;
    this.orbAlive[idx] = 0;
    const place = this.aliveCount;
    this.aliveCount--;
    this.eliminatedOrder.push({
      teamIdx: this.orbTeam[idx],
      name: FLAG_TEAMS[this.orbTeam[idx] % FLAG_TEAMS.length].name,
      place,
    });

    const x = this.orbX[idx];
    const y = this.orbY[idx];
    const team = FLAG_TEAMS[this.orbTeam[idx] % FLAG_TEAMS.length];
    const color = this.isTrackRaceMode ? team.accent : this.palette.colors[idx % this.palette.colors.length];

    this.fx.addShake(this.aliveCount <= 2 ? 12 : 7);
    spawnParticles(
      this.particles,
      x,
      y,
      color,
      this.totalCount > 50 ? 8 : 22,
      () => this.rng.next(),
      140,
      460,
      3.5,
      8.5,
      0.65
    );

    audioTrigger({
      type: 'eliminate',
      intensity: 0.92,
      noteIndex: ++this.noteStep,
      pan: clamp((x - CX) / 450, -0.85, 0.85),
    });

    if (this.aliveCount === 1) {
      for (let k = 0; k < this.totalCount; k++) {
        if (this.orbAlive[k] === 1) {
          this.winnerIdx = k;
          break;
        }
      }
      this.fx.triggerSlowMo(0.7, 0.38);
      this.fx.addShake(15);
      audioTrigger({ type: 'win', intensity: 1, noteIndex: this.noteStep + 4, pan: 0 });
      if (this.winnerIdx >= 0) {
        spawnParticles(
          this.particles,
          this.orbX[this.winnerIdx],
          this.orbY[this.winnerIdx],
          '#fde047',
          40,
          () => this.rng.next(),
          180,
          560,
          4,
          10,
          1.1
        );
      }
    }
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.winnerIdx >= 0) {
      this.outroTimer += dt;
    }
    this.elapsed += dt;
    const effDt = this.fx.step(dt, () => this.rng.next());
    const speedMult = clamp(this.config.speed, 0.35, 2.6);

    if (this.isTrackRaceMode) {
      this.stepTrackRace(effDt, dt, speedMult, audioTrigger);
    } else {
      this.stepBrawlArena(effDt, dt, speedMult, audioTrigger);
    }

    stepParticles(this.particles, effDt, 160);
  }

  private stepTrackRace(
    effDt: number,
    realDt: number,
    speedMult: number,
    audioTrigger: AudioTriggerFn
  ): void {
    const maxLane = TRACK_HALF_W - 28;
    const duelBoost = this.aliveCount <= 2 ? 1.24 : 1.0;

    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] !== 1) continue;
      if (this.orbFlash[i] > 0) this.orbFlash[i] = Math.max(0, this.orbFlash[i] - realDt * 4);

      // Organic slipstream / bump variations so lead changes smoothly!
      const wave = Math.sin(this.elapsed * 2.4 + i * 1.9 + this.orbProgress[i] * 1.3) * 0.26;
      const jitter = this.rng.range(-0.22, 0.25);
      this.orbAngularSpd[i] = clamp(
        this.orbAngularSpd[i] + (wave + jitter) * effDt * 2.8,
        1.05 * speedMult,
        2.35 * speedMult
      );

      const dTheta = this.orbAngularSpd[i] * duelBoost * effDt;
      this.orbProgress[i] += dTheta;
      this.orbAngle[i] = normalizeAngle(this.orbAngle[i] + dTheta);

      this.orbLaneVel[i] += this.rng.range(-260, 260) * effDt;
      this.orbLane[i] += this.orbLaneVel[i] * effDt;
      if (this.orbLane[i] > maxLane) {
        this.orbLane[i] = maxLane;
        this.orbLaneVel[i] = -Math.abs(this.orbLaneVel[i]) * 0.82;
      } else if (this.orbLane[i] < -maxLane) {
        this.orbLane[i] = -maxLane;
        this.orbLaneVel[i] = Math.abs(this.orbLaneVel[i]) * 0.82;
      }

      const pt = sampleTrackPoint(this.trackShape, this.orbAngle[i], this.orbLane[i]);
      this.orbX[i] = pt.x;
      this.orbY[i] = pt.y;
    }

    // Track orb-to-orb soft collisions & overtaking bumps
    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] !== 1) continue;
      for (let j = i + 1; j < this.totalCount; j++) {
        if (this.orbAlive[j] !== 1) continue;
        const dx = this.orbX[j] - this.orbX[i];
        const dy = this.orbY[j] - this.orbY[i];
        const minDist = this.orbRadius[i] + this.orbRadius[j];
        const dSq = dx * dx + dy * dy;
        if (dSq > 0.001 && dSq < minDist * minDist) {
          const d = Math.sqrt(dSq);
          const overlap = (minDist - d) * 0.5;
          const ptI = sampleTrackPoint(this.trackShape, this.orbAngle[i], this.orbLane[i]);
          const radialPush = (dx * ptI.nx + dy * ptI.ny) / d;
          this.orbLane[i] -= radialPush * overlap;
          this.orbLane[j] += radialPush * overlap;
          // Overtake boost to the one bumped ahead!
          if (this.orbProgress[i] > this.orbProgress[j]) {
            this.orbAngularSpd[i] *= 1.015;
            this.orbAngularSpd[j] *= 0.985;
          } else {
            this.orbAngularSpd[j] *= 1.015;
            this.orbAngularSpd[i] *= 0.985;
          }
          if (this.rng.next() < 0.08) {
            audioTrigger({
              type: 'clash',
              intensity: 0.4,
              noteIndex: ++this.noteStep,
              pan: clamp((this.orbX[i] - CX) / 420, -0.8, 0.8),
            });
          }
        }
      }
    }

    // Sort live standings
    this.rankedIndices.sort((a, b) => {
      if (this.orbAlive[a] !== this.orbAlive[b]) return this.orbAlive[b] - this.orbAlive[a];
      return this.orbProgress[b] - this.orbProgress[a];
    });
    for (let r = 0; r < this.rankedIndices.length; r++) {
      this.orbRank[this.rankedIndices[r]] = r + 1;
    }

    // Timed Bar-Line Knockout of last alive orb!
    if (this.winnerIdx < 0 && this.aliveCount > 1) {
      const currentInterval = this.aliveCount <= 3 ? this.koInterval * 0.72 : this.koInterval;
      this.koTimer += realDt;
      if (this.koTimer >= currentInterval) {
        this.koTimer = 0;
        const lastAlive = this.rankedIndices[this.aliveCount - 1];
        if (lastAlive !== undefined && this.orbAlive[lastAlive] === 1) {
          this.eliminateOrb(lastAlive, audioTrigger);
        }
      }
    }
  }

  private stepBrawlArena(
    effDt: number,
    realDt: number,
    speedMult: number,
    audioTrigger: AudioTriggerFn
  ): void {
    const gravity = this.config.gravity * 360;
    const bounce = clamp(this.config.bounce, 0.8, 1.15);
    const shrink = clamp((this.elapsed / 32) * 75, 0, 95);
    const curArenaR = ARENA_R - shrink;

    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] !== 1) continue;
      if (this.orbFlash[i] > 0) this.orbFlash[i] = Math.max(0, this.orbFlash[i] - realDt * 5);
      if (this.orbHitCd[i] > 0) this.orbHitCd[i] = Math.max(0, this.orbHitCd[i] - realDt);

      this.orbVy[i] += gravity * effDt;
      this.orbVx[i] += this.rng.range(-12, 12) * speedMult;
      this.orbVy[i] += this.rng.range(-12, 12) * speedMult;

      const sp = Math.hypot(this.orbVx[i], this.orbVy[i]);
      const minSp = 220 * speedMult;
      const maxSp = 740 * speedMult;
      if (sp < minSp && sp > 1e-4) {
        this.orbVx[i] = (this.orbVx[i] / sp) * minSp;
        this.orbVy[i] = (this.orbVy[i] / sp) * minSp;
      } else if (sp > maxSp) {
        this.orbVx[i] = (this.orbVx[i] / sp) * maxSp;
        this.orbVy[i] = (this.orbVy[i] / sp) * maxSp;
      }

      this.orbX[i] += this.orbVx[i] * effDt;
      this.orbY[i] += this.orbVy[i] * effDt;

      const dx = this.orbX[i] - CX;
      const dy = this.orbY[i] - CY;
      const d = Math.hypot(dx, dy);
      const r = this.orbRadius[i];
      if (d + r > curArenaR && d > 1e-4) {
        const nx = dx / d;
        const ny = dy / d;
        this.orbX[i] = CX + nx * (curArenaR - r);
        this.orbY[i] = CY + ny * (curArenaR - r);
        const dot = this.orbVx[i] * nx + this.orbVy[i] * ny;
        if (dot > 0) {
          this.orbVx[i] -= (1 + bounce) * dot * nx;
          this.orbVy[i] -= (1 + bounce) * dot * ny;
        }
      }
    }

    this.grid.clear();
    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] === 1) {
        this.grid.insert(i, this.orbX[i], this.orbY[i]);
      }
    }

    this.grid.forEachPair((i, j) => {
      if (this.orbAlive[i] !== 1 || this.orbAlive[j] !== 1) return;
      const dx = this.orbX[j] - this.orbX[i];
      const dy = this.orbY[j] - this.orbY[i];
      const minD = this.orbRadius[i] + this.orbRadius[j];
      const dSq = dx * dx + dy * dy;
      if (dSq <= 0.0001 || dSq >= minD * minD) return;

      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const ny = dy / d;
      const overlap = (minD - d) * 0.5;
      this.orbX[i] -= nx * overlap;
      this.orbY[i] -= ny * overlap;
      this.orbX[j] += nx * overlap;
      this.orbY[j] += ny * overlap;

      const rvx = this.orbVx[j] - this.orbVx[i];
      const rvy = this.orbVy[j] - this.orbVy[i];
      const vDotN = rvx * nx + rvy * ny;
      if (vDotN < 0) {
        const imp = -(1 + bounce) * vDotN * 0.5;
        this.orbVx[i] -= imp * nx;
        this.orbVy[i] -= imp * ny;
        this.orbVx[j] += imp * nx;
        this.orbVy[j] += imp * ny;

        // Faster attacker damages slower defender
        const spI = Math.hypot(this.orbVx[i], this.orbVy[i]);
        const spJ = Math.hypot(this.orbVx[j], this.orbVy[j]);
        const victim = spI < spJ ? i : j;
        if (this.orbHitCd[victim] <= 0) {
          this.orbHitCd[victim] = this.totalCount > 40 ? 0.18 : 0.06;
          this.orbHp[victim] -= 1;
          this.orbFlash[victim] = 1;
        }
        if (this.totalCount <= 40) {
          audioTrigger({
            type: 'clash',
            intensity: 0.55,
            noteIndex: ++this.noteStep,
            pan: clamp((this.orbX[victim] - CX) / 420, -0.85, 0.85),
          });
        }
        if (this.orbHp[victim] <= 0 && this.aliveCount > 1) {
          this.eliminateOrb(victim, audioTrigger);
        }
      }
    });

    // Ensure steady knockout cadence if high-HP stalemates occur
    if (this.winnerIdx < 0 && this.aliveCount > 1) {
      this.koTimer += realDt;
      if (this.koTimer >= this.koInterval * 1.15) {
        this.koTimer = 0;
        let lowest = -1;
        let minHp = 999999;
        for (let i = 0; i < this.totalCount; i++) {
          if (this.orbAlive[i] === 1 && this.orbHp[i] < minHp) {
            minHp = this.orbHp[i];
            lowest = i;
          }
        }
        if (lowest >= 0) {
          this.eliminateOrb(lowest, audioTrigger);
        }
      }
    }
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
      '#0b0d24',
      '#070817',
      'rgba(99, 102, 241, 0.14)',
      0
    );

    ctx.save();
    this.fx.applyShake(ctx);

    if (this.isTrackRaceMode) {
      this.renderTrackRace(ctx);
    } else {
      this.renderBrawlArena(ctx);
    }

    renderParticles(ctx, this.particles);
    ctx.restore();

    const defaultTitle = this.isTrackRaceMode ? 'LAST ORB STANDING' : 'LAST ORB BRAWL';
    const title = this.config.titleText?.trim() || defaultTitle;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 60px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#fde047';
    ctx.fillText(title.toUpperCase(), 540, 178, 960);
    ctx.restore();

    ctx.restore();
  }

  private renderTrackRace(ctx: CanvasRenderingContext2D): void {
    // 1. Track base ribbon + borders
    const segs = 96;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const p = sampleTrackPoint(this.trackShape, a, 0);
      if (s === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.lineWidth = TRACK_HALF_W * 2;
    ctx.strokeStyle = '#181b44';
    ctx.stroke();

    // Inner dashed lane divider
    ctx.setLineDash([18, 22]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(165, 180, 252, 0.25)';
    ctx.stroke();
    ctx.setLineDash([]);

    // Outer & inner neon periwinkle rims
    for (const off of [-TRACK_HALF_W, TRACK_HALF_W]) {
      ctx.beginPath();
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const p = sampleTrackPoint(this.trackShape, a, off);
        if (s === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#818cf8';
      ctx.stroke();
    }

    // Checkered Start / Bar-Line Stripe at top (-PI/2)
    const pIn = sampleTrackPoint(this.trackShape, -Math.PI * 0.5, -TRACK_HALF_W + 6);
    const pOut = sampleTrackPoint(this.trackShape, -Math.PI * 0.5, TRACK_HALF_W - 6);
    const rows = 8;
    const w = 18;
    for (let r = 0; r < rows; r++) {
      const y0 = pOut.y + ((pIn.y - pOut.y) * r) / rows;
      const y1 = pOut.y + ((pIn.y - pOut.y) * (r + 1)) / rows;
      ctx.fillStyle = r % 2 === 0 ? '#f8fafc' : '#334155';
      ctx.fillRect(CX - w, y0, w, y1 - y0);
      ctx.fillStyle = r % 2 === 1 ? '#f8fafc' : '#334155';
      ctx.fillRect(CX, y0, w, y1 - y0);
    }
    ctx.restore();

    // 2. Center Status Card (X LEFT + danger orb + KO bar dots)
    const dangerIdx = this.aliveCount > 1 ? this.rankedIndices[this.aliveCount - 1] : this.winnerIdx;
    const dangerTeam = dangerIdx >= 0 ? FLAG_TEAMS[this.orbTeam[dangerIdx] % FLAG_TEAMS.length] : null;
    const progress =
      this.koInterval > 0 ? clamp(this.koTimer / (this.aliveCount <= 3 ? this.koInterval * 0.72 : this.koInterval), 0, 1) : 0;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (this.winnerIdx >= 0) {
      const winTeam = FLAG_TEAMS[this.orbTeam[this.winnerIdx] % FLAG_TEAMS.length];
      drawGlossyFlagOrb(ctx, CX, CY - 36, 56, this.orbTeam[this.winnerIdx], '#fde047', true);
      ctx.fillStyle = '#fde047';
      ctx.font = '900 44px "Inter", system-ui, sans-serif';
      ctx.fillText(`${winTeam.name.toUpperCase()} WINS!`, CX, CY + 54);
    } else {
      const dotCount = 8;
      const litDots = Math.floor(progress * dotCount);
      for (let d = 0; d < dotCount; d++) {
        const a = (d / dotCount) * Math.PI * 2 - Math.PI * 0.5;
        ctx.fillStyle = d <= litDots ? '#f43f5e' : 'rgba(148, 163, 184, 0.25)';
        ctx.beginPath();
        ctx.arc(CX + Math.cos(a) * 108, CY + Math.sin(a) * 108, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 94px "Inter", system-ui, sans-serif';
      ctx.fillText(String(this.aliveCount), CX, CY - 14);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '800 24px "Inter", system-ui, sans-serif';
      ctx.fillText('LEFT', CX, CY + 40);
      if (dangerTeam) {
        ctx.fillStyle = '#fb7185';
        ctx.font = '800 25px "Inter", system-ui, sans-serif';
        ctx.fillText(`▼ ${dangerTeam.name}`, CX, CY + 74);
      }
    }
    ctx.restore();

    // 3. 2-Column Live Rank Board at Top (safe zone below title y=236..490)
    const rowsToShow = Math.min(8, this.totalCount);
    const colW = 468;
    const rowH = 54;
    const leftX = 60;
    const rightX = 552;
    const startY = 236;

    ctx.save();
    for (let pos = 0; pos < rowsToShow; pos++) {
      const idx = this.rankedIndices[pos];
      if (idx === undefined) continue;
      const col = pos < Math.ceil(rowsToShow / 2) ? 0 : 1;
      const row = pos < Math.ceil(rowsToShow / 2) ? pos : pos - Math.ceil(rowsToShow / 2);
      const rx = col === 0 ? leftX : rightX;
      const ry = startY + row * (rowH + 8);
      const isAlive = this.orbAlive[idx] === 1;
      const isLeader = pos === 0 && isAlive;
      const isDanger = pos === this.aliveCount - 1 && isAlive && this.aliveCount > 1;
      const team = FLAG_TEAMS[this.orbTeam[idx] % FLAG_TEAMS.length];

      drawRoundRectPath(ctx, rx, ry, colW, rowH, 16);
      ctx.fillStyle = isDanger
        ? 'rgba(190, 18, 60, 0.36)'
        : isAlive
        ? 'rgba(20, 23, 56, 0.85)'
        : 'rgba(15, 18, 40, 0.45)';
      ctx.fill();
      if (isLeader || isDanger) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = isLeader ? '#fde047' : '#f43f5e';
        ctx.stroke();
      }

      ctx.globalAlpha = isAlive ? 1 : 0.4;
      ctx.fillStyle = '#94a3b8';
      ctx.font = '800 24px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(pos + 1), rx + 18, ry + rowH / 2);

      drawGlossyFlagOrb(ctx, rx + 62, ry + rowH / 2, 17, this.orbTeam[idx], '#ffffff', false);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 25px "Inter", system-ui, sans-serif';
      ctx.fillText(team.name, rx + 94, ry + rowH / 2);

      if (!isAlive) {
        ctx.fillStyle = '#ef4444';
        ctx.font = '800 20px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('OUT', rx + colW - 18, ry + rowH / 2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // 4. Racing Flag Orbs on Track with Name Badges
    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] !== 1) continue;
      const x = this.orbX[i];
      const y = this.orbY[i];
      const r = this.orbRadius[i];
      const isDanger = i === dangerIdx && this.aliveCount > 1;
      const team = FLAG_TEAMS[this.orbTeam[i] % FLAG_TEAMS.length];

      if (isDanger) {
        drawGlowCircle(ctx, x, y, r + 6, '#f43f5e', 1.9, 0.65);
      }
      drawGlossyFlagOrb(ctx, x, y, r, this.orbTeam[i], isDanger ? '#fb7185' : '#ffffff', true);

      // Clean compact name tag above orb
      ctx.save();
      ctx.font = '800 20px "Inter", system-ui, sans-serif';
      const tw = ctx.measureText(team.name).width + 18;
      drawRoundRectPath(ctx, x - tw / 2, y - r - 30, tw, 24, 12);
      ctx.fillStyle = isDanger ? '#be123c' : 'rgba(9, 12, 30, 0.85)';
      ctx.fill();
      ctx.strokeStyle = isDanger ? '#fda4af' : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(team.name, x, y - r - 18);
      ctx.restore();
    }

    // 5. Bottom Knockout Dock + Engagement Footer
    const dockSlots = this.totalCount - 1;
    const spacing = Math.min(92, 860 / Math.max(1, dockSlots));
    const startX = CX - ((dockSlots - 1) * spacing) / 2;
    const dockY = 1525;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let s = 0; s < dockSlots; s++) {
      const place = this.totalCount - s;
      const sx = startX + s * spacing;
      const ko = this.eliminatedOrder[s];
      if (ko) {
        drawGlossyFlagOrb(ctx, sx, dockY, 24, ko.teamIdx, '#475569', false);
        ctx.fillStyle = '#f43f5e';
        ctx.font = '800 18px "Inter", system-ui, sans-serif';
        ctx.fillText(`#${place}`, sx, dockY + 38);
      } else {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(sx, dockY, 23, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.font = '700 18px "Inter", system-ui, sans-serif';
        ctx.fillText(`#${place}`, sx, dockY + 38);
      }
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '800 32px "Inter", system-ui, sans-serif';
    ctx.fillText('Which country survives?', CX, 1625);
    ctx.restore();
  }

  private renderBrawlArena(ctx: CanvasRenderingContext2D): void {
    const shrink = clamp((this.elapsed / 32) * 75, 0, 95);
    const curArenaR = ARENA_R - shrink;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
    ctx.beginPath();
    ctx.arc(CX, CY, curArenaR, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = this.palette.accent;
    ctx.beginPath();
    ctx.arc(CX, CY, curArenaR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < this.totalCount; i++) {
      if (this.orbAlive[i] !== 1) continue;
      const r = this.orbRadius[i];
      const color = this.palette.colors[i % this.palette.colors.length];
      if (this.totalCount <= 48) {
        drawGlowCircle(ctx, this.orbX[i], this.orbY[i], r, this.orbFlash[i] > 0.2 ? '#ffffff' : color, 1.5, 0.7);
      } else {
        ctx.fillStyle = this.orbFlash[i] > 0.2 ? '#ffffff' : color;
        ctx.beginPath();
        ctx.arc(this.orbX[i], this.orbY[i], r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawTitleBanner(
      ctx,
      1080,
      '',
      this.palette,
      this.winnerIdx >= 0
        ? `CHAMPION SURVIVES! (${this.totalCount} ORBS)`
        : `${this.aliveCount} / ${this.totalCount} REMAINING`,
      200
    );
  }
}
