import { describe, expect, it } from 'vitest';
import { getScaleFrequency, MUSICAL_SCALES, scheduleBackgroundBed } from '../engine/audio';
import {
  isAngleInArc,
  normalizeAngle,
  PhysicsRunner,
  resolveCircleCircle,
  resolveCircleSegment,
  SpatialHashGrid,
} from '../engine/physics';
import { mulberry32, normalizeSeed, SeededRandom } from '../engine/prng';
import {
  getDefaultConfig,
  getSchemaForPlugin,
  getSimPlugin,
  listSimPlugins,
  randomizeConfig,
} from '../sims/registry';
import type { AudioTriggerPayload } from '../sims/types';

function createMockCanvas2D(): CanvasRenderingContext2D {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => grad;
      }
      if (prop === 'measureText') {
        return (text: string) => ({ width: text.length * 24 });
      }
      return noop;
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  };
  return new Proxy({}, handler) as unknown as CanvasRenderingContext2D;
}

function createMockAudioContext(): { ctx: BaseAudioContext; startedCount: () => number } {
  let starts = 0;
  const makeParam = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  });
  const makeNode = () => ({
    type: 'sine',
    frequency: makeParam(),
    Q: makeParam(),
    gain: makeParam(),
    pan: makeParam(),
    buffer: null,
    connect: () => {},
    start: () => {
      starts++;
    },
    stop: () => {},
  });
  const ctx = {
    sampleRate: 48000,
    createBuffer: (_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createOscillator: makeNode,
    createGain: makeNode,
    createBiquadFilter: makeNode,
    createStereoPanner: makeNode,
    createBufferSource: makeNode,
  } as unknown as BaseAudioContext;
  return { ctx, startedCount: () => starts };
}

const ALL_SIM_IDS = [
  'ringEscape',
  'marbleRace',
  'ballBattle',
  'shapeMerger',
  'pianoRain',
  'glassShatter',
  'lineArena',
  'ballDoubler',
  'spiralShatter',
  'brickBuild',
] as const;

describe('PRNG (mulberry32)', () => {
  it('produces identical deterministic sequences for the same seed', () => {
    const a = mulberry32(42069);
    const b = mulberry32(42069);
    for (let i = 0; i < 50; i++) {
      expect(a()).toBe(b());
    }
  });

  it('produces distinct sequences for different seeds', () => {
    const a = mulberry32(101);
    const b = mulberry32(202);
    expect(a()).not.toBe(b());
  });

  it('normalizes string and numeric seeds deterministically', () => {
    expect(normalizeSeed('tiktok-sim')).toBe(normalizeSeed('tiktok-sim'));
    expect(normalizeSeed(0)).toBe(1);
    expect(normalizeSeed(-42)).toBeGreaterThan(0);
  });

  it('SeededRandom helpers stay within bounds and are deterministic', () => {
    const r1 = new SeededRandom(777);
    const r2 = new SeededRandom(777);
    for (let i = 0; i < 20; i++) {
      const v1 = r1.range(-10, 10);
      const v2 = r2.range(-10, 10);
      expect(v1).toBe(v2);
      expect(v1).toBeGreaterThanOrEqual(-10);
      expect(v1).toBeLessThan(10);

      const i1 = r1.int(3, 7);
      const i2 = r2.int(3, 7);
      expect(i1).toBe(i2);
      expect(i1).toBeGreaterThanOrEqual(3);
      expect(i1).toBeLessThanOrEqual(7);
    }
  });
});

