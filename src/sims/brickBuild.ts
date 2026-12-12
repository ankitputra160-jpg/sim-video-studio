import { clamp } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawMatteStudioBackdrop,
  renderParticles,
  spawnParticles,
  stepParticles,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

interface VoxelBrick {
  gx: number; // grid x (length axis)
  gy: number; // grid y (width axis)
  gz: number; // grid z (vertical height in plates: 3 plates = 1 brick)
  sx: number;
  sy: number;
  sz: number;
  kind: 'chassis' | 'body' | 'accent' | 'glass' | 'wheel' | 'light';
  color: string;
  lane: 0 | 1;
  placed: boolean;
  anim: number; // 0 = queued, 0..1 = snapping into target, 1 = snapped
}

const CX = 540;
const CY = 1090;
const UNIT = 44; // isometric brick unit size

const COLOR_SCHEMES: Record<string, { body: string; chassis: string; accent: string; light: string }> = {
  navy: { body: '#1e3a6e', chassis: '#94a3b8', accent: '#f8fafc', light: '#fef08a' },
  crimson: { body: '#b91c1c', chassis: '#cbd5e1', accent: '#f8fafc', light: '#fef08a' },
  teal: { body: '#0f766e', chassis: '#cbd5e1', accent: '#fb923c', light: '#bae6fd' },
  gold: { body: '#ca8a04', chassis: '#334155', accent: '#f8fafc', light: '#fef08a' },
};

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = clamp(Math.round(((n >> 16) & 255) * factor), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * factor), 0, 255);
  const b = clamp(Math.round((n & 255) * factor), 0, 255);
  return `rgb(${r},${g},${b})`;
}

