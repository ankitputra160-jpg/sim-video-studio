import type { AudioTriggerPayload, SoundProfile } from '../sims/types';
import { clamp } from './physics';

export interface MusicalScale {
  id: string;
  name: string;
  semitones: readonly number[];
  rootMidi: number;
}

export const MUSICAL_SCALES: Record<string, MusicalScale> = {
  pentatonic: {
    id: 'pentatonic',
    name: 'Major Pentatonic',
    semitones: [0, 2, 4, 7, 9],
    rootMidi: 60,
  },
  lydian: {
    id: 'lydian',
    name: 'Dreamy Lydian',
    semitones: [0, 2, 4, 6, 7, 9, 11],
    rootMidi: 60,
  },
  minorPent: {
    id: 'minorPent',
    name: 'Minor Pentatonic',
    semitones: [0, 3, 5, 7, 10],
    rootMidi: 57,
  },
  hirajoshi: {
    id: 'hirajoshi',
    name: 'Hirajoshi Zen',
    semitones: [0, 2, 3, 7, 8],
    rootMidi: 62,
  },
  chromatic: {
    id: 'chromatic',
    name: 'Chromatic Climb',
    semitones: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    rootMidi: 60,
  },
};

export const SCALE_LIST: MusicalScale[] = Object.values(MUSICAL_SCALES);

const BG_STEP_INTERVAL = 0.25;
const BG_ARP_PATTERN = [0, 2, 4, 3, 5, 4, 2, 1];
const MAX_LIVE_VOICES = 12;
const MIN_LIVE_TRIGGER_SPACING = 0.025; // 25ms throttle on mobile

const noiseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const existing = noiseBufferCache.get(ctx);
  if (existing) return existing;
  const sampleRate = ctx.sampleRate || 48000;
  const length = Math.floor(sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let s = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    data[i] = s / 2147483648 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

export function getScaleFrequency(
  noteIndex: number,
  scaleId = 'pentatonic',
  detuneSemitones = 0
): number {
  const scale = MUSICAL_SCALES[scaleId] ?? MUSICAL_SCALES.pentatonic;
  const len = scale.semitones.length;
  const wrapped = Math.abs(Math.floor(noteIndex)) % (len * 3);
  const octave = Math.floor(wrapped / len);
  const degree = wrapped % len;
  const midi = scale.rootMidi + octave * 12 + scale.semitones[degree] + detuneSemitones;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Broadcast-loud master bus: 100% default volume with makeup gain + soft limiter.
 */
export function createMasterBus(ctx: BaseAudioContext, volume = 1.0): AudioNode {
  const makeup = ctx.createGain();
  makeup.gain.value = 1.65;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -11;
  compressor.knee.value = 8;
  compressor.ratio.value = 10;
  compressor.attack.value = 0.002;
  compressor.release.value = 0.09;

  const masterGain = ctx.createGain();
  masterGain.gain.value = clamp(volume, 0, 1);

  makeup.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);
  return makeup;
}

function connectWithPan(
  ctx: BaseAudioContext,
  node: AudioNode,
  destination: AudioNode,
  pan?: number
): void {
  if (typeof pan === 'number' && typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -0.9, 0.9);
    node.connect(panner);
    panner.connect(destination);
  } else {
    node.connect(destination);
  }
}

