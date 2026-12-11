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

  /**
   * Executes exactly one fixed frame (1/fps seconds) split into `subSteps` sub-steps.
   * Used directly by the offline frame-by-frame MP4 exporter and deterministic tests.
   */
  stepFrame(onSubStep: (subDt: number, subStepIndex: number, frameIndex: number) => void): number {
    const currentFrame = this.frameCount;
    for (let s = 0; s < this.subSteps; s++) {
      onSubStep(this.subDt, s, currentFrame);
    }
    this.frameCount++;
    return currentFrame;
  }

  /**
   * Advances real-time preview by `elapsedSec` using fixed-timestep accumulation.
   * Returns how many fixed frames were executed in this tick.
   */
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
 * Lightweight spatial hash grid for fast O(N) broadphase circle collisions.
 * Reuses cell buckets across frames to keep GC pressure near zero.
 */
export class SpatialHashGrid<T extends { x: number; y: number; radius: number }> {
  private readonly cellSize: number;
  private readonly buckets = new Map<number, T[]>();

  constructor(cellSize = 80) {
    this.cellSize = Math.max(16, cellSize);
  }

  private hashCell(cx: number, cy: number): number {
    return ((cx + 512) << 12) ^ (cy + 512);
  }

  clear(): void {
    for (const arr of this.buckets.values()) {
      arr.length = 0;
    }
  }

  insert(item: T): void {
    const minCx = Math.floor((item.x - item.radius) / this.cellSize);
    const maxCx = Math.floor((item.x + item.radius) / this.cellSize);
    const minCy = Math.floor((item.y - item.radius) / this.cellSize);
    const maxCy = Math.floor((item.y + item.radius) / this.cellSize);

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

  /**
   * Iterates over unique candidate pairs `(items[i], items[j])` with `i < j`.
   */
  forEachPair(items: readonly T[], onPair: (a: T, b: T) => void): void {
    this.clear();
    const indexByItem = new Map<T, number>();
    for (let i = 0; i < items.length; i++) {
      indexByItem.set(items[i], i);
      this.insert(items[i]);
    }

    const seen = new Set<number>();
    for (const bucket of this.buckets.values()) {
      const len = bucket.length;
      if (len < 2) continue;
      for (let i = 0; i < len; i++) {
        const a = bucket[i];
        const ia = indexByItem.get(a)!;
        for (let j = i + 1; j < len; j++) {
          const b = bucket[j];
          const ib = indexByItem.get(b)!;
          const lo = ia < ib ? ia : ib;
          const hi = ia < ib ? ib : ia;
          const pairKey = (lo << 14) | hi;
          if (seen.has(pairKey)) continue;
          seen.add(pairKey);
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

/**
 * Checks whether `angle` lies inside a circular arc `[arcStart, arcStart + arcSpan]` (all radians).
 */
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

/**
 * Resolves elastic circle-vs-circle collision with positional separation.
 * Returns normalized impact speed in [0, 1+] if a collision occurred, or 0 if not.
 */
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

/**
 * Finds the closest point on line segment AB to point P.
 */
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

/**
 * Resolves collision between a dynamic circle and a static/kinematic capsule line segment.
 * Returns impact speed along the collision normal, or 0 if no collision.
 */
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
