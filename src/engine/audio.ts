import type { AudioTriggerPayload } from '../sims/types';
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
    rootMidi: 60, // C4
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
    rootMidi: 57, // A3
  },
  hirajoshi: {
    id: 'hirajoshi',
    name: 'Hirajoshi Zen',
    semitones: [0, 2, 3, 7, 8],
    rootMidi: 62, // D4
  },
  chromatic: {
    id: 'chromatic',
    name: 'Chromatic Climb',
    semitones: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    rootMidi: 60,
  },
};

export const SCALE_LIST: MusicalScale[] = Object.values(MUSICAL_SCALES);

export function getScaleFrequency(
  noteIndex: number,
  scaleId = 'pentatonic',
  detuneSemitones = 0
): number {
  const scale = MUSICAL_SCALES[scaleId] ?? MUSICAL_SCALES.pentatonic;
  const len = scale.semitones.length;
  // Fold upward across 2.5 octaves, then ping-pong or wrap nicely to stay pleasant
  const wrapped = Math.abs(Math.floor(noteIndex)) % (len * 3);
  const octave = Math.floor(wrapped / len);
  const degree = wrapped % len;
  const midi = scale.rootMidi + octave * 12 + scale.semitones[degree] + detuneSemitones;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function createMasterBus(ctx: BaseAudioContext, volume = 0.85): AudioNode {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.15;

  const masterGain = ctx.createGain();
  masterGain.gain.value = clamp(volume, 0, 1);

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);
  return compressor;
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

/**
 * Shared synthesizer voice builder used identically by both live AudioContext
 * and offline OfflineAudioContext rendering.
 */
export function scheduleSynthVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  time: number,
  event: AudioTriggerPayload,
  scaleId = 'pentatonic'
): void {
  const t = Math.max(0, time);
  const intensity = clamp(event.intensity ?? 0.65, 0.1, 1.0);
  const noteIdx = event.noteIndex ?? 0;
  const freq = getScaleFrequency(noteIdx, scaleId, event.detune ?? 0);

  switch (event.type) {
    case 'bounce':
    case 'bumper': {
      // Crisp marimba / kalimba pluck + soft harmonic overtone
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();
      const overGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, t);

      const peak = 0.28 * intensity;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

      overGain.gain.setValueAtTime(0.0001, t);
      overGain.gain.linearRampToValueAtTime(peak * 0.25, t + 0.003);
      overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);

      osc.connect(gain);
      overtone.connect(overGain);
      overGain.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);

      osc.start(t);
      osc.stop(t + 0.24);
      overtone.start(t);
      overtone.stop(t + 0.1);
      break;
    }

    case 'ringBreak':
    case 'escape': {
      // Shimmering dual-chime + sub pop
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(160, t);
      sub.frequency.exponentialRampToValueAtTime(52, t + 0.16);
      subGain.gain.setValueAtTime(0.32 * intensity, t);
      subGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      sub.connect(subGain);
      connectWithPan(ctx, subGain, destination, event.pan);
      sub.start(t);
      sub.stop(t + 0.2);

      for (const ratio of [1, 1.5]) {
        const chime = ctx.createOscillator();
        const cGain = ctx.createGain();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(freq * ratio, t);
        cGain.gain.setValueAtTime(0.0001, t);
        cGain.gain.linearRampToValueAtTime(0.16 * intensity, t + 0.006);
        cGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
        chime.connect(cGain);
        connectWithPan(ctx, cGain, destination, event.pan);
        chime.start(t);
        chime.stop(t + 0.45);
      }
      break;
    }

    case 'merge':
    case 'combo': {
      // Bubbly upward pitch-glide pop + crystal bell
      const pop = ctx.createOscillator();
      const pGain = ctx.createGain();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(freq * 0.65, t);
      pop.frequency.exponentialRampToValueAtTime(freq * 1.25, t + 0.09);

      pGain.gain.setValueAtTime(0.0001, t);
      pGain.gain.linearRampToValueAtTime(0.28 * intensity, t + 0.005);
      pGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

      pop.connect(pGain);
      connectWithPan(ctx, pGain, destination, event.pan);
      pop.start(t);
      pop.stop(t + 0.28);

      if (event.type === 'combo') {
        const sparkle = ctx.createOscillator();
        const sGain = ctx.createGain();
        sparkle.type = 'sine';
        sparkle.frequency.setValueAtTime(freq * 2, t + 0.03);
        sGain.gain.setValueAtTime(0.0001, t + 0.03);
        sGain.gain.linearRampToValueAtTime(0.14 * intensity, t + 0.04);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        sparkle.connect(sGain);
        connectWithPan(ctx, sGain, destination, event.pan);
        sparkle.start(t + 0.03);
        sparkle.stop(t + 0.37);
      }
      break;
    }

    case 'clash': {
      // Punchy impact thud + crisp percussive woodblock
      const thud = ctx.createOscillator();
      const tGain = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(Math.max(120, freq * 0.5), t);
      thud.frequency.exponentialRampToValueAtTime(65, t + 0.09);

      tGain.gain.setValueAtTime(0.0001, t);
      tGain.gain.linearRampToValueAtTime(0.26 * intensity, t + 0.003);
      tGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);

      thud.connect(tGain);
      connectWithPan(ctx, tGain, destination, event.pan);
      thud.start(t);
      thud.stop(t + 0.14);
      break;
    }

    case 'eliminate': {
      // Dramatic downward power-down + burst
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(55, t + 0.32);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, t);
      filter.frequency.exponentialRampToValueAtTime(180, t + 0.32);

      gain.gain.setValueAtTime(0.24 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);

      osc.connect(filter);
      filter.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);
      osc.start(t);
      osc.stop(t + 0.36);
      break;
    }

    case 'drop': {
      // Soft wooden tap
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(280, t);
      osc.frequency.exponentialRampToValueAtTime(160, t + 0.05);
      gain.gain.setValueAtTime(0.14 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      osc.connect(gain);
      connectWithPan(ctx, gain, destination, event.pan);
      osc.start(t);
      osc.stop(t + 0.07);
      break;
    }

    case 'finish':
    case 'win': {
      // Triumphant major triad arpeggio
      const intervals = [0, 4, 7, 12];
      intervals.forEach((semi, idx) => {
        const start = t + idx * 0.065;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(getScaleFrequency(noteIdx + idx, scaleId, semi % 12), start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.22 * intensity, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
        osc.connect(gain);
        connectWithPan(ctx, gain, destination, event.pan);
        osc.start(start);
        osc.stop(start + 0.58);
      });
      break;
    }
  }
}

