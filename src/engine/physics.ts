/**
 * Fixed-timestep physics runner with configurable sub-stepping.
 * Guarantees deterministic simulation stepping across real-time rAF preview
 * and offline 60fps MP4 frame-by-frame export.
 */
export interface PhysicsRunnerOptions {
  fps?: number;
  subSteps?: number;
  maxAccumulatorSec?: number;
}

export class PhysicsRunner {
  public readonly fps: number;
  public readonly fixedDt: number;
  public readonly subSteps: number;
  public readonly subDt: number;
  private readonly maxAccumulatorSec: number;

  private accumulator = 0;
  public frameCount = 0;

  constructor(options: PhysicsRunnerOptions = {}) {
    this.fps = options.fps ?? 60;
    this.fixedDt = 1 / this.fps;
    this.subSteps = Math.max(1, Math.floor(options.subSteps ?? 6));
    this.subDt = this.fixedDt / this.subSteps;
    this.maxAccumulatorSec = options.maxAccumulatorSec ?? 0.1;
  }

  get simTime(): number {
    return this.frameCount * this.fixedDt;
  }

  reset(): void {
    this.accumulator = 0;
    this.frameCount = 0;
  }

  stepFrame(onSubStep: (subDt: number, subStepIndex: number, frameIndex: number) => void): number {
    const currentFrame = this.frameCount;
    for (let s = 0; s < this.subSteps; s++) {
      onSubStep(this.subDt, s, currentFrame);
    }
    this.frameCount++;
    return currentFrame;
  }

  advanceRealtime(
    elapsedSec: number,
    onSubStep: (subDt: number, subStepIndex: number, frameIndex: number) => void
  ): number {
    const clamped = Math.min(Math.max(0, elapsedSec), this.maxAccumulatorSec);
    this.accumulator += clamped;

    let framesStepped = 0;
    while (this.accumulator >= this.fixedDt - 1e-9) {
      this.stepFrame(onSubStep);
      this.accumulator -= this.fixedDt;
      framesStepped++;
    }
    return framesStepped;
  }
}

/**
 * Zero-allocation flat Int32Array linked-list Spatial Hash Grid for O(N) broadphase
 * collisions across up to thousands of balls at 60fps on mobile devices.
 */
export class FlatSpatialHash {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly gridCols: number;
  private readonly gridRows: number;
  private readonly heads: Int32Array;
  private next: Int32Array;

  constructor(worldWidth = 1080, worldHeight = 1920, cellSize = 48, initialCapacity = 256) {
    this.cellSize = Math.max(12, cellSize);
    this.invCellSize = 1 / this.cellSize;
    this.gridCols = Math.ceil(worldWidth / this.cellSize) + 4;
    this.gridRows = Math.ceil(worldHeight / this.cellSize) + 4;
    this.heads = new Int32Array(this.gridCols * this.gridRows);
    this.next = new Int32Array(initialCapacity);
  }

  private insertedXs = new Float32Array(256);
  private insertedYs = new Float32Array(256);
  private maxInsertedIdx = -1;

  private ensureCapacity(count: number): void {
    if (this.next.length < count) {
      this.next = new Int32Array(Math.max(count, this.next.length * 2));
    }
    if (this.insertedXs.length < count) {
      const nCap = Math.max(count, this.insertedXs.length * 2);
      this.insertedXs = new Float32Array(nCap);
      this.insertedYs = new Float32Array(nCap);
    }
  }

  clear(): void {
    this.heads.fill(-1);
    this.maxInsertedIdx = -1;
  }

  insert(id: number, x: number, y: number, offsetY = 0): void {
    this.ensureCapacity(id + 1);
    if (id > this.maxInsertedIdx) this.maxInsertedIdx = id;
    this.insertedXs[id] = x;
    this.insertedYs[id] = y - offsetY;
    const cx = clampInt(Math.floor(x * this.invCellSize) + 2, 0, this.gridCols - 1);
    const cy = clampInt(Math.floor((y - offsetY) * this.invCellSize) + 2, 0, this.gridRows - 1);
    const cell = cy * this.gridCols + cx;
    this.next[id] = this.heads[cell];
    this.heads[cell] = id;
  }

