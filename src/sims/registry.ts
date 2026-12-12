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
    placeholder: 'It only sounds right outside',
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
    max: 180,
    step: 1,
    unit: 's',
  },
  {
    key: 'maxDuration',
    label: 'Auto Safety Max Cap',
    type: 'range',
    category: 'visual',
    min: 15,
    max: 180,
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
    label: 'Ball / Contender Count',
    type: 'range',
    category: 'physics',
    min: 1,
    max: 16,
    step: 1,
  },
];

export const SIM_PLUGINS: readonly SimPlugin[] = [
  {
    id: 'ringEscape',
    name: 'Muffled Escape',
    tagline: 'Vinyl-groove rings with MUFFLED ↔ CLEAR audio filter',
    icon: '⭕',
    soundProfile: 'harmonic',
    defaultConfig: {
      gravity: 0.72,
      bounce: 1.0,
      speed: 1.05,
      ballCount: 1,
      palette: 'sunsetPop',
      scale: 'pentatonic',
      soundProfile: 'harmonic',
      titleText: 'It only sounds right outside',
      duration: 24,
      autoDuration: true,
      maxDuration: 90,
      seed: 42069,
      ringCount: 300,
      gapSize: 54,
      growthRate: 0.008,
      trailLength: 18,
    },
    extraSchema: [
      { key: 'ringCount', label: 'Vinyl Ring Layers', type: 'range', category: 'sim', min: 12, max: 1500, step: 12 },
      { key: 'gapSize', label: 'Gap Opening', type: 'range', category: 'sim', min: 24, max: 96, step: 2, unit: '°' },
      { key: 'growthRate', label: 'Growth Per Bounce', type: 'range', category: 'sim', min: 0, max: 0.05, step: 0.004 },
      { key: 'trailLength', label: 'Comet Tail Length', type: 'range', category: 'sim', min: 0, max: 24, step: 1 },
    ],
    create: () => new RingEscapeSim(),
  },
  {
    id: 'marbleRace',
    name: 'Marble Race',
    tagline: '3D-shaded wood/neon chute with spinning obstacles',
    icon: '🏁',
    soundProfile: 'asmr',
    defaultConfig: {
      gravity: 0.92,
      bounce: 0.72,
      speed: 1.15,
      ballCount: 6,
      palette: 'sunsetPop',
      scale: 'lydian',
      soundProfile: 'asmr',
      titleText: 'Marble Race',
      duration: 22,
      autoDuration: true,
      maxDuration: 90,
      seed: 1337,
      trackTheme: 'wood',
      ballSize: 25,
    },
    extraSchema: [
      {
        key: 'trackTheme',
        label: 'Track Theme',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'wood', label: 'Sunlit Wood Chute' },
          { value: 'neon', label: 'Neon Cyber Track' },
          { value: 'pastel', label: 'Candy Pastel Track' },
        ],
      },
      { key: 'ballSize', label: 'Marble Size', type: 'range', category: 'sim', min: 14, max: 34, step: 1, unit: 'px' },
    ],
    create: () => new MarbleRaceSim(),
  },
  {
    id: 'ballBattle',
    name: 'Last Orb Standing',
    tagline: 'Flag knockout circuit + 200-orb brawl arena',
    icon: '⚔️',
    soundProfile: 'arena',
    defaultConfig: {
      gravity: 0.15,
      bounce: 1.0,
      speed: 1.1,
      ballCount: 8,
      palette: 'neonCyber',
      scale: 'minorPent',
      soundProfile: 'arena',
      titleText: 'LAST ORB STANDING',
      duration: 24,
      autoDuration: true,
      maxDuration: 90,
      seed: 7777,
      trackShape: 'circuit',
      orbHp: 6,
      ballSize: 29,
    },
    extraSchema: [
      {
        key: 'trackShape',
        label: 'Track / Arena Mode',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'circuit', label: 'Circuit Track (Flags)' },
          { value: 'ring', label: 'Oval Ring Track (Flags)' },
          { value: 'diamond', label: 'Diamond Track (Flags)' },
          { value: 'clover', label: 'Clover Track (Flags)' },
          { value: 'arena', label: 'Classic Brawl Arena' },
        ],
      },
      { key: 'orbHp', label: 'Brawl Arena HP', type: 'range', category: 'sim', min: 2, max: 24, step: 1 },
      { key: 'ballSize', label: 'Orb Size', type: 'range', category: 'sim', min: 18, max: 42, step: 1, unit: 'px' },
    ],
    create: () => new BallBattleSim(),
  },
  {
    id: 'shapeMerger',
    name: 'Shape Merger',
    tagline: 'Spinning crusher paddles & multiplying bead chamber',
    icon: '✨',
    soundProfile: 'bubble',
    defaultConfig: {
      gravity: 0.85,
      bounce: 0.65,
      speed: 1.1,
      ballCount: 8,
      palette: 'candyland',
      scale: 'hirajoshi',
      soundProfile: 'bubble',
      titleText: 'CAN THE CHAMBER HOLD?',
      duration: 22,
      autoDuration: true,
      maxDuration: 90,
      seed: 9001,
      mergerMode: 'crusher',
      maxBalls: 650,
      crushPieces: 3,
    },
    extraSchema: [
      {
        key: 'mergerMode',
        label: 'Simulation Mode',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'crusher', label: 'Crusher Paddles (Burst)' },
          { value: 'dropMerge', label: '2048 Polygon Merge' },
        ],
      },
      { key: 'maxBalls', label: 'Burst Sphere Target', type: 'range', category: 'sim', min: 180, max: 1300, step: 50 },
      { key: 'crushPieces', label: 'Pieces Per Crush', type: 'range', category: 'sim', min: 2, max: 5, step: 1 },
    ],
    create: () => new ShapeMergerSim(),
  },
  {
    id: 'pianoRain',
    name: 'Piano Rain',
    tagline: '3D piano keys, synced classical songs & animated hands',
    icon: '🎹',
    soundProfile: 'piano',
    defaultConfig: {
      gravity: 0.85,
      bounce: 0.88,
      speed: 1.0,
      ballCount: 2,
      palette: 'neonCyber',
      scale: 'lydian',
      soundProfile: 'piano',
      titleText: '',
      duration: 20,
      autoDuration: true,
      maxDuration: 90,
      seed: 5511,
      song: 'carol',
      showHands: true,
    },
    extraSchema: [
      {
        key: 'song',
        label: 'Built-in Piece',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'carol', label: 'Carol of the Bells' },
          { value: 'furelise', label: 'Für Elise (Beethoven)' },
          { value: 'moonlight', label: 'Moonlight Sonata' },
        ],
      },
      { key: 'showHands', label: 'Animated Piano Hands', type: 'boolean', category: 'sim' },
    ],
    create: () => new PianoRainSim(),
  },
  {
    id: 'glassShatter',
    name: 'Glass Gauntlet',
    tagline: 'Shrinking sweeper corridor vs 2048 glass blocks',
    icon: '💎',
    soundProfile: 'glass',
    defaultConfig: {
      gravity: 0.9,
      bounce: 0.95,
      speed: 1.1,
      ballCount: 1,
      palette: 'auroraMint',
      scale: 'pentatonic',
      soundProfile: 'glass',
      titleText: 'CAN IT REACH 2048?',
      duration: 24,
      autoDuration: true,
      maxDuration: 90,
      seed: 2026,
      layerCount: 9,
      numberRule: 'doubling',
      endingMode: 'escapes',
      ballSize: 19,
    },
    extraSchema: [
      { key: 'layerCount', label: 'Glass Wedge Blocks', type: 'range', category: 'sim', min: 4, max: 12, step: 1 },
      {
        key: 'numberRule',
        label: 'Number Rule',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'doubling', label: 'Powers of 2 (→ 2048)' },
          { value: 'escalating', label: 'Escalating (+35 each)' },
        ],
      },
      {
        key: 'endingMode',
        label: 'Ending Style',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'escapes', label: 'Escapes Through EXIT' },
          { value: 'pinned', label: 'Pinned by Sweeper Wall' },
          { value: 'random', label: 'Surprise (Seeded)' },
        ],
      },
      { key: 'ballSize', label: 'Orb Size', type: 'range', category: 'sim', min: 12, max: 26, step: 1, unit: 'px' },
    ],
    create: () => new GlassShatterSim(),
  },
  {
    id: 'lineArena',
    name: 'Line Arena',
    tagline: 'Country flags fanning & stealing laser territory lines',
    icon: '⚡',
    soundProfile: 'arena',
    defaultConfig: {
      gravity: 0.2,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 4,
      palette: 'neonCyber',
      scale: 'minorPent',
      soundProfile: 'arena',
      titleText: 'WHICH FLAG SURVIVES?',
      duration: 24,
      autoDuration: true,
      maxDuration: 90,
      seed: 8080,
    },
    extraSchema: [],
    create: () => new LineArenaSim(),
  },
  {
    id: 'ballDoubler',
    name: 'Neon Doubler',
    tagline: 'Geometric bounce ribbons & 2,000-ball swarm',
    icon: '🔮',
    soundProfile: 'bubble',
    defaultConfig: {
      gravity: 0.55,
      bounce: 0.98,
      speed: 1.15,
      ballCount: 1,
      palette: 'neonCyber',
      scale: 'pentatonic',
      soundProfile: 'bubble',
      titleText: 'Will they all hit the same point?',
      duration: 20,
      autoDuration: true,
      maxDuration: 90,
      seed: 31415,
      arenaShape: 'ellipse',
      maxBalls: 96,
      triggerMode: 'gate',
      gateSpeed: 1.2,
      ballSize: 14,
    },
    extraSchema: [
      {
        key: 'arenaShape',
        label: 'Arena Shape',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'ellipse', label: 'Tall Ellipse Focus' },
          { value: 'circle', label: 'Circular Ring' },
        ],
      },
      { key: 'maxBalls', label: 'Max Swarm Count', type: 'range', category: 'sim', min: 16, max: 2000, step: 16 },
      {
        key: 'triggerMode',
        label: 'Multiply Trigger',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'gate', label: 'Focal Rings + Gate' },
          { value: 'wall', label: 'Every Wall Bounce' },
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
    tagline: '6 geometric shapes carving a stained-glass spiral',
    icon: '🌀',
    soundProfile: 'spiral',
    defaultConfig: {
      gravity: 0.45,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 1,
      palette: 'auroraMint',
      scale: 'hirajoshi',
      soundProfile: 'spiral',
      titleText: 'Which shape reaches the center?',
      duration: 24,
      autoDuration: true,
      maxDuration: 90,
      seed: 6420,
      spiralTurns: 5,
      spiralRegrow: 'regrow',
    },
    extraSchema: [
      { key: 'spiralTurns', label: 'Spiral Turns', type: 'range', category: 'sim', min: 3, max: 7, step: 1 },
      {
        key: 'spiralRegrow',
        label: 'Between Attempts',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'regrow', label: 'Regrow Glass Each Shape' },
          { value: 'persistent', label: 'Keep Shattered Progress' },
        ],
      },
    ],
    create: () => new SpiralShatterSim(),
  },
  {
    id: 'brickBuild',
    name: 'Brick Build',
    tagline: 'Isometric 3D LEGO car & craft ASMR speed-build',
    icon: '🧱',
    soundProfile: 'asmr',
    defaultConfig: {
      gravity: 0.8,
      bounce: 0.7,
      speed: 1.15,
      ballCount: 1,
      palette: 'sunsetPop',
      scale: 'pentatonic',
      soundProfile: 'asmr',
      titleText: '',
      duration: 16,
      autoDuration: true,
      maxDuration: 90,
      seed: 9988,
      buildPattern: 'car',
      brickScheme: 'navy',
    },
    extraSchema: [
      {
        key: 'buildPattern',
        label: '3D Model Blueprint',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'car', label: 'Sports Coupe Car' },
          { value: 'spaceship', label: 'Starfighter Craft' },
          { value: 'mech', label: 'Voxel Robot Mech' },
        ],
      },
      {
        key: 'brickScheme',
        label: 'Studio Color Scheme',
        type: 'select',
        category: 'sim',
        options: [
          { value: 'navy', label: 'Midnight Navy & Silver' },
          { value: 'crimson', label: 'Racing Crimson' },
          { value: 'teal', label: 'Ocean Teal & Orange' },
          { value: 'gold', label: 'Obsidian & Gold' },
        ],
      },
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
      return { ...field, min: 2, max: 12, step: 1 };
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
  base.speed = Number((0.9 + next() * 0.55).toFixed(2));
  base.gravity = Number((id === 'ballBattle' ? next() * 0.4 : 0.55 + next() * 0.7).toFixed(2));
  base.bounce = Number((0.7 + next() * 0.35).toFixed(2));

  switch (id) {
    case 'ringEscape':
      base.ringCount = [120, 300, 600, 900, 1200][Math.floor(next() * 5)];
      base.gapSize = Math.floor(42 + next() * 34);
      break;
    case 'marbleRace': {
      base.ballCount = Math.floor(4 + next() * 7);
      const themes = ['wood', 'neon', 'pastel'];
      base.trackTheme = themes[Math.floor(next() * themes.length)];
      break;
    }
    case 'ballBattle': {
      base.ballCount = Math.floor(4 + next() * 7);
      const shapes = ['circuit', 'ring', 'diamond', 'clover'];
      base.trackShape = shapes[Math.floor(next() * shapes.length)];
      break;
    }
    case 'shapeMerger':
      base.mergerMode = next() < 0.75 ? 'crusher' : 'dropMerge';
      base.maxBalls = [350, 550, 750, 1000][Math.floor(next() * 4)];
      break;
    case 'pianoRain': {
      const songs = ['carol', 'furelise', 'moonlight'];
      base.song = songs[Math.floor(next() * songs.length)];
      base.showHands = next() < 0.85;
      break;
    }
    case 'glassShatter':
      base.layerCount = Math.floor(6 + next() * 6);
      base.endingMode = next() < 0.75 ? 'escapes' : 'pinned';
      break;
    case 'lineArena':
      base.ballCount = Math.floor(3 + next() * 5);
      break;
    case 'ballDoubler':
      base.arenaShape = next() < 0.65 ? 'ellipse' : 'circle';
      base.maxBalls = [48, 96, 160, 320, 640][Math.floor(next() * 5)];
      break;
    case 'spiralShatter':
      base.spiralTurns = Math.floor(4 + next() * 3);
      base.spiralRegrow = next() < 0.75 ? 'regrow' : 'persistent';
      break;
    case 'brickBuild': {
      const models = ['car', 'spaceship', 'mech'];
      const schemes = ['navy', 'crimson', 'teal', 'gold'];
      base.buildPattern = models[Math.floor(next() * models.length)];
      base.brickScheme = schemes[Math.floor(next() * schemes.length)];
      break;
    }
  }

  return base;
}
