import { SCALE_LIST } from '../engine/audio';
import { PALETTE_LIST } from '../engine/palettes';
import { BallBattleSim } from './ballBattle';
import { BallDoublerSim } from './ballDoubler';
import { BrickBuildSim } from './brickBuild';
import { GlassShatterSim } from './glassShatter';
import { LineArenaSim } from './lineArena';
import { MarbleRaceSim } from './marbleRace';
import { PianoRainSim } from './pianoRain';
import { RingEscapeSim } from './ringEscape';
import { ShapeMergerSim } from './shapeMerger';
import { SpiralShatterSim } from './spiralShatter';
import type { ParamSchemaField, SimConfig, SimPlugin } from './types';

export const COMMON_SCHEMA: ParamSchemaField[] = [
  {
    key: 'titleText',
    label: 'Hook Title Text',
    type: 'text',
    category: 'visual',
    placeholder: 'CAN IT ESCAPE? 😱',
  },
  {
    key: 'palette',
    label: 'Color Palette',
    type: 'select',
    category: 'visual',
    options: PALETTE_LIST.map((p) => ({ value: p.id, label: p.name })),
  },
  {
    key: 'scale',
    label: 'Musical Scale',
    type: 'select',
    category: 'visual',
    options: SCALE_LIST.map((s) => ({ value: s.id, label: s.name })),
  },
  {
    key: 'autoDuration',
    label: 'Auto Duration (End with Game)',
    type: 'boolean',
    category: 'visual',
  },
  {
    key: 'duration',
    label: 'Manual Video Duration',
    type: 'range',
    category: 'visual',
    min: 5,
    max: 60,
    step: 1,
    unit: 's',
  },
  {
    key: 'maxDuration',
    label: 'Auto Safety Max Cap',
    type: 'range',
    category: 'visual',
    min: 10,
    max: 60,
    step: 5,
    unit: 's',
  },
  {
    key: 'gravity',
    label: 'Gravity',
    type: 'range',
    category: 'physics',
    min: 0,
    max: 2.0,
    step: 0.05,
    unit: 'g',
  },
  {
    key: 'bounce',
    label: 'Bounciness',
    type: 'range',
    category: 'physics',
    min: 0.3,
    max: 1.15,
    step: 0.02,
  },
  {
    key: 'speed',
    label: 'Sim Speed',
    type: 'range',
    category: 'physics',
    min: 0.4,
    max: 2.2,
    step: 0.05,
    unit: 'x',
  },
  {
    key: 'ballCount',
    label: 'Ball / Entity Count',
    type: 'range',
    category: 'physics',
    min: 1,
    max: 16,
    step: 1,
  },
];

/**
 * Modular plugin registry (10 viral 9:16 simulations).
 * To add a new simulation:
 *   1. Create `/src/sims/myNewSim.ts` implementing `Simulation`
 *   2. Register a `SimPlugin` descriptor entry in `SIM_PLUGINS` below.
 */