  forEachPair(onPair: (i: number, j: number) => void): void {
    const cols = this.gridCols;
    const rows = this.gridRows;
    const inv = this.invCellSize;
    for (let i = 0; i <= this.maxInsertedIdx; i++) {
      const ax = this.insertedXs[i];
      const ay = this.insertedYs[i];
      const cx = clampInt(Math.floor(ax * inv) + 2, 0, cols - 1);
      const cy = clampInt(Math.floor(ay * inv) + 2, 0, rows - 1);
      const minNx = cx > 0 ? cx - 1 : 0;
      const maxNx = cx < cols - 1 ? cx + 1 : cols - 1;
      const minNy = cy > 0 ? cy - 1 : 0;
      const maxNy = cy < rows - 1 ? cy + 1 : rows - 1;
      for (let ny = minNy; ny <= maxNy; ny++) {
        const rowBase = ny * cols;
        for (let nx = minNx; nx <= maxNx; nx++) {
          let j = this.heads[rowBase + nx];
          while (j !== -1) {
            if (j > i) onPair(i, j);
            j = this.next[j];
          }
        }
      }
    }
  }

  /**
   * Resolves all circle-circle pairs from flat Float32Arrays (zero heap allocations).
   */
  resolveFlatCircles(
    count: number,
    xs: Float32Array,
    ys: Float32Array,
    vxs: Float32Array,
    vys: Float32Array,
    radii: Float32Array,
    restitution: number,
    offsetY = 0
  ): void {
    if (count < 2) return;
    this.ensureCapacity(count);
    this.heads.fill(-1);

    const cols = this.gridCols;
    const rows = this.gridRows;
    const inv = this.invCellSize;

    // Insert each circle into its primary cell (and check 3x3 neighbor cells)
    for (let i = 0; i < count; i++) {
      const cx = clampInt(Math.floor(xs[i] * inv) + 2, 0, cols - 1);
      const cy = clampInt(Math.floor((ys[i] - offsetY) * inv) + 2, 0, rows - 1);
      const cell = cy * cols + cx;
      this.next[i] = this.heads[cell];
      this.heads[cell] = i;
    }

    for (let i = 0; i < count; i++) {
      const ax = xs[i];
      const ay = ys[i];
      const ar = radii[i];
      const cx = clampInt(Math.floor(ax * inv) + 2, 0, cols - 1);
      const cy = clampInt(Math.floor((ay - offsetY) * inv) + 2, 0, rows - 1);

      const minNx = cx > 0 ? cx - 1 : 0;
      const maxNx = cx < cols - 1 ? cx + 1 : cols - 1;
      const minNy = cy > 0 ? cy - 1 : 0;
      const maxNy = cy < rows - 1 ? cy + 1 : rows - 1;

      for (let ny = minNy; ny <= maxNy; ny++) {
        const rowBase = ny * cols;
        for (let nx = minNx; nx <= maxNx; nx++) {
          let j = this.heads[rowBase + nx];
          while (j !== -1) {
            if (j > i) {
              const bx = xs[j];
              const by = ys[j];
              const minDist = ar + radii[j];
              const dx = bx - ax;
              const dy = by - ay;
              const distSq = dx * dx + dy * dy;
              if (distSq < minDist * minDist) {
                const dist = Math.sqrt(distSq);
                let nrmX = 1;
                let nrmY = 0;
                if (dist > 1e-6) {
                  nrmX = dx / dist;
                  nrmY = dy / dist;
                }
                const overlap = (minDist - dist) * 0.5;
                xs[i] -= nrmX * overlap;
                ys[i] -= nrmY * overlap;
                xs[j] += nrmX * overlap;
                ys[j] += nrmY * overlap;

                const rvx = vxs[j] - vxs[i];
                const rvy = vys[j] - vys[i];
                const velN = rvx * nrmX + rvy * nrmY;
                if (velN < 0) {
                  const imp = -(1 + restitution) * velN * 0.5;
                  vxs[i] -= imp * nrmX;
                  vys[i] -= imp * nrmY;
                  vxs[j] += imp * nrmX;
                  vys[j] += imp * nrmY;
                }
              }
            }
            j = this.next[j];
          }
        }
      }
    }
  }
}