export interface AudioEventRecord {
  time: number;
  event: AudioTriggerPayload;
}

/**
 * Real-time Web Audio synthesizer for interactive studio preview.
 */
export class LiveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterBus: AudioNode | null = null;
  private muted = false;
  private scaleId = 'pentatonic';
  private lastTriggerByType = new Map<string, number>();

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setScale(scaleId: string): void {
    this.scaleId = scaleId;
  }

  async resume(): Promise<void> {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterBus = createMasterBus(this.ctx, 0.85);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  trigger(event: AudioTriggerPayload): void {
    if (this.muted || !this.ctx || !this.masterBus) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const prev = this.lastTriggerByType.get(event.type) ?? -1;
    // Prevent audio saturation from micro-collisions in the same 16ms window
    if (prev >= 0 && now - prev < 0.016) return;
    this.lastTriggerByType.set(event.type, now);

    scheduleSynthVoice(this.ctx, this.masterBus, now + 0.004, event, this.scaleId);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterBus = null;
    }
  }
}

/**
 * Renders all recorded simulation collision events into a frame-accurate stereo AudioBuffer
 * using OfflineAudioContext for zero-drift MP4 audio muxing.
 */
export async function renderOfflineAudio(
  events: readonly AudioEventRecord[],
  durationSec: number,
  sampleRate = 48000,
  scaleId = 'pentatonic'
): Promise<AudioBuffer> {
  const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  const offlineCtx = new OfflineCtx(2, frameCount, sampleRate);
  const masterBus = createMasterBus(offlineCtx, 0.85);

  const lastByType = new Map<string, number>();
  for (const record of events) {
    if (record.time < 0 || record.time >= durationSec) continue;
    const prev = lastByType.get(record.event.type) ?? -1;
    if (prev >= 0 && record.time - prev < 0.012) continue;
    lastByType.set(record.event.type, record.time);

    scheduleSynthVoice(offlineCtx, masterBus, record.time, record.event, scaleId);
  }

  return offlineCtx.startRendering();
}