export function scheduleBackgroundStep(
  ctx: BaseAudioContext,
  destination: AudioNode,
  time: number,
  stepIndex: number,
  scaleId = 'pentatonic',
  profile: SoundProfile = 'harmonic'
): void {
  const t = Math.max(0, time);
  const barPos = stepIndex % 8;

  if (barPos === 0 || barPos === 3 || barPos === 4 || barPos === 6) {
    const bassRoot = profile === 'arena' ? -24 : -19;
    const bassDeg = barPos === 4 ? 2 : barPos === 6 ? 1 : 0;
    const bassFreq = getScaleFrequency(bassDeg, scaleId, bassRoot);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = profile === 'arena' ? 'triangle' : 'sine';
    sub.frequency.setValueAtTime(bassFreq, t);

    const bassPeak = profile === 'asmr' ? 0.12 : 0.19;
    subGain.gain.setValueAtTime(0.0001, t);
    subGain.gain.linearRampToValueAtTime(bassPeak, t + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);

    sub.connect(subGain);
    subGain.connect(destination);
    sub.start(t);
    sub.stop(t + 0.36);
  }

  const deg = BG_ARP_PATTERN[barPos];
  const arpOffset = profile === 'bubble' ? 12 : 0;
  const arpFreq = getScaleFrequency(deg, scaleId, arpOffset);

  const arp = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const arpGain = ctx.createGain();

  arp.type = profile === 'glass' || profile === 'spiral' ? 'sine' : 'triangle';
  arp.frequency.setValueAtTime(arpFreq, t);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(profile === 'asmr' ? 1200 : profile === 'harmonic' ? 4800 : 2200, t);

  const arpPeak = profile === 'asmr' ? 0.065 : 0.095;
  arpGain.gain.setValueAtTime(0.0001, t);
  arpGain.gain.linearRampToValueAtTime(arpPeak, t + 0.015);
  arpGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

  arp.connect(filter);
  filter.connect(arpGain);
  connectWithPan(ctx, arpGain, destination, ((barPos % 4) - 1.5) * 0.18);

  arp.start(t);
  arp.stop(t + 0.26);

  if (stepIndex % 2 === 1) {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = profile === 'asmr' ? 4200 : 5800;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(profile === 'arena' ? 0.065 : 0.045, t + 0.002);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(destination);
    noise.start(t);
    noise.stop(t + 0.04);
  }
}

export function scheduleBackgroundBed(
  ctx: BaseAudioContext,
  destination: AudioNode,
  durationSec: number,
  scaleId = 'pentatonic',
  profile: SoundProfile = 'harmonic'
): void {
  const totalSteps = Math.ceil(durationSec / BG_STEP_INTERVAL);
  for (let s = 0; s < totalSteps; s++) {
    const stepTime = s * BG_STEP_INTERVAL;
    if (stepTime >= durationSec - 0.03) break;
    scheduleBackgroundStep(ctx, destination, stepTime, s, scaleId, profile);
  }
}

/**
 * Schedules a synthesized SFX voice and returns its approximate duration in seconds.
 */