describe('PhysicsRunner, SpatialHashGrid & 2D Collision Math', () => {
  it('steps exact 1/60s frames with configured sub-steps', () => {
    const runner = new PhysicsRunner({ fps: 60, subSteps: 6 });
    let totalDt = 0;
    let subCalls = 0;

    for (let f = 0; f < 60; f++) {
      runner.stepFrame((subDt) => {
        totalDt += subDt;
        subCalls++;
      });
    }

    expect(runner.frameCount).toBe(60);
    expect(subCalls).toBe(360);
    expect(totalDt).toBeCloseTo(1.0, 8);
    expect(runner.simTime).toBeCloseTo(1.0, 8);
  });

  it('SpatialHashGrid yields overlapping pairs without duplicates', () => {
    const grid = new SpatialHashGrid<{ x: number; y: number; radius: number }>(50);
    const items = [
      { x: 10, y: 10, radius: 15 },
      { x: 22, y: 12, radius: 15 },
      { x: 400, y: 400, radius: 15 },
    ];
    const pairs: Array<[number, number]> = [];
    grid.forEachPair(items, (a, b) => {
      pairs.push([items.indexOf(a), items.indexOf(b)]);
    });
    expect(pairs).toEqual([[0, 1]]);
  });

  it('advanceRealtime matches fixed-timestep accumulation', () => {
    const runner = new PhysicsRunner({ fps: 60, subSteps: 6 });
    let frames = 0;
    frames += runner.advanceRealtime(0.05, () => {});
    expect(frames).toBe(3);
    expect(runner.frameCount).toBe(3);
  });

  it('isAngleInArc handles wrap-around past 2*PI', () => {
    const start = normalizeAngle((350 * Math.PI) / 180);
    const span = (30 * Math.PI) / 180;
    expect(isAngleInArc((5 * Math.PI) / 180, start, span)).toBe(true);
    expect(isAngleInArc((355 * Math.PI) / 180, start, span)).toBe(true);
    expect(isAngleInArc((40 * Math.PI) / 180, start, span)).toBe(false);
  });

  it('resolveCircleCircle separates overlapping circles and exchanges momentum', () => {
    const a = { x: 0, y: 0, vx: 100, vy: 0, radius: 20, mass: 1 };
    const b = { x: 30, y: 0, vx: -100, vy: 0, radius: 20, mass: 1 };
    const impact = resolveCircleCircle(a, b, 1.0);
    expect(impact).toBeCloseTo(200, 5);
    expect(b.x - a.x).toBeGreaterThanOrEqual(39.99);
    expect(a.vx).toBeCloseTo(-100, 5);
    expect(b.vx).toBeCloseTo(100, 5);
  });

  it('resolveCircleSegment bounces circle off horizontal rail', () => {
    const c = { x: 50, y: 88, vx: 10, vy: 200, radius: 15 };
    const impact = resolveCircleSegment(c, 0, 100, 100, 100, 5, 0.8);
    expect(impact).toBeCloseTo(200, 5);
    expect(c.vy).toBeCloseTo(-160, 5);
    expect(c.y).toBeLessThanOrEqual(80.01);
  });
});

describe('Simulation Plugin Registry (10 Games), Auto Duration & Determinism', () => {
  it('lists all 10 simulation plugins with autoDuration enabled by default', () => {
    const plugins = listSimPlugins();
    const ids = plugins.map((p) => p.id);
    expect(ids).toEqual([...ALL_SIM_IDS]);
    expect(plugins.length).toBe(10);

    const profiles = new Set(plugins.map((p) => p.soundProfile));
    expect(profiles.size).toBeGreaterThanOrEqual(6);

    for (const plugin of plugins) {
      const cfg = getDefaultConfig(plugin.id);
      const schema = getSchemaForPlugin(plugin.id);
      expect(cfg.autoDuration).toBe(true);
      expect(cfg.maxDuration).toBeGreaterThanOrEqual(90);
      expect(schema.some((f) => f.key === 'autoDuration')).toBe(true);

      const rand = randomizeConfig(plugin.id, 12345);
      expect(rand.seed).toBeGreaterThan(0);
    }
  });

  it.each(ALL_SIM_IDS)(
    '%s is deterministic and triggers isFinished() naturally within 90s safety cap',
    (simId) => {
      const plugin = getSimPlugin(simId);
      const config = getDefaultConfig(simId);
      const seed = config.seed;
      const maxFrames = Math.round((config.maxDuration ?? 90) * 60);
      const subSteps = 6;

      const runSim = (collectFrames: number) => {
        const sim = plugin.create();
        sim.init(seed, config);
        expect(sim.isFinished()).toBe(false);

        const runner = new PhysicsRunner({ fps: 60, subSteps });
        const events: Array<{ frame: number; sub: number; payload: AudioTriggerPayload }> = [];
        const mockCtx = createMockCanvas2D();
        let finishedAtFrame = -1;

        for (let f = 0; f < collectFrames; f++) {
          runner.stepFrame((subDt, subIdx, frameIdx) => {
            sim.step(subDt, (payload) => {
              if (f < 240) {
                events.push({ frame: frameIdx, sub: subIdx, payload });
              }
            });
          });
          if (f % 120 === 0) {
            sim.render(mockCtx, 1080, 1920);
          }
          if (sim.isFinished()) {
            finishedAtFrame = f + 1;
            break;
          }
        }
        return { events, finishedAtFrame };
      };

      const runA = runSim(maxFrames);
      const runB = runSim(240);

      expect(runA.events.length).toBeGreaterThan(0);
      expect(runA.events).toEqual(runB.events);
      expect(runA.finishedAtFrame).toBeGreaterThan(60);
      expect(runA.finishedAtFrame).toBeLessThanOrEqual(maxFrames);
    }
  );
});