function clampInt(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Lightweight spatial hash grid for object-based simulations (marbleRace, shapeMerger).
 */
export class SpatialHashGrid<T extends { x: number; y: number; radius: number }> {
  private readonly cellSize: number;
  private readonly buckets = new Map<number, T[]>();
  private readonly indexByItem = new Map<T, number>();
  private readonly seen = new Set<number>();

  constructor(cellSize = 80) {
    this.cellSize = Math.max(16, cellSize);
  }

  private hashCell(cx: number, cy: number): number {
    return ((cx + 512) << 12) ^ (cy + 512);
  }

  forEachPair(items: readonly T[], onPair: (a: T, b: T) => void): void {
    for (const arr of this.buckets.values()) {
      arr.length = 0;
    }
    this.indexByItem.clear();
    this.seen.clear();

    const inv = 1 / this.cellSize;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      this.indexByItem.set(item, i);
      const minCx = Math.floor((item.x - item.radius) * inv);
      const maxCx = Math.floor((item.x + item.radius) * inv);
      const minCy = Math.floor((item.y - item.radius) * inv);
      const maxCy = Math.floor((item.y + item.radius) * inv);

      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = this.hashCell(cx, cy);
          let bucket = this.buckets.get(key);
          if (!bucket) {
            bucket = [];
            this.buckets.set(key, bucket);
          }
          bucket.push(item);
        }
      }
    }

    for (const bucket of this.buckets.values()) {
      const len = bucket.length;
      if (len < 2) continue;
      for (let i = 0; i < len; i++) {
        const a = bucket[i];
        const ia = this.indexByItem.get(a)!;
        for (let j = i + 1; j < len; j++) {
          const b = bucket[j];
          const ib = this.indexByItem.get(b)!;
          const lo = ia < ib ? ia : ib;
          const hi = ia < ib ? ib : ia;
          const pairKey = (lo << 14) | hi;
          if (this.seen.has(pairKey)) continue;
          this.seen.add(pairKey);
          onPair(items[lo], items[hi]);
        }
      }
    }
  }
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function normalizeAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  let a = angle % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

export function isAngleInArc(angle: number, arcStart: number, arcSpan: number): boolean {
  const twoPi = Math.PI * 2;
  if (arcSpan >= twoPi) return true;
  if (arcSpan <= 0) return false;
  const rel = normalizeAngle(angle - arcStart);
  return rel <= arcSpan;
}

export interface PhysicsCircle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  mass?: number;
}

export function resolveCircleCircle(
  a: PhysicsCircle,
  b: PhysicsCircle,
  restitution: number
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) return 0;

  const dist = Math.sqrt(distSq);
  let nx = 1;
  let ny = 0;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  }

  const overlap = minDist - dist;
  const ma = a.mass ?? a.radius * a.radius;
  const mb = b.mass ?? b.radius * b.radius;
  const invMa = ma > 0 ? 1 / ma : 0;
  const invMb = mb > 0 ? 1 / mb : 0;
  const totalInvMass = invMa + invMb;

  if (totalInvMass > 0) {
    const corrA = overlap * (invMa / totalInvMass);
    const corrB = overlap * (invMb / totalInvMass);
    a.x -= nx * corrA;
    a.y -= ny * corrA;
    b.x += nx * corrB;
    b.y += ny * corrB;
  }

  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;

  if (velAlongNormal > 0) return 0;

  const j = (-(1 + restitution) * velAlongNormal) / (totalInvMass || 1);
  a.vx -= j * invMa * nx;
  a.vy -= j * invMa * ny;
  b.vx += j * invMb * nx;
  b.vy += j * invMb * ny;

  return Math.abs(velAlongNormal);
}

export function nearestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { x: number; y: number; t: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-8) return { x: ax, y: ay, t: 0 };
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  return { x: ax + t * abx, y: ay + t * aby, t };
}

export function resolveCircleSegment(
  circle: PhysicsCircle,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  thickness: number,
  restitution: number,
  surfaceVx = 0,
  surfaceVy = 0
): number {
  const closest = nearestPointOnSegment(circle.x, circle.y, ax, ay, bx, by);
  const dx = circle.x - closest.x;
  const dy = circle.y - closest.y;
  const minDist = circle.radius + thickness;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) return 0;

  const dist = Math.sqrt(distSq);
  let nx = 0;
  let ny = -1;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  }

  const overlap = minDist - dist;
  circle.x += nx * overlap;
  circle.y += ny * overlap;

  const relVx = circle.vx - surfaceVx;
  const relVy = circle.vy - surfaceVy;
  const velNormal = relVx * nx + relVy * ny;

  if (velNormal >= 0) return 0;

  const impulse = -(1 + restitution) * velNormal;
  circle.vx += nx * impulse;
  circle.vy += ny * impulse;

  return Math.abs(velNormal);
}