export function scheduleSynthVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  time: number,
  event: AudioTriggerPayload,
  scaleId = 'pentatonic',
  defaultProfile: SoundProfile = 'harmonic'
): number {
  const t = Math.max(0, time);
  const intensity = clamp(event.intensity ?? 0.78, 0.2, 1.0);
  const noteIdx = event.noteIndex ?? 0;
  if (event.type === 'muffle') return 0;
  const freq = event.customFreq && event.customFreq > 20 ? event.customFreq : getScaleFrequency(noteIdx, scaleId, event.detune ?? 0);
  const profile = event.profile ?? defaultProfile;

  if (event.type === 'shatter' || (profile === 'glass' && event.type === 'ringBreak')) {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3400, t);
    bp.Q.value = 1.4;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(0.42 * intensity, t + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

    noise.connect(bp);
    bp.connect(nGain);
    connectWithPan(ctx, nGain, destination, event.pan);
    noise.start(t);
    noise.stop(t + 0.16);

    for (const mult of [2.0, 3.17, 4.43]) {
      const shard = ctx.createOscillator();
      const sGain = ctx.createGain();
      shard.type = 'sine';
      shard.frequency.setValueAtTime(freq * mult, t);
      sGain.gain.setValueAtTime(0.0001, t);
      sGain.gain.linearRampToValueAtTime(0.18 * intensity, t + 0.003);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      shard.connect(sGain);
      connectWithPan(ctx, sGain, destination, event.pan);
      shard.start(t);
      shard.stop(t + 0.3);
    }
    return 0.3;
  }

  if (event.type === 'snap' || (profile === 'asmr' && (event.type === 'bounce' || event.type === 'drop'))) {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400 + (noteIdx % 6) * 260, t);
    bp.Q.value = 3.2;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(0.48 * intensity, t + 0.0015);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

    noise.connect(bp);
    bp.connect(nGain);
    connectWithPan(ctx, nGain, destination, event.pan);
    noise.start(t);
    noise.stop(t + 0.035);

    const body = ctx.createOscillator();
    const bGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(freq * 1.5, t);
    body.frequency.exponentialRampToValueAtTime(freq, t + 0.045);
    bGain.gain.setValueAtTime(0.0001, t);
    bGain.gain.linearRampToValueAtTime(0.32 * intensity, t + 0.002);
    bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
    body.connect(bGain);
    connectWithPan(ctx, bGain, destination, event.pan);
    body.start(t);
    body.stop(t + 0.095);
    return 0.1;
  }

  if (event.type === 'piano' || (profile === 'piano' && (event.type === 'bounce' || event.type === 'bumper'))) {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, t);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, t);
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, t);

    const g2 = ctx.createGain();
    g2.gain.value = 0.42;
    const g3 = ctx.createGain();
    g3.gain.value = 0.18;

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4800 * intensity + 1200, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 0.35);

    const noteDur = clamp(event.durationSec ?? 0.48, 0.16, 1.4);
    const peak = 0.46 * intensity;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + noteDur);

    osc1.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);
    osc3.connect(g3);
    g3.connect(lp);
    lp.connect(gain);
    connectWithPan(ctx, gain, destination, event.pan);

    const stopT = t + noteDur + 0.03;
    osc1.start(t);
    osc1.stop(stopT);
    osc2.start(t);
    osc2.stop(stopT);
    osc3.start(t);
    osc3.stop(stopT);
    return noteDur + 0.03;
  }

  if (event.type === 'double') {
    for (const [idx, mult] of [1, 1.5, 2].entries()) {
      const st = t + idx * 0.032;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * mult, st);
      gain.gain.setValueAtTime(0.0001, st);
      gain.gain.linearRampToValueAtTime(0.32 * intensity, st + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, st + 0.25);
      osc.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);
      osc.start(st);
      osc.stop(st + 0.27);
    }
    return 0.33;
  }

  if (event.type === 'spiral' || (profile === 'spiral' && event.type === 'bounce')) {
    const osc = ctx.createOscillator();
    const chime = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.12, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.05);

    chime.type = 'triangle';
    chime.frequency.setValueAtTime(freq * 2, t);

    const cGain = ctx.createGain();
    cGain.gain.value = 0.3;

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.38 * intensity, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

    osc.connect(gain);
    chime.connect(cGain);
    cGain.connect(gain);
    connectWithPan(ctx, gain, destination, event.pan);

    osc.start(t);
    osc.stop(t + 0.28);
    chime.start(t);
    chime.stop(t + 0.28);
    return 0.28;
  }

  switch (event.type) {
    case 'bounce':
    case 'bumper': {
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();
      const overGain = ctx.createGain();

      osc.type = profile === 'arena' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, t);

      const peak = 0.44 * intensity;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

      overGain.gain.setValueAtTime(0.0001, t);
      overGain.gain.linearRampToValueAtTime(peak * 0.3, t + 0.003);
      overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);

      osc.connect(gain);
      overtone.connect(overGain);
      overGain.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);

      osc.start(t);
      osc.stop(t + 0.26);
      overtone.start(t);
      overtone.stop(t + 0.11);
      return 0.26;
    }

    case 'ringBreak':
    case 'escape': {
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(175, t);
      sub.frequency.exponentialRampToValueAtTime(52, t + 0.18);
      subGain.gain.setValueAtTime(0.45 * intensity, t);
      subGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      sub.connect(subGain);
      connectWithPan(ctx, subGain, destination, event.pan);
      sub.start(t);
      sub.stop(t + 0.22);

      for (const ratio of [1, 1.5]) {
        const chime = ctx.createOscillator();
        const cGain = ctx.createGain();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(freq * ratio, t);
        cGain.gain.setValueAtTime(0.0001, t);
        cGain.gain.linearRampToValueAtTime(0.26 * intensity, t + 0.006);
        cGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        chime.connect(cGain);
        connectWithPan(ctx, cGain, destination, event.pan);
        chime.start(t);
        chime.stop(t + 0.48);
      }
      return 0.48;
    }

    case 'merge':
    case 'combo': {
      const pop = ctx.createOscillator();
      const pGain = ctx.createGain();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(freq * 0.65, t);
      pop.frequency.exponentialRampToValueAtTime(freq * 1.28, t + 0.09);

      pGain.gain.setValueAtTime(0.0001, t);
      pGain.gain.linearRampToValueAtTime(0.44 * intensity, t + 0.005);
      pGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

      pop.connect(pGain);
      connectWithPan(ctx, pGain, destination, event.pan);
      pop.start(t);
      pop.stop(t + 0.3);

      if (event.type === 'combo') {
        const sparkle = ctx.createOscillator();
        const sGain = ctx.createGain();
        sparkle.type = 'sine';
        sparkle.frequency.setValueAtTime(freq * 2, t + 0.025);
        sGain.gain.setValueAtTime(0.0001, t + 0.025);
        sGain.gain.linearRampToValueAtTime(0.24 * intensity, t + 0.035);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
        sparkle.connect(sGain);
        connectWithPan(ctx, sGain, destination, event.pan);
        sparkle.start(t + 0.025);
        sparkle.stop(t + 0.4);
        return 0.4;
      }
      return 0.3;
    }

    case 'clash': {
      const thud = ctx.createOscillator();
      const tGain = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(Math.max(150, freq * 0.55), t);
      thud.frequency.exponentialRampToValueAtTime(58, t + 0.11);

      tGain.gain.setValueAtTime(0.0001, t);
      tGain.gain.linearRampToValueAtTime(0.45 * intensity, t + 0.003);
      tGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

      thud.connect(tGain);
      connectWithPan(ctx, tGain, destination, event.pan);
      thud.start(t);
      thud.stop(t + 0.16);

      const zap = ctx.createOscillator();
      const zGain = ctx.createGain();
      zap.type = 'sawtooth';
      zap.frequency.setValueAtTime(freq * 1.5, t);
      zap.frequency.exponentialRampToValueAtTime(freq * 0.5, t + 0.05);
      zGain.gain.setValueAtTime(0.14 * intensity, t);
      zGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      zap.connect(zGain);
      connectWithPan(ctx, zGain, destination, event.pan);
      zap.start(t);
      zap.stop(t + 0.07);
      return 0.16;
    }

    case 'eliminate': {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(460, t);
      osc.frequency.exponentialRampToValueAtTime(50, t + 0.34);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, t);
      filter.frequency.exponentialRampToValueAtTime(160, t + 0.34);

      gain.gain.setValueAtTime(0.38 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);

      osc.connect(filter);
      filter.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);
      osc.start(t);
      osc.stop(t + 0.38);
      return 0.38;
    }

    case 'drop': {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(320, t);
      osc.frequency.exponentialRampToValueAtTime(165, t + 0.055);
      gain.gain.setValueAtTime(0.24 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);
      osc.start(t);
      osc.stop(t + 0.08);
      return 0.08;
    }

    case 'finish':
    case 'win': {
      const intervals = [0, 4, 7, 12];
      intervals.forEach((semi, idx) => {
        const start = t + idx * 0.065;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(getScaleFrequency(noteIdx + idx, scaleId, semi % 12), start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.34 * intensity, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.58);
        osc.connect(gain);
        connectWithPan(ctx, gain, destination, event.pan);
        osc.start(start);
        osc.stop(start + 0.6);
      });
      return 0.8;
    }
  }
}