export const SIM_PLUGINS: readonly SimPlugin[] = [
  {
    id: 'ringEscape',
    name: 'Ring Escape',
    tagline: 'Orbs shattering rotating neon rings',
    icon: '⭕',
    soundProfile: 'harmonic',
    defaultConfig: {
      gravity: 0.75,
      bounce: 1.02,
      speed: 1.05,
      ballCount: 1,
      palette: 'neonCyber',
      scale: 'pentatonic',
      soundProfile: 'harmonic',
      titleText: 'CAN IT ESCAPE ALL RINGS?',
      duration: 18,
      autoDuration: true,
      maxDuration: 45,
      seed: 42069,
      ringCount: 10,
      gapSize: 48,
      growthRate: 0.015,
      trailLength: 24,
    },
    extraSchema: [
      { key: 'ringCount', label: 'Ring Count', type: 'range', category: 'sim', min: 4, max: 300, step: 2 },
      { key: 'gapSize', label: 'Ring Gap Angle', type: 'range', category: 'sim', min: 20, max: 95, step: 1, unit: '°' },
      { key: 'growthRate', label: 'Growth Per Bounce', type: 'range', category: 'sim', min: 0, max: 0.05, step: 0.005 },
      { key: 'trailLength', label: 'Motion Trail Length', type: 'range', category: 'sim', min: 0, max: 45, step: 1 },
    ],
    create: () => new RingEscapeSim(),
  },
  {
    id: 'marbleRace',
    name: 'Marble Race',
    tagline: 'Vertical obstacle track & spinners',
    icon: '🏁',
    soundProfile: 'asmr',
    defaultConfig: {
      gravity: 0.9,
      bounce: 0.78,
      speed: 1.1,
      ballCount: 8,
      palette: 'sunsetPop',
      scale: 'lydian',
      soundProfile: 'asmr',
      titleText: 'WHICH MARBLE WINS? 🏁',
      duration: 20,
      autoDuration: true,
      maxDuration: 45,
      seed: 1337,
      courseLength: 'medium',
      spinnerCount: 4,
      showLabels: true,
    },
    extraSchema: [
      {
        key: 'courseLength',
        label: 'Course Length',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'short', label: 'Short Sprint' },
          { value: 'medium', label: 'Medium Track' },
          { value: 'long', label: 'Marathon' },
        ],
      },
      { key: 'spinnerCount', label: 'Rotating Spinners', type: 'range', category: 'sim', min: 0, max: 10, step: 1 },
      { key: 'showLabels', label: 'Show Marble Numbers', type: 'boolean', category: 'sim' },
    ],
    create: () => new MarbleRaceSim(),
  },
  {
    id: 'ballBattle',
    name: 'Ball Battle',
    tagline: 'Kinetic arena clash with shrinking ring',
    icon: '⚔️',
    soundProfile: 'arena',
    defaultConfig: {
      gravity: 0.15,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 6,
      palette: 'auroraMint',
      scale: 'minorPent',
      soundProfile: 'arena',
      titleText: 'LAST ORB STANDING WINS ⚔️',
      duration: 20,
      autoDuration: true,
      maxDuration: 45,
      seed: 7777,
      arenaShape: 'circle',
      startingHp: 100,
      shrinkArena: true,
      powerUps: true,
    },
    extraSchema: [
      {
        key: 'arenaShape',
        label: 'Arena Shape',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'circle', label: 'Circle Arena' },
          { value: 'roundedBox', label: 'Rounded Box' },
        ],
      },
      { key: 'startingHp', label: 'Starting HP', type: 'range', category: 'sim', min: 50, max: 250, step: 10 },
      { key: 'shrinkArena', label: 'Shrinking Arena Ring', type: 'boolean', category: 'sim' },
      { key: 'powerUps', label: 'Spawn Power-Ups', type: 'boolean', category: 'sim' },
    ],
    create: () => new BallBattleSim(),
  },
  {
    id: 'shapeMerger',
    name: 'Shape Merger',
    tagline: 'Drop-and-merge combo container',
    icon: '✨',
    soundProfile: 'bubble',
    defaultConfig: {
      gravity: 1.0,
      bounce: 0.42,
      speed: 1.15,
      ballCount: 4,
      palette: 'candyland',
      scale: 'hirajoshi',
      soundProfile: 'bubble',
      titleText: 'WAIT FOR THE FINAL MERGE ✨',
      duration: 22,
      autoDuration: true,
      maxDuration: 45,
      seed: 9001,
      dropRate: 1.35,
      containerWidth: 760,
      maxTier: 9,
      smartAim: true,
    },
    extraSchema: [
      { key: 'dropRate', label: 'Drop Rate', type: 'range', category: 'sim', min: 0.5, max: 2.5, step: 0.05, unit: '/s' },
      { key: 'containerWidth', label: 'Container Width', type: 'range', category: 'sim', min: 580, max: 900, step: 20, unit: 'px' },
      { key: 'maxTier', label: 'Max Evolution Tier', type: 'range', category: 'sim', min: 6, max: 10, step: 1 },
      { key: 'smartAim', label: 'Smart Combo Aim', type: 'boolean', category: 'sim' },
    ],
    create: () => new ShapeMergerSim(),
  },
  {
    id: 'pianoRain',
    name: 'Piano Rain',
    tagline: 'Falling orbs playing neon piano keys',
    icon: '🎹',
    soundProfile: 'piano',
    defaultConfig: {
      gravity: 0.85,
      bounce: 0.88,
      speed: 1.05,
      ballCount: 3,
      palette: 'neonCyber',
      scale: 'lydian',
      soundProfile: 'piano',
      titleText: 'LISTEN TO THIS MELODY 🎹',
      duration: 18,
      autoDuration: true,
      maxDuration: 45,
      seed: 5511,
      keyCount: 10,
      pegRows: 3,
      dropRate: 2.8,
      trailLength: 18,
    },
    extraSchema: [
      { key: 'keyCount', label: 'Piano Keys', type: 'range', category: 'sim', min: 6, max: 18, step: 1 },
      { key: 'pegRows', label: 'Deflector Peg Rows', type: 'range', category: 'sim', min: 0, max: 5, step: 1 },
      { key: 'dropRate', label: 'Drop Rate', type: 'range', category: 'sim', min: 1.0, max: 6.0, step: 0.2, unit: '/s' },
      { key: 'trailLength', label: 'Trail Length', type: 'range', category: 'sim', min: 0, max: 35, step: 1 },
    ],
    create: () => new PianoRainSim(),
  },
  {
    id: 'glassShatter',
    name: 'Glass Shatter',
    tagline: 'Heavy orb smashing crystal layers',
    icon: '💎',
    soundProfile: 'glass',
    defaultConfig: {
      gravity: 0.95,
      bounce: 0.92,
      speed: 1.15,
      ballCount: 2,
      palette: 'auroraMint',
      scale: 'pentatonic',
      soundProfile: 'glass',
      titleText: 'CAN IT BREAK ALL GLASS? 💎',
      duration: 16,
      autoDuration: true,
      maxDuration: 45,
      seed: 2026,
      layerCount: 14,
      paneStrength: 2,
      shardCount: 14,
      orbSize: 24,
    },
    extraSchema: [
      { key: 'layerCount', label: 'Glass Layers', type: 'range', category: 'sim', min: 4, max: 36, step: 1 },
      { key: 'paneStrength', label: 'Hits Per Layer', type: 'range', category: 'sim', min: 1, max: 5, step: 1 },
      { key: 'shardCount', label: 'Shards Per Break', type: 'range', category: 'sim', min: 6, max: 24, step: 2 },
      { key: 'orbSize', label: 'Orb Radius', type: 'range', category: 'sim', min: 16, max: 36, step: 1, unit: 'px' },
    ],
    create: () => new GlassShatterSim(),
  },
  {
    id: 'lineArena',
    name: 'Line Arena',
    tagline: 'Neon light-cycles dodging laser trails',
    icon: '⚡',
    soundProfile: 'arena',
    defaultConfig: {
      gravity: 0,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 6,
      palette: 'neonCyber',
      scale: 'minorPent',
      soundProfile: 'arena',
      titleText: 'WHO SURVIVES THE TRAILS? ⚡',
      duration: 18,
      autoDuration: true,
      maxDuration: 45,
      seed: 8080,
      turnAgility: 3.6,
      trailDuration: 5.5,
      arenaShape: 'box',
      allowWrap: false,
    },
    extraSchema: [
      { key: 'turnAgility', label: 'Turn Agility', type: 'range', category: 'sim', min: 1.5, max: 6.5, step: 0.25 },
      { key: 'trailDuration', label: 'Trail Duration', type: 'range', category: 'sim', min: 1.5, max: 12.0, step: 0.5, unit: 's' },
      {
        key: 'arenaShape',
        label: 'Arena Shape',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'box', label: 'Neon Box' },
          { value: 'circle', label: 'Circle Arena' },
        ],
      },
      { key: 'allowWrap', label: 'Portal Edge Wrap', type: 'boolean', category: 'sim' },
    ],
    create: () => new LineArenaSim(),
  },
  {
    id: 'ballDoubler',
    name: 'Ball Doubler',
    tagline: 'Balls multiply 1→2→4→8 on gate hits',
    icon: '🔮',
    soundProfile: 'bubble',
    defaultConfig: {
      gravity: 0.72,
      bounce: 0.98,
      speed: 1.1,
      ballCount: 1,
      palette: 'candyland',
      scale: 'pentatonic',
      soundProfile: 'bubble',
      titleText: 'EVERY HIT DOUBLES THE BALLS 🔮',
      duration: 18,
      autoDuration: true,
      maxDuration: 45,
      seed: 31415,
      maxBalls: 48,
      triggerMode: 'gate',
      gateSpeed: 1.2,
      ballSize: 17,
    },
    extraSchema: [
      { key: 'maxBalls', label: 'Max Swarm Count', type: 'range', category: 'sim', min: 16, max: 2000, step: 16 },
      {
        key: 'triggerMode',
        label: 'Multiply Trigger',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'gate', label: 'Rotating Multiplier Gate' },
          { value: 'wall', label: 'Any Wall Bounce' },
        ],
      },
      { key: 'gateSpeed', label: 'Gate Rotation Speed', type: 'range', category: 'sim', min: 0.2, max: 3.0, step: 0.1 },
      { key: 'ballSize', label: 'Ball Radius', type: 'range', category: 'sim', min: 4, max: 26, step: 1, unit: 'px' },
    ],
    create: () => new BallDoublerSim(),
  },
  {
    id: 'spiralShatter',
    name: 'Spiral Shatter',
    tagline: 'Orbs carving out a rotating neon spiral',
    icon: '🌀',
    soundProfile: 'spiral',
    defaultConfig: {
      gravity: 0.45,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 2,
      palette: 'obsidianGold',
      scale: 'hirajoshi',
      soundProfile: 'spiral',
      titleText: 'WATCH IT CARVE THE SPIRAL 🌀',
      duration: 18,
      autoDuration: true,
      maxDuration: 45,
      seed: 6420,
      spiralTurns: 3.8,
      segmentHealth: 1,
      rotSpeed: 0.9,
      carveRadius: 18,
    },
    extraSchema: [
      { key: 'spiralTurns', label: 'Spiral Turns', type: 'range', category: 'sim', min: 2.0, max: 8.0, step: 0.2 },
      { key: 'segmentHealth', label: 'Segment Strength', type: 'range', category: 'sim', min: 1, max: 3, step: 1 },
      { key: 'rotSpeed', label: 'Spiral Spin Speed', type: 'range', category: 'sim', min: 0.1, max: 2.5, step: 0.1 },
      { key: 'carveRadius', label: 'Orb Radius', type: 'range', category: 'sim', min: 12, max: 28, step: 1, unit: 'px' },
    ],
    create: () => new SpiralShatterSim(),
  },
  {
    id: 'brickBuild',
    name: 'Brick Build',
    tagline: 'Rhythmic ASMR symmetrical pattern builder',
    icon: '🧱',
    soundProfile: 'asmr',
    defaultConfig: {
      gravity: 0.8,
      bounce: 0.7,
      speed: 1.15,
      ballCount: 4,
      palette: 'sunsetPop',
      scale: 'pentatonic',
      soundProfile: 'asmr',
      titleText: 'SATISFYING ASMR BUILD 🧱',
      duration: 16,
      autoDuration: true,
      maxDuration: 45,
      seed: 9988,
      patternType: 'mandala',
      gridDensity: 9,
      buildSpeed: 1.25,
      mirrorSymmetry: true,
    },
    extraSchema: [
      {
        key: 'patternType',
        label: 'Build Pattern',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'mandala', label: 'Neon Mandala' },
          { value: 'diamond', label: 'Cyber Diamond' },
          { value: 'tower', label: 'Stepped Pyramid' },
          { value: 'spiralGrid', label: 'Vortex Mosaic' },
        ],
      },
      { key: 'gridDensity', label: 'Grid Density', type: 'range', category: 'sim', min: 6, max: 20, step: 1 },
      { key: 'buildSpeed', label: 'Snap Tempo', type: 'range', category: 'sim', min: 0.5, max: 3.0, step: 0.1, unit: 'x' },
      { key: 'mirrorSymmetry', label: 'Dual Side Dispensers', type: 'boolean', category: 'sim' },
    ],
    create: () => new BrickBuildSim(),
  },
];

