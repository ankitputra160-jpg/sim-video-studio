/**
 * Deterministic 32-bit seeded PRNG (Mulberry32).
 * Ensures live preview and offline MP4 export produce identical frame-by-frame results.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Converts an arbitrary numeric or string seed into an unsigned 32-bit integer.
 */
export function normalizeSeed(seed: number | string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 1;
  }
  const str = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) || 1;
}

/**
 * Convenience wrapper around mulberry32 with typed sampling helpers.
 */
export class SeededRandom {
  private readonly rng: () => number;
  public readonly seed: number;

  constructor(seed: number | string) {
    this.seed = normalizeSeed(seed);
    this.rng = mulberry32(this.seed);
  }

  /** Returns float in [0, 1). */
  next(): number {
    return this.rng();
  }

  /** Returns float in [min, max). */
  range(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  /** Returns integer in [min, maxInclusive]. */
  int(min: number, maxInclusive: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    return lo + Math.floor(this.rng() * (hi - lo + 1));
  }

  /** Returns true with given probability in [0, 1]. */
  chance(probability: number): boolean {
    return this.rng() < probability;
  }

  /** Returns a deterministic element from a non-empty array. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    return items[Math.floor(this.rng() * items.length)];
  }

  /** Returns a new deterministically shuffled copy of the array. */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
}