export interface AudioEventRecord {
  time: number;
  event: AudioTriggerPayload;
}

/**
 * Real-time Web Audio synthesizer with voice-count throttling (max 10 voices, 25ms spacing),
 * 100% default master volume, continuous background beat, and atomic stopAll() reset.
 */
export class LiveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterBus: AudioNode | null = null;
  private sessionGain: GainNode | null = null;
  private muffleFilter: BiquadFilterNode | null = null;

  private muted = false;
  private playing = true;
  private scaleId = 'pentatonic';
  private profile: SoundProfile = 'harmonic';
  private lastTriggerByType = new Map<string, number>();
  private activeVoiceEnds: number[] = [];

  private bgTimerId: number | null = null;
  private nextBgTime = 0;
  private bgStep = 0;

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopBackgroundScheduler();
      this.cutSessionGain();
    } else if (this.playing && this.ctx?.state === 'running') {
      this.ensureSessionGain();
      this.startBackgroundScheduler();
    }
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    if (!playing) {
      this.stopBackgroundScheduler();
      this.cutSessionGain();
    } else if (!this.muted && this.ctx?.state === 'running') {
      this.ensureSessionGain();
      this.startBackgroundScheduler();
    }
  }

  setScale(scaleId: string): void {
    this.scaleId = scaleId;
  }

  setProfile(profile: SoundProfile): void {
    this.profile = profile;
  }

  /**
   * Immediately halts all background timers and disconnects active voices so switching games
   * never produces overlapping audio loops or lingering notes.
   */
  stopAll(): void {
    this.stopBackgroundScheduler();
    this.lastTriggerByType.clear();
    this.activeVoiceEnds.length = 0;
    this.bgStep = 0;
    this.cutSessionGain();
    if (this.ctx) {
      this.nextBgTime = this.ctx.currentTime + 0.04;
      if (!this.muted && this.playing && this.ctx.state === 'running') {
        this.ensureSessionGain();
        this.startBackgroundScheduler();
      }
    }
  }

  resetBackground(): void {
    this.stopAll();
  }

  private cutSessionGain(): void {
    if (this.sessionGain && this.ctx) {
      try {
        this.sessionGain.gain.setValueAtTime(0, this.ctx.currentTime);
        this.sessionGain.disconnect();
      } catch {
        // ignore
      }
      this.sessionGain = null;
    }
    if (this.muffleFilter && this.ctx) {
      try {
        this.muffleFilter.disconnect();
      } catch {
        // ignore
      }
      this.muffleFilter = null;
    }
  }

  private ensureSessionGain(): AudioNode | null {
    if (!this.ctx || !this.masterBus) return null;
    if (!this.muffleFilter) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 20000;
      f.Q.value = 1.2;
      f.connect(this.masterBus);
      this.muffleFilter = f;
    }
    if (!this.sessionGain) {
      const g = this.ctx.createGain();
      g.gain.value = 1.0;
      g.connect(this.muffleFilter);
      this.sessionGain = g;
    }
    return this.sessionGain;
  }

  async resume(): Promise<void> {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterBus = createMasterBus(this.ctx, 1.0);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (!this.muted && this.playing && this.ctx.state === 'running') {
      this.ensureSessionGain();
      this.startBackgroundScheduler();
    }
  }

  private startBackgroundScheduler(): void {
    if (this.bgTimerId !== null || !this.ctx || !this.masterBus) return;
    const dest = this.ensureSessionGain();
    if (!dest) return;
    this.nextBgTime = Math.max(this.nextBgTime, this.ctx.currentTime + 0.03);

    const scheduleAhead = () => {
      if (!this.ctx || !this.sessionGain || this.muted || !this.playing) return;
      if (this.ctx.state !== 'running') return;

      const horizon = this.ctx.currentTime + 0.25;
      while (this.nextBgTime < horizon) {
        scheduleBackgroundStep(
          this.ctx,
          this.sessionGain,
          this.nextBgTime,
          this.bgStep,
          this.scaleId,
          this.profile
        );
        this.nextBgTime += BG_STEP_INTERVAL;
        this.bgStep++;
      }
    };

    scheduleAhead();
    this.bgTimerId = window.setInterval(scheduleAhead, 80);
  }

  private stopBackgroundScheduler(): void {
    if (this.bgTimerId !== null) {
      clearInterval(this.bgTimerId);
      this.bgTimerId = null;
    }
  }

  trigger(event: AudioTriggerPayload): void {
    if (this.muted || !this.playing || !this.ctx || !this.masterBus) return;
    if (this.ctx.state !== 'running') return;

    const dest = this.ensureSessionGain();
    if (!dest) return;

    const now = this.ctx.currentTime;
    if (event.type === 'muffle') {
      if (this.muffleFilter) {
        const targetHz = event.muffled ? 310 : 19500;
        this.muffleFilter.frequency.setTargetAtTime(targetHz, now, 0.036);
      }
      return;
    }
    const prev = this.lastTriggerByType.get(event.type) ?? -1;
    // Enforce 25ms spacing per event type
    if (prev >= 0 && now - prev < MIN_LIVE_TRIGGER_SPACING) return;

    // Prune expired voices & enforce max 10 simultaneous live voices
    for (let i = this.activeVoiceEnds.length - 1; i >= 0; i--) {
      if (this.activeVoiceEnds[i] <= now) {
        const last = this.activeVoiceEnds.length - 1;
        if (i !== last) this.activeVoiceEnds[i] = this.activeVoiceEnds[last];
        this.activeVoiceEnds.pop();
      }
    }
    if (this.activeVoiceEnds.length >= MAX_LIVE_VOICES) return;

    this.lastTriggerByType.set(event.type, now);
    const dur = scheduleSynthVoice(this.ctx, dest, now + 0.004, event, this.scaleId, this.profile);
    this.activeVoiceEnds.push(now + dur);
  }

  dispose(): void {
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterBus = null;
    }
  }
}