export function listSimPlugins(): readonly SimPlugin[] {
  return SIM_PLUGINS;
}

export function getSimPlugin(id: string): SimPlugin {
  return SIM_PLUGINS.find((p) => p.id === id) ?? SIM_PLUGINS[0];
}

export function getDefaultConfig(id: string): SimConfig {
  return { ...getSimPlugin(id).defaultConfig };
}

export function getSchemaForPlugin(id: string): ParamSchemaField[] {
  const plugin = getSimPlugin(id);
  const common = COMMON_SCHEMA.map((field) => {
    if (field.key !== 'ballCount') return field;
    if (id === 'ballBattle' || id === 'marbleRace') {
      return { ...field, min: 2, max: 200, step: 1 };
    }
    if (id === 'lineArena') {
      return { ...field, min: 2, max: 24, step: 1 };
    }
    if (id === 'pianoRain') {
      return { ...field, min: 1, max: 20, step: 1 };
    }
    return field;
  });
  return [...common, ...plugin.extraSchema];
}

export function randomizeConfig(id: string, randomSeed: number): SimConfig {
  const plugin = getSimPlugin(id);
  const base = { ...plugin.defaultConfig };
  let s = (randomSeed >>> 0) || 1;
  const next = (): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  base.seed = Math.floor(next() * 999999) + 1;
  base.palette = PALETTE_LIST[Math.floor(next() * PALETTE_LIST.length)].id;
  base.scale = SCALE_LIST[Math.floor(next() * SCALE_LIST.length)].id;
  base.speed = Number((0.85 + next() * 0.65).toFixed(2));
  base.gravity = Number(
    (id === 'ballBattle' ? next() * 0.45 : 0.6 + next() * 0.7).toFixed(2)
  );
  base.bounce = Number((0.65 + next() * 0.42).toFixed(2));

  switch (id) {
    case 'ringEscape':
      base.ballCount = next() < 0.7 ? 1 : Math.floor(2 + next() * 2);
      base.ringCount = Math.floor(7 + next() * 9);
      base.gapSize = Math.floor(34 + next() * 34);
      base.growthRate = Number((next() * 0.03).toFixed(3));
      break;
    case 'marbleRace':
      base.ballCount = Math.floor(5 + next() * 8);
      base.spinnerCount = Math.floor(2 + next() * 6);
      break;
    case 'ballBattle':
      base.ballCount = Math.floor(4 + next() * 6);
      base.arenaShape = next() < 0.65 ? 'circle' : 'roundedBox';
      base.startingHp = Math.floor(7 + next() * 9) * 10;
      break;
    case 'shapeMerger':
      base.bounce = Number((0.28 + next() * 0.35).toFixed(2));
      base.dropRate = Number((0.95 + next() * 1.1).toFixed(2));
      base.containerWidth = Math.floor(620 + next() * 240);
      break;
    case 'pianoRain':
      base.ballCount = Math.floor(2 + next() * 4);
      base.keyCount = Math.floor(7 + next() * 7);
      base.pegRows = Math.floor(1 + next() * 4);
      base.dropRate = Number((1.8 + next() * 2.8).toFixed(1));
      break;
    case 'glassShatter':
      base.ballCount = next() < 0.6 ? 1 : Math.floor(2 + next() * 2);
      base.layerCount = Math.floor(10 + next() * 10);
      base.paneStrength = Math.floor(1 + next() * 2.5);
      base.orbSize = Math.floor(18 + next() * 12);
      break;
    case 'lineArena':
      base.ballCount = Math.floor(4 + next() * 6);
      base.turnAgility = Number((2.5 + next() * 3.0).toFixed(2));
      base.arenaShape = next() < 0.6 ? 'box' : 'circle';
      base.allowWrap = next() < 0.35;
      break;
    case 'ballDoubler':
      base.ballCount = next() < 0.75 ? 1 : 2;
      base.triggerMode = next() < 0.75 ? 'gate' : 'wall';
      base.gateSpeed = Number((0.6 + next() * 1.6).toFixed(1));
      base.maxBalls = [32, 64, 128, 256, 512][Math.floor(next() * 5)];
      break;
    case 'spiralShatter':
      base.ballCount = Math.floor(1 + next() * 4);
      base.spiralTurns = Number((2.8 + next() * 2.2).toFixed(1));
      base.rotSpeed = Number((0.4 + next() * 1.4).toFixed(1));
      base.segmentHealth = next() < 0.7 ? 1 : 2;
      break;
    case 'brickBuild': {
      const patterns = ['mandala', 'diamond', 'tower', 'spiralGrid'];
      base.patternType = patterns[Math.floor(next() * patterns.length)];
      base.gridDensity = Math.floor(7 + next() * 6);
      base.buildSpeed = Number((0.9 + next() * 1.1).toFixed(1));
      break;
    }
  }

  return base;
}
