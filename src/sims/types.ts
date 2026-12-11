export type SoundProfile =
  | 'harmonic'
  | 'glass'
  | 'arena'
  | 'bubble'
  | 'asmr'
  | 'piano'
  | 'spiral'
  | 'muffle';

export type AudioEventType =
  | 'bounce'
  | 'ringBreak'
  | 'escape'
  | 'bumper'
  | 'finish'
  | 'clash'
  | 'eliminate'
  | 'merge'
  | 'drop'
  | 'combo'
  | 'win'
  | 'shatter'
  | 'snap'
  | 'piano'
  | 'double'
  | 'spiral'
  | 'muffle';

export interface AudioTriggerPayload {
  type: AudioEventType;
  /** Normalized impact energy in [0, 1] */
  intensity?: number;
  /** Musical scale step index (can ascend with combos/bounces) */
  noteIndex?: number;
  /** Stereo pan in [-1, 1] */
  pan?: number;
  /** Optional pitch shift in semitones */
  detune?: number;
  /** Optional exact frequency in Hz (e.g. exact MIDI note for Piano Rain) */
  customFreq?: number;
  /** Optional note duration in seconds */
  durationSec?: number;
  /** Dynamic low-pass muffle toggle (for Muffled Escape) */
  muffled?: boolean;
  /** Optional override for sound synthesis profile */
  profile?: SoundProfile;
}

export type AudioTriggerFn = (event: AudioTriggerPayload) => void;

export interface SimConfig {
  gravity: number;
  bounce: number;
  speed: number;
  ballCount: number;
  palette: string;
  titleText: string;
  duration: number;
  autoDuration: boolean;
  maxDuration: number;
  seed: number;
  scale?: string;
  soundProfile?: SoundProfile;
  [key: string]: number | string | boolean | undefined;
}

export interface Simulation {
  readonly id: string;
  init(seed: number, config: SimConfig): void;
  step(dt: number, audioTrigger: AudioTriggerFn): void;
  render(ctx: CanvasRenderingContext2D, width: number, height: number): void;
  /** Returns true once the simulation reaches its natural finale + outro hold */
  isFinished(): boolean;
}

export type ParamFieldType = 'range' | 'select' | 'boolean' | 'text';

export interface ParamSelectOption {
  value: string;
  label: string;
}

export interface ParamSchemaField {
  key: string;
  label: string;
  type: ParamFieldType;
  category: 'physics' | 'visual' | 'sim';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: ParamSelectOption[];
  placeholder?: string;
}

export interface SimPlugin {
  id: string;
  name: string;
  tagline: string;
  icon: string;
  soundProfile: SoundProfile;
  defaultConfig: SimConfig;
  extraSchema: ParamSchemaField[];
  create: () => Simulation;
}