function buildModelBlueprint(model: string, schemeName: string): VoxelBrick[] {
  const sc = COLOR_SCHEMES[schemeName] ?? COLOR_SCHEMES.navy;
  const out: VoxelBrick[] = [];
  let toggle: 0 | 1 = 0;
  const add = (
    gx: number,
    gy: number,
    gz: number,
    sx: number,
    sy: number,
    sz: number,
    kind: VoxelBrick['kind'],
    color: string
  ) => {
    out.push({
      gx,
      gy,
      gz,
      sx,
      sy,
      sz,
      kind,
      color,
      lane: toggle,
      placed: false,
      anim: 0,
    });
    toggle = toggle === 0 ? 1 : 0;
  };

  if (model === 'spaceship') {
    // Sleek Starfighter
    add(-3, -1, 0, 6, 2, 1, 'chassis', sc.chassis);
    add(-1, -4, 0, 3, 3, 1, 'body', sc.body);
    add(-1, 1, 0, 3, 3, 1, 'body', sc.body);
    add(-2, -1, 1, 5, 2, 1, 'body', sc.body);
    add(-2, -3, 1, 2, 2, 1, 'accent', sc.accent);
    add(-2, 1, 1, 2, 2, 1, 'accent', sc.accent);
    add(3, -0.5, 0.5, 2, 1, 1, 'accent', sc.accent);
    add(-0.5, -1, 2, 2.5, 2, 1.4, 'glass', '#7dd3fc');
    add(-3.2, -1, 1.2, 1.2, 0.7, 0.9, 'light', '#fb7185');
    add(-3.2, 0.3, 1.2, 1.2, 0.7, 0.9, 'light', '#fb7185');
    add(-2, -0.8, 2, 1.5, 1.6, 1, 'body', sc.body);
    return out;
  }

  if (model === 'mech') {
    // Chunky Voxel Robot Mech
    add(-1, -2.2, 0, 1.6, 1.6, 2.2, 'chassis', sc.chassis);
    add(-1, 0.6, 0, 1.6, 1.6, 2.2, 'chassis', sc.chassis);
    add(-1, -2, 2.2, 2, 4, 1, 'body', sc.body);
    add(-1, -1.8, 3.2, 2, 3.6, 2.2, 'body', sc.body);
    add(-0.8, -3.1, 3.3, 1.6, 1.2, 1.8, 'accent', sc.accent);
    add(-0.8, 1.9, 3.3, 1.6, 1.2, 1.8, 'accent', sc.accent);
    add(0.4, -0.8, 3.7, 0.9, 1.6, 1.2, 'glass', '#fde047');
    add(-0.9, -1.2, 5.4, 1.8, 2.4, 1.6, 'body', sc.body);
    add(0.5, -0.7, 5.7, 0.6, 1.4, 0.7, 'light', '#38bdf8');
    return out;
  }

  // Default: Sports Coupe Car (closest to brick_build_2.jpg!)
  // 4 Wheels first on ground
  add(-2.4, -1.9, 0, 1.2, 0.7, 1.2, 'wheel', '#18181b');
  add(-2.4, 1.2, 0, 1.2, 0.7, 1.2, 'wheel', '#18181b');
  add(1.4, -1.9, 0, 1.2, 0.7, 1.2, 'wheel', '#18181b');
  add(1.4, 1.2, 0, 1.2, 0.7, 1.2, 'wheel', '#18181b');

  // Chassis base plates
  add(-3.2, -1.4, 0.4, 3.4, 2.8, 0.55, 'chassis', sc.chassis);
  add(0.2, -1.4, 0.4, 3.2, 2.8, 0.55, 'chassis', sc.chassis);

  // Side fenders & doors
  add(-3.2, -1.6, 0.95, 2.2, 0.8, 1.0, 'body', sc.body);
  add(-3.2, 0.8, 0.95, 2.2, 0.8, 1.0, 'body', sc.body);
  add(-1.0, -1.6, 0.95, 2.2, 0.6, 1.0, 'body', sc.body);
  add(-1.0, 1.0, 0.95, 2.2, 0.6, 1.0, 'body', sc.body);
  add(1.2, -1.6, 0.95, 2.2, 0.8, 1.0, 'body', sc.body);
  add(1.2, 0.8, 0.95, 2.2, 0.8, 1.0, 'body', sc.body);

  // Hood & interior seats
  add(1.2, -0.8, 0.95, 2.2, 1.6, 0.9, 'body', sc.body);
  add(-1.0, -1.0, 0.95, 2.0, 2.0, 0.6, 'chassis', '#475569');
  add(-3.1, -0.8, 0.95, 2.1, 1.6, 0.95, 'body', sc.body);

  // Front headlights & rear taillights
  add(3.35, -1.45, 1.15, 0.35, 0.65, 0.5, 'light', sc.light);
  add(3.35, 0.8, 1.15, 0.35, 0.65, 0.5, 'light', sc.light);
  add(-3.45, -1.45, 1.15, 0.35, 0.65, 0.5, 'light', '#ef4444');
  add(-3.45, 0.8, 1.15, 0.35, 0.65, 0.5, 'light', '#ef4444');

  // Windshield & cabin glass + roof tiles + rear spoiler!
  add(0.4, -1.25, 1.95, 0.85, 2.5, 1.1, 'glass', '#94a3b8');
  add(-2.1, -1.25, 1.95, 0.85, 2.5, 1.1, 'glass', '#94a3b8');
  add(-1.3, -1.35, 2.95, 2.2, 2.7, 0.45, 'accent', sc.accent);
  add(-3.2, -1.5, 1.95, 0.7, 3.0, 0.38, 'body', sc.body);
  return out;
}

export class BrickBuildSim implements Simulation {
  public readonly id = 'brickBuild';
  private rng = new SeededRandom(1);
  private config!: SimConfig;
  private fx = new CameraFX();

  private bricks: VoxelBrick[] = [];
  private activeIdx = 0;
  private placedCount = 0;
  private orbitYaw = -0.62;
  private pitch = 0.54;

  private snapSpeed = 3.2;
  private particles: Particle[] = [];
  private done = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.config = { ...config };
    this.fx.reset();
    this.particles = [];
    this.done = false;
    this.outroTimer = 0;
    this.activeIdx = 0;
    this.placedCount = 0;
    this.orbitYaw = -0.62;