export async function renderOfflineAudio(
  events: readonly AudioEventRecord[],
  durationSec: number,
  sampleRate = 48000,
  scaleId = 'pentatonic',
  profile: SoundProfile = 'harmonic'
): Promise<AudioBuffer> {
  const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  const offlineCtx = new OfflineCtx(2, frameCount, sampleRate);
  const masterBus = createMasterBus(offlineCtx, 1.0);
  const muffleFilter = offlineCtx.createBiquadFilter();
  muffleFilter.type = 'lowpass';
  muffleFilter.Q.value = 1.2;
  muffleFilter.frequency.setValueAtTime(20000, 0);
  muffleFilter.connect(masterBus);

  scheduleBackgroundBed(offlineCtx, muffleFilter, durationSec, scaleId, profile);

  const lastByType = new Map<string, number>();
  for (const record of events) {
    if (record.time < 0 || record.time >= durationSec) continue;
    if (record.event.type === 'muffle') {
      const targetHz = record.event.muffled ? 310 : 19500;
      if (record.time <= 0.02) {
        muffleFilter.frequency.setValueAtTime(targetHz, Math.max(0, record.time));
      } else {
        muffleFilter.frequency.setTargetAtTime(targetHz, record.time, 0.036);
      }
      continue;
    }
    const minSpacing = record.event.type === 'piano' ? 0.002 : 0.012;
    const prev = lastByType.get(record.event.type) ?? -1;
    if (prev >= 0 && record.time - prev < minSpacing) continue;
    lastByType.set(record.event.type, record.time);

    scheduleSynthVoice(offlineCtx, muffleFilter, record.time, record.event, scaleId, profile);
  }

  return offlineCtx.startRendering();
}