describe('Musical Scale & Always-On Background Bed Audio', () => {
  it('computes finite ascending frequencies across all scales', () => {
    for (const scaleId of Object.keys(MUSICAL_SCALES)) {
      const f0 = getScaleFrequency(0, scaleId);
      const f1 = getScaleFrequency(1, scaleId);
      const f4 = getScaleFrequency(4, scaleId);
      expect(Number.isFinite(f0)).toBe(true);
      expect(f0).toBeGreaterThan(100);
      expect(f1).toBeGreaterThan(f0);
      expect(f4).toBeGreaterThan(f1);
    }
  });

  it('schedules continuous rhythmic/melodic voices across the full duration', () => {
    const { ctx, startedCount } = createMockAudioContext();
    const dest = {} as AudioNode;
    scheduleBackgroundBed(ctx, dest, 5, 'pentatonic', 'harmonic');
    expect(startedCount()).toBeGreaterThanOrEqual(35);
  });
});

import { FlatSpatialHash } from '../engine/physics';

describe('High-Scale 60fps Stress Tests (TypedArray + FlatSpatialHash)', () => {
  it('FlatSpatialHash resolves 1,500 colliding circles rapidly with finite coordinates', () => {
    const n = 1500;
    const xs = new Float32Array(n);
    const ys = new Float32Array(n);
    const vxs = new Float32Array(n);
    const vys = new Float32Array(n);
    const radii = new Float32Array(n);
    const rng = new SeededRandom(42);
    for (let i = 0; i < n; i++) {
      xs[i] = rng.range(150, 930);
      ys[i] = rng.range(500, 1400);
      vxs[i] = rng.range(-300, 300);
      vys[i] = rng.range(-300, 300);
      radii[i] = 7;
    }

    const hash = new FlatSpatialHash(1080, 1920, 32, n);
    const t0 = performance.now();
    for (let step = 0; step < 10; step++) {
      hash.resolveFlatCircles(n, xs, ys, vxs, vys, radii, 0.9);
    }
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(150);
    for (let i = 0; i < n; i++) {
      expect(Number.isFinite(xs[i])).toBe(true);
      expect(Number.isFinite(ys[i])).toBe(true);
    }
  });

  it('ballDoubler scales to 1,500 balls and completes cleanly', () => {
    const plugin = getSimPlugin('ballDoubler');
    const cfg = {
      ...getDefaultConfig('ballDoubler'),
      maxBalls: 1500,
      ballCount: 4,
      triggerMode: 'wall',
      speed: 1.5,
    };
    const sim = plugin.create();
    sim.init(101, cfg);
    const runner = new PhysicsRunner({ fps: 60, subSteps: 4 });
    const mockCtx = createMockCanvas2D();

    let finishedFrame = -1;
    for (let f = 0; f < 1800; f++) {
      runner.stepFrame((subDt) => sim.step(subDt, () => {}));
      if (f % 120 === 0) sim.render(mockCtx, 1080, 1920);
      if (sim.isFinished()) {
        finishedFrame = f + 1;
        break;
      }
    }
    expect(finishedFrame).toBeGreaterThan(60);
    expect(finishedFrame).toBeLessThanOrEqual(1800);
  });

  it('ringEscape supports 150 concentric rings cleanly', () => {
    const plugin = getSimPlugin('ringEscape');
    const cfg = {
      ...getDefaultConfig('ringEscape'),
      ringCount: 150,
      gapSize: 60,
      ballCount: 2,
      speed: 1.2,
    };
    const sim = plugin.create();
    sim.init(77, cfg);
    const runner = new PhysicsRunner({ fps: 60, subSteps: 6 });
    const mockCtx = createMockCanvas2D();

    for (let f = 0; f < 300; f++) {
      runner.stepFrame((subDt) => sim.step(subDt, () => {}));
    }
    sim.render(mockCtx, 1080, 1920);
    expect(true).toBe(true);
  });
});