    const model = String(config.buildPattern ?? 'car');
    const scheme = String(config.brickScheme ?? 'navy');
    this.snapSpeed = clamp(Number(config.speed ?? 1), 0.45, 2.5) * 1.45;
    this.bricks = buildModelBlueprint(model, scheme);
  }

  isFinished(): boolean {
    return this.done && this.outroTimer >= 1.8;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    if (this.done) {
      this.outroTimer += dt;
      this.orbitYaw += dt * 1.15;
    } else {
      this.orbitYaw += dt * 0.22;
    }

    const effDt = this.fx.step(dt, () => this.rng.next());

    if (!this.done && this.activeIdx < this.bricks.length) {
      const b = this.bricks[this.activeIdx];
      b.anim = Math.min(1, b.anim + effDt * this.snapSpeed);
      if (b.anim >= 1) {
        b.placed = true;
        this.placedCount++;
        const proj = this.project(b.gx + b.sx * 0.5, b.gy + b.sy * 0.5, b.gz + b.sz * 0.5);
        this.fx.addShake(2.2);
        spawnParticles(
          this.particles,
          proj.x,
          proj.y,
          '#f8fafc',
          4,
          () => this.rng.next(),
          60,
          190,
          2,
          4.5,
          0.32
        );
        audioTrigger({
          type: 'snap',
          profile: 'asmr',
          intensity: 0.85,
          noteIndex: this.placedCount,
          pan: clamp((proj.x - CX) / 420, -0.75, 0.75),
        });

        this.activeIdx++;
        if (this.activeIdx >= this.bricks.length) {
          this.done = true;
          audioTrigger({ type: 'win', profile: 'asmr', intensity: 1, noteIndex: this.placedCount + 4, pan: 0 });
        }
      }
    }

    stepParticles(this.particles, effDt, 220);
  }

  private project(x: number, y: number, z: number): { x: number; y: number; depth: number } {
    const cy = Math.cos(this.orbitYaw);
    const sy = Math.sin(this.orbitYaw);
    const sp = Math.sin(this.pitch);
    const cp = Math.cos(this.pitch);

    const rx = x * cy - y * sy;
    const ry = x * sy + y * cy;

    const sx = CX + rx * UNIT;
    const syScreen = CY + ry * sp * UNIT - z * cp * UNIT;
    return { x: sx, y: syScreen, depth: ry + z * 0.05 };
  }

  private drawIsoBrick(
    ctx: CanvasRenderingContext2D,
    bx: number,
    by: number,
    bz: number,
    sx: number,
    sy: number,
    sz: number,
    color: string,
    kind: VoxelBrick['kind'],
    alpha = 1
  ): void {
    const p000 = this.project(bx, by, bz);
    const p100 = this.project(bx + sx, by, bz);
    const p010 = this.project(bx, by + sy, bz);
    const p110 = this.project(bx + sx, by + sy, bz);

    const p001 = this.project(bx, by, bz + sz);
    const p101 = this.project(bx + sx, by, bz + sz);
    const p011 = this.project(bx, by + sy, bz + sz);
    const p111 = this.project(bx + sx, by + sy, bz + sz);

    ctx.save();
    ctx.globalAlpha = kind === 'glass' ? alpha * 0.68 : alpha;

    // Pick visible side faces based on projected depth (back-to-front solid faces)
    const fillQuad = (
      a: { x: number; y: number },
      b: { x: number; y: number },
      c: { x: number; y: number },
      d: { x: number; y: number },
      fill: string
    ) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.2)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    };

    // Draw side faces sorted by midpoint depth back-to-front
    const faces = [
      { pts: [p000, p100, p101, p001], shade: 0.72, d: (p000.depth + p100.depth) * 0.5 },
      { pts: [p010, p110, p111, p011], shade: 0.82, d: (p010.depth + p110.depth) * 0.5 },
      { pts: [p000, p010, p011, p001], shade: 0.64, d: (p000.depth + p010.depth) * 0.5 },
      { pts: [p100, p110, p111, p101], shade: 0.9, d: (p100.depth + p110.depth) * 0.5 },
    ];
    faces.sort((a, b) => a.d - b.d);
    for (let f = 2; f < 4; f++) {
      const fc = faces[f];
      fillQuad(fc.pts[0], fc.pts[1], fc.pts[2], fc.pts[3], shadeHex(color, fc.shade));
    }

    // Top face always visible from above
    fillQuad(p001, p101, p111, p011, shadeHex(color, 1.08));

    // Studs on bricks/chassis/body
    if (kind !== 'glass' && kind !== 'wheel' && sx >= 0.8 && sy >= 0.8) {
      const cols = Math.min(4, Math.max(1, Math.round(sx)));
      const rows = Math.min(4, Math.max(1, Math.round(sy)));
      for (let ix = 0; ix < cols; ix++) {
        for (let iy = 0; iy < rows; iy++) {
          const stX = bx + ((ix + 0.5) / cols) * sx;
          const stY = by + ((iy + 0.5) / rows) * sy;
          const sp = this.project(stX, stY, bz + sz + 0.14);
          ctx.fillStyle = shadeHex(color, 0.88);
          ctx.beginPath();
          ctx.ellipse(sp.x, sp.y + 3, 9, 5.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = shadeHex(color, 1.16);
          ctx.beginPath();
          ctx.ellipse(sp.x, sp.y, 9, 5.2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (kind === 'wheel') {
      const cProj = this.project(bx + sx * 0.5, by + sy * 0.5, bz + sz * 0.5);
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cProj.x, cProj.y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(cProj.x, cProj.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    // Warm matte studio tabletop backdrop (matching brick_build_2.jpg!)
    drawMatteStudioBackdrop(ctx, 1080, 1920, '#8d8f74', '#6d7058', 'rgba(255, 255, 240, 0.16)', 0);

    ctx.save();
    this.fx.applyShake(ctx);

    // Soft studio drop shadow on floor beneath model
    const baseProj = this.project(0, 0, 0);
    ctx.save();
    ctx.fillStyle = 'rgba(24, 26, 18, 0.26)';
    ctx.beginPath();
    ctx.ellipse(baseProj.x + 26, baseProj.y + 18, 195, 92, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Collect visible bricks (placed + snapping + next 4 conveyor bricks in queue!)
    interface RenderItem {
      bx: number;
      by: number;
      bz: number;
      sx: number;
      sy: number;
      sz: number;
      color: string;
      kind: VoxelBrick['kind'];
      depth: number;
    }

    const drawList: RenderItem[] = [];
    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      let bx = b.gx;
      let by = b.gy;
      let bz = b.gz;

      if (b.placed) {
        // Placed at target position
      } else if (i === this.activeIdx) {
        const t = b.anim;
        const ease = 1 - Math.pow(1 - t, 3);
        const queueX = b.lane === 0 ? -4.8 : 4.2;
        const queueY = b.lane === 0 ? -4.2 : -3.8;
        bx = queueX + (b.gx - queueX) * ease;
        by = queueY + (b.gy - queueY) * ease;
        bz = 2.6 * Math.sin(Math.PI * ease) + b.gz * ease;
      } else if (i > this.activeIdx && i <= this.activeIdx + 5) {
        // Queue waiting symmetrically along twin rear conveyor lanes
        const slot = i - this.activeIdx;
        bx = (b.lane === 0 ? -3.4 : 2.6) - slot * 0.2;
        by = -4.5 - slot * 1.45;
        bz = 0.2;
      } else {
        continue;
      }

      const mid = this.project(bx + b.sx * 0.5, by + b.sy * 0.5, bz + b.sz * 0.5);
      drawList.push({
        bx,
        by,
        bz,
        sx: b.sx,
        sy: b.sy,
        sz: b.sz,
        color: b.color,
        kind: b.kind,
        depth: mid.depth,
      });
    }

    drawList.sort((a, b) => a.depth - b.depth);
    for (const item of drawList) {
      this.drawIsoBrick(
        ctx,
        item.bx,
        item.by,
        item.bz,
        item.sx,
        item.sy,
        item.sz,
        item.color,
        item.kind,
        1
      );
    }

    renderParticles(ctx, this.particles);
    ctx.restore();

    // Minimal optional hook title only if user typed custom text (clean tabletop aesthetic!)
    const customTitle = this.config.titleText?.trim();
    if (customTitle && customTitle !== 'SATISFYING BRICK BUILD') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 44px "Inter", system-ui, sans-serif';
      ctx.fillStyle = '#1e2018';
      ctx.fillText(customTitle, CX, 200, 920);
      ctx.restore();
    }

    ctx.restore();
  }
}
