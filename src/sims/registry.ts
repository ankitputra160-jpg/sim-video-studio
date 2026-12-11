import { SCALE_LIST } from '../engine/audio';
import { PALETTE_LIST } from '../engine/palettes';
import { BallBattleSim } from './ballBattle';
import { MarbleRaceSim } from './marbleRace';
import { RingEscapeSim } from './ringEscape';
import { ShapeMergerSim } from './shapeMerger';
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
    key: 'duration',
    label: 'Video Duration',
    type: 'range',
    category: 'visual',
    min: 5,
    max: 60,
    step: 1,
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
 * Modular plugin registry.
 * To add a new simulation:
 *   1. Create `/src/sims/myNewSim.ts` implementing `Simulation`
 *   2. Register a `SimPlugin` descriptor entry in `SIM_PLUGINS` below.
 */
export const SIM_PLUGINS: readonly SimPlugin[] = [
  {
    id: 'ringEscape',
    name: 'Ring Escape',
    tagline: 'Bouncing orbs shattering rotating neon rings with ascending notes',
    icon: '⭕',
    defaultConfig: {
      gravity: 0.75,
      bounce: 1.02,
      speed: 1.05,
      ballCount: 1,
      palette: 'neonCyber',
      scale: 'pentatonic',
      titleText: 'CAN IT ESCAPE ALL RINGS?',
      duration: 18,
      seed: 42069,
      ringCount: 10,
      gapSize: 48,
      growthRate: 0.015,
      trailLength: 24,
    },
    extraSchema: [
      {
        key: 'ringCount',
        label: 'Ring Count',
        type: 'range',
        category: 'sim',
        min: 4,
        max: 20,
        step: 1,
      },
      {
        key: 'gapSize',
        label: 'Ring Gap Angle',
        type: 'range',
        category: 'sim',
        min: 25,
        max: 90,
        step: 1,
        unit: '°',
      },
      {
        key: 'growthRate',
        label: 'Growth Per Bounce',
        type: 'range',
        category: 'sim',
        min: 0,
        max: 0.05,
        step: 0.005,
      },
      {
        key: 'trailLength',
        label: 'Motion Trail Length',
        type: 'range',
        category: 'sim',
        min: 0,
        max: 45,
        step: 1,
      },
    ],
    create: () => new RingEscapeSim(),
  },
  {
    id: 'marbleRace',
    name: 'Marble Race',
    tagline: 'Multi-marble vertical obstacle course with spinners & Plinko bumpers',
    icon: '🏁',
    defaultConfig: {
      gravity: 0.9,
      bounce: 0.78,
      speed: 1.1,
      ballCount: 8,
      palette: 'sunsetPop',
      scale: 'lydian',
      titleText: 'WHICH MARBLE WINS? 🏁',
      duration: 20,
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
      {
        key: 'spinnerCount',
        label: 'Rotating Spinners',
        type: 'range',
        category: 'sim',
        min: 0,
        max: 10,
        step: 1,
      },
      {
        key: 'showLabels',
        label: 'Show Marble Numbers',
        type: 'boolean',
        category: 'sim',
      },
    ],
    create: () => new MarbleRaceSim(),
  },
  {
    id: 'ballBattle',
    name: 'Ball Battle',
    tagline: 'Kinetic arena clash with shrinking hazard ring & power-up orbs',
    icon: '⚔️',
    defaultConfig: {
      gravity: 0.15,
      bounce: 1.0,
      speed: 1.15,
      ballCount: 6,
      palette: 'auroraMint',
      scale: 'minorPent',
      titleText: 'LAST ORB STANDING WINS ⚔️',
      duration: 20,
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
      {
        key: 'startingHp',
        label: 'Starting HP',
        type: 'range',
        category: 'sim',
        min: 50,
        max: 250,
        step: 10,
      },
      {
        key: 'shrinkArena',
        label: 'Shrinking Arena Ring',
        type: 'boolean',
        category: 'sim',
      },
      {
        key: 'powerUps',
        label: 'Spawn Power-Ups',
        type: 'boolean',
        category: 'sim',
      },
    ],
    create: () => new BallBattleSim(),
  },
  {
    id: 'shapeMerger',
    name: 'Shape Merger',
    tagline: 'Drop-and-merge physics container with chain-reaction combo chimes',
    icon: '✨',
    defaultConfig: {
      gravity: 1.0,
      bounce: 0.42,
      speed: 1.15,
      ballCount: 4,
      palette: 'candyland',
      scale: 'hirajoshi',
      titleText: 'WAIT FOR THE FINAL MERGE ✨',
      duration: 22,
      seed: 9001,
      dropRate: 1.35,
      containerWidth: 760,
      maxTier: 9,
      smartAim: true,
    },
    extraSchema: [
      {
        key: 'dropRate',
        label: 'Drop Rate',
        type: 'range',
        category: 'sim',
        min: 0.5,
        max: 2.5,
        step: 0.05,
        unit: '/s',
      },
      {
        key: 'containerWidth',
        label: 'Container Width',
        type: 'range',
        category: 'sim',
        min: 580,
        max: 900,
        step: 20,
        unit: 'px',
      },
      {
        key: 'maxTier',
        label: 'Max Evolution Tier',
        type: 'range',
        category: 'sim',
        min: 6,
        max: 10,
        step: 1,
      },
      {
        key: 'smartAim',
        label: 'Smart Combo Aim',
        type: 'boolean',
        category: 'sim',
      },
    ],
    create: () => new ShapeMergerSim(),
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
  return [...COMMON_SCHEMA, ...plugin.extraSchema];
}

export function randomizeConfig(id: string, randomSeed: number): SimConfig {
  const plugin = getSimPlugin(id);
  const base = { ...plugin.defaultConfig };
  // Simple deterministic LCG mix from randomSeed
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

  if (id === 'ringEscape') {
    base.ballCount = next() < 0.7 ? 1 : Math.floor(2 + next() * 2);
    base.ringCount = Math.floor(7 + next() * 9);
    base.gapSize = Math.floor(34 + next() * 34);
    base.growthRate = Number((next() * 0.03).toFixed(3));
  } else if (id === 'marbleRace') {
    base.ballCount = Math.floor(5 + next() * 8);
    base.spinnerCount = Math.floor(2 + next() * 6);
  } else if (id === 'ballBattle') {
    base.ballCount = Math.floor(4 + next() * 6);
    base.arenaShape = next() < 0.65 ? 'circle' : 'roundedBox';
    base.startingHp = Math.floor(7 + next() * 9) * 10;
  } else if (id === 'shapeMerger') {
    base.bounce = Number((0.28 + next() * 0.35).toFixed(2));
    base.dropRate = Number((0.95 + next() * 1.1).toFixed(2));
    base.containerWidth = Math.floor(620 + next() * 240);
  }

  return base;
}
