import { getPalette, type ColorPalette } from '../engine/palettes';
import { clamp } from '../engine/physics';
import { SeededRandom } from '../engine/prng';
import {
  CameraFX,
  drawGlowCircle,
  drawMatteStudioBackdrop,
  drawRoundRectPath,
  renderParticles,
  spawnParticles,
  stepParticles,
  type Particle,
} from './renderHelpers';
import type { AudioTriggerFn, SimConfig, Simulation } from './types';

interface SongNote {
  midi: number;
  startSec: number;
  durSec: number;
  hand: 0 | 1; // 0 = left (green), 1 = right (blue/cyan)
  played: boolean;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

const MIN_MIDI = 48; // C3
const MAX_MIDI = 84; // C6 (37 notes, 22 white keys!)

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function buildWhiteKeyMap(): Map<number, number> {
  const m = new Map<number, number>();
  let w = 0;
  for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
    if (!IS_BLACK[midi % 12]) {
      m.set(midi, w++);
    }
  }
  return m;
}

const WHITE_KEY_INDEX = buildWhiteKeyMap();
const TOTAL_WHITE_KEYS = WHITE_KEY_INDEX.size; // 22
const KB_LEFT = 24;
const KB_WIDTH = 1080 - 48;
const WHITE_W = KB_WIDTH / TOTAL_WHITE_KEYS;
const KEY_Y = 1260;
const KEY_H = 310;
const BLACK_W = WHITE_W * 0.62;
const BLACK_H = KEY_H * 0.62;
const FALL_SPEED = 420; // px per second

function getKeyGeometry(midi: number): { x: number; w: number; isBlack: boolean } {
  const m = clamp(Math.round(midi), MIN_MIDI, MAX_MIDI);
  const black = IS_BLACK[m % 12];
  if (!black) {
    const wi = WHITE_KEY_INDEX.get(m) ?? 0;
    return { x: KB_LEFT + wi * WHITE_W, w: WHITE_W, isBlack: false };
  }
  const prevWhite = WHITE_KEY_INDEX.get(m - 1) ?? 0;
  return { x: KB_LEFT + (prevWhite + 1) * WHITE_W - BLACK_W * 0.5, w: BLACK_W, isBlack: true };
}

function buildSongNotes(songId: string, speedMult: number): { title: string; notes: SongNote[]; totalSec: number } {
  const notes: SongNote[] = [];
  const scale = 1 / clamp(speedMult, 0.5, 2.0);
  const push = (midi: number, beat: number, durBeats: number, hand: 0 | 1, beatSec: number) => {
    notes.push({
      midi,
      startSec: 1.35 + beat * beatSec * scale,
      durSec: Math.max(0.18, durBeats * beatSec * scale),
      hand,
      played: false,
    });
  };

  if (songId === 'furelise') {
    const b = 0.34;
    const phraseA = [
      [76, 0, 0.5], [75, 0.5, 0.5], [76, 1, 0.5], [75, 1.5, 0.5], [76, 2, 0.5], [71, 2.5, 0.5], [74, 3, 0.5], [72, 3.5, 0.5], [69, 4, 1.5],
      [60, 5.5, 0.5], [64, 6, 0.5], [69, 6.5, 0.5], [71, 7, 1.5],
      [64, 8.5, 0.5], [68, 9, 0.5], [71, 9.5, 0.5], [72, 10, 1.5],
    ];
    let t = 0;
    for (let rep = 0; rep < 3; rep++) {
      for (const [m, s, d] of phraseA) push(m, t + s, d, 1, b);
      // Left hand arpeggios
      push(45, t + 4, 0.5, 0, b); push(52, t + 4.5, 0.5, 0, b); push(57, t + 5, 0.5, 0, b);
      push(40, t + 7, 0.5, 0, b); push(52, t + 7.5, 0.5, 0, b); push(56, t + 8, 0.5, 0, b);
      push(45, t + 10, 0.5, 0, b); push(52, t + 10.5, 0.5, 0, b); push(57, t + 11, 0.5, 0, b);
      t += 12;
      if (rep === 1) {
        const bridge = [[72, 0, 0.5], [74, 0.5, 0.5], [76, 1, 1], [67, 2, 0.5], [77, 2.5, 0.5], [76, 3, 0.5], [74, 3.5, 1]];
        for (const [m, s, d] of bridge) push(m, t + s, d, 1, b);
        push(48, t + 0, 1, 0, b); push(55, t + 1, 1, 0, b); push(55, t + 2, 1, 0, b); push(59, t + 3, 1, 0, b);
        t += 4.5;
      }
    }
    push(69, t, 2.5, 1, b); push(57, t, 2.5, 0, b); push(45, t, 2.5, 0, b);
    const total = Math.max(...notes.map((n) => n.startSec + n.durSec)) + 0.6;
    return { title: 'Für Elise', notes, totalSec: total };
  }

  if (songId === 'moonlight') {
    const b = 0.4;
    const bassRoots = [49, 49, 45, 50, 48, 49, 56, 49];
    const topArp = [56, 61, 64];
    let beat = 0;
    for (let bar = 0; bar < bassRoots.length; bar++) {
      const r = bassRoots[bar];
      push(r, beat, 3.8, 0, b);
      push(r + 12, beat, 3.8, 0, b);
      const chord = bar === 3 ? [57, 62, 66] : bar === 4 ? [56, 60, 63] : topArp;
      for (let g = 0; g < 4; g++) {
        for (let k = 0; k < 3; k++) {
          push(chord[k] + (bar === 2 ? -2 : 0), beat + g * 1.0 + k * 0.33, 0.55, 1, b);
        }
      }
      if (bar >= 4 && bar <= 6) {
        push(bar === 4 ? 72 : bar === 5 ? 73 : 71, beat + 2, 1.8, 1, b);
      }
      beat += 4;
    }
    push(61, beat, 2.5, 1, b); push(49, beat, 2.5, 0, b);
    const total = Math.max(...notes.map((n) => n.startSec + n.durSec)) + 0.6;
    return { title: 'Moonlight Sonata', notes, totalSec: total };
  }

  // Default: Carol of the Bells (high retention cascading motif!)
  const b = 0.28;
  const motif = [
    [67, 0, 0.9], [66, 1, 0.5], [67, 1.5, 0.5], [64, 2, 1.0],
  ];
  const bassNotes = [55, 53, 52, 50, 55, 53, 52, 50, 48, 50, 52, 55];
  let beat = 0;
  for (let bar = 0; bar < 16; bar++) {
    const oct = bar >= 8 ? 12 : 0;
    for (const [m, s, d] of motif) {
      push(m + oct, beat + s, d, 1, b);
      if (bar >= 12) push(m + oct - 12, beat + s, d, 0, b);
    }
    const bass = bassNotes[bar % bassNotes.length];
    push(bass, beat, 2.6, 0, b);
    if (bar >= 4) {
      push(bass + 7, beat + 1.5, 1.2, 0, b);
    }
    if (bar >= 10) {
      push(79 - (bar % 4) * 2, beat + 0.5, 0.8, 1, b);
    }
    beat += 3.0;
  }
  push(79, beat, 2.4, 1, b); push(67, beat, 2.4, 1, b); push(55, beat, 2.4, 0, b);
  const total = Math.max(...notes.map((n) => n.startSec + n.durSec)) + 0.6;
  return { title: 'Carol of the Bells', notes, totalSec: total };
}

export class PianoRainSim implements Simulation {
  public readonly id = 'pianoRain';
  private rng = new SeededRandom(1);
  private palette!: ColorPalette;
  private fx = new CameraFX();

  private songTitle = 'Carol of the Bells';
  private notes: SongNote[] = [];
  private totalSongSec = 18;
  private elapsed = 0;
  private showHands = true;

  private activeKeyGlow = new Float32Array(100);
  private activeKeyHand = new Uint8Array(100);
  private leftHandX = 340;
  private rightHandX = 760;
  private leftPress = 0;
  private rightPress = 0;

  private particles: Particle[] = [];
  private finished = false;
  private outroTimer = 0;

  init(seed: number, config: SimConfig): void {
    this.rng = new SeededRandom(seed);
    this.palette = getPalette(config.palette);
    this.fx.reset();
    this.particles = [];
    this.activeKeyGlow.fill(0);
    this.activeKeyHand.fill(0);
    this.elapsed = 0;
    this.finished = false;
    this.outroTimer = 0;
    this.leftHandX = 340;
    this.rightHandX = 760;
    this.leftPress = 0;
    this.rightPress = 0;
    this.showHands = config.showHands !== false;

    const songId = String(config.song ?? 'carol');
    const built = buildSongNotes(songId, clamp(Number(config.speed ?? 1), 0.5, 2.0));
    this.songTitle = config.titleText?.trim() || built.title;
    this.notes = built.notes;
    this.totalSongSec = built.totalSec;
  }

  isFinished(): boolean {
    return this.finished && this.outroTimer >= 1.25;
  }

  step(dt: number, audioTrigger: AudioTriggerFn): void {
    this.elapsed += dt;
    if (this.finished) {
      this.outroTimer += dt;
    }

    for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
      if (this.activeKeyGlow[m] > 0) {
        this.activeKeyGlow[m] = Math.max(0, this.activeKeyGlow[m] - dt * 3.8);
      }
    }
    this.leftPress = Math.max(0, this.leftPress - dt * 4.5);
    this.rightPress = Math.max(0, this.rightPress - dt * 4.5);

    let targetLeftX: number | null = null;
    let targetRightX: number | null = null;

    for (const note of this.notes) {
      if (!note.played && this.elapsed >= note.startSec) {
        note.played = true;
        const geom = getKeyGeometry(note.midi);
        const keyCenter = geom.x + geom.w * 0.5;
        this.activeKeyGlow[note.midi] = 1.0;
        this.activeKeyHand[note.midi] = note.hand;

        if (note.hand === 0) {
          targetLeftX = keyCenter;
          this.leftPress = 1;
        } else {
          targetRightX = keyCenter;
          this.rightPress = 1;
        }

        const color = note.hand === 0 ? '#4ade80' : '#60a5fa';
        spawnParticles(
          this.particles,
          keyCenter,
          KEY_Y - 8,
          color,
          8,
          () => this.rng.next(),
          60,
          240,
          2,
          5,
          0.55
        );

        audioTrigger({
          type: 'piano',
          intensity: note.hand === 0 ? 0.72 : 0.88,
          customFreq: midiToFreq(note.midi),
          durationSec: note.durSec,
          pan: clamp((keyCenter - 540) / 520, -0.85, 0.85),
        });
      }
    }

    if (targetLeftX !== null) {
      this.leftHandX += (targetLeftX - this.leftHandX) * Math.min(1, dt * 18);
    } else {
      // Look ahead to upcoming left note
      const nextL = this.notes.find((n) => !n.played && n.hand === 0);
      if (nextL) {
        const g = getKeyGeometry(nextL.midi);
        this.leftHandX += (g.x + g.w * 0.5 - this.leftHandX) * Math.min(1, dt * 5);
      }
    }

    if (targetRightX !== null) {
      this.rightHandX += (targetRightX - this.rightHandX) * Math.min(1, dt * 18);
    } else {
      const nextR = this.notes.find((n) => !n.played && n.hand === 1);
      if (nextR) {
        const g = getKeyGeometry(nextR.midi);
        this.rightHandX += (g.x + g.w * 0.5 - this.rightHandX) * Math.min(1, dt * 5);
      }
    }

    if (!this.finished && this.elapsed >= this.totalSongSec) {
      this.finished = true;
    }

    // Negative gravity makes sparkling light mist drift upwards from struck keys!
    stepParticles(this.particles, dt, -190);
  }

  private drawStylizedHand(ctx: CanvasRenderingContext2D, cx: number, press: number, isRight: boolean): void {
    const baseY = KEY_Y + 185 + press * 18;
    const sign = isRight ? 1 : -1;
    ctx.save();
    ctx.globalAlpha = 0.88;
    // Soft palm shadow on keys
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, baseY + 12, 74, 56, 0, 0, Math.PI * 2);
    ctx.fill();

    // 5 subtle finger shapes extending upward toward black/white keys
    const fingerOffsets = [-46 * sign, -22 * sign, 0, 24 * sign, 48 * sign];
    const fingerLens = [74, 96, 102, 92, 54];
    ctx.fillStyle = '#f3d5c0';
    ctx.strokeStyle = 'rgba(120, 72, 48, 0.55)';
    ctx.lineWidth = 2.5;
    for (let f = 0; f < 5; f++) {
      const fx = cx + fingerOffsets[f] - 9;
      const fy = baseY - fingerLens[f] + (f === 2 ? press * 10 : press * 4);
      drawRoundRectPath(ctx, fx, fy, 18, fingerLens[f] + 10, 9);
      ctx.fill();
      ctx.stroke();
    }

    // Back of hand / palm
    drawRoundRectPath(ctx, cx - 58, baseY - 22, 116, 94, 34);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    if (width !== 1080 || height !== 1920) {
      ctx.scale(width / 1080, height / 1920);
    }

    drawMatteStudioBackdrop(ctx, 1080, 1920, '#04060d', '#020307', `${this.palette.accent}18`, 0);

    // 1. Falling luminous note bars clipped above piano strike line
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 1080, KEY_Y);
    ctx.clip();

    // Vertical subtle key guide lanes
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let k = 0; k <= TOTAL_WHITE_KEYS; k++) {
      const lx = KB_LEFT + k * WHITE_W;
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, KEY_Y);
    }
    ctx.stroke();

    for (const note of this.notes) {
      const dtToHit = note.startSec - this.elapsed;
      const bottomY = KEY_Y - dtToHit * FALL_SPEED;
      const barH = Math.max(26, note.durSec * FALL_SPEED);
      const topY = bottomY - barH;
      if (bottomY < -20 || topY > KEY_Y + 20) continue;

      const geom = getKeyGeometry(note.midi);
      const pad = geom.isBlack ? 2 : 3.5;
      const bx = geom.x + pad;
      const bw = Math.max(12, geom.w - pad * 2);
      const mainColor = note.hand === 0 ? '#22c55e' : '#3b82f6';
      const coreColor = note.hand === 0 ? '#bbf7d0' : '#dbeafe';

      drawRoundRectPath(ctx, bx, topY, bw, barH, 8);
      ctx.fillStyle = mainColor;
      ctx.fill();

      // Bright center light beam inside bar
      drawRoundRectPath(ctx, bx + bw * 0.25, topY + 4, bw * 0.5, Math.max(8, barH - 8), 5);
      ctx.fillStyle = coreColor;
      ctx.globalAlpha = 0.72;
      ctx.fill();
      ctx.globalAlpha = 1;

      const label = NOTE_NAMES[note.midi % 12];
      if (barH >= 32) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 18px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + bw / 2, bottomY - 15);
      }
    }

    renderParticles(ctx, this.particles);

    // Horizon flash line along keys
    ctx.fillStyle = 'rgba(191, 219, 254, 0.28)';
    ctx.fillRect(KB_LEFT, KEY_Y - 4, KB_WIDTH, 4);
    ctx.restore();

    // 2. Realistic 3D-shaded Full-Width Piano Keyboard
    ctx.save();
    // White keys
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (IS_BLACK[midi % 12]) continue;
      const geom = getKeyGeometry(midi);
      const glow = this.activeKeyGlow[midi];
      const hand = this.activeKeyHand[midi];
      const pressShift = glow * 7;

      ctx.fillStyle = glow > 0.15 ? (hand === 0 ? '#86efac' : '#93c5fd') : '#f1f5f9';
      drawRoundRectPath(ctx, geom.x + 1.5, KEY_Y + pressShift, geom.w - 3, KEY_H - pressShift, 6);
      ctx.fill();

      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Bottom beveled front lip
      ctx.fillStyle = glow > 0.15 ? (hand === 0 ? '#22c55e' : '#3b82f6') : '#cbd5e1';
      ctx.fillRect(geom.x + 2, KEY_Y + KEY_H - 18, geom.w - 4, 16);

      ctx.fillStyle = '#64748b';
      ctx.font = '700 17px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(NOTE_NAMES[midi % 12], geom.x + geom.w * 0.5, KEY_Y + KEY_H - 36);
    }

    // Black sharp/flat keys
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (!IS_BLACK[midi % 12]) continue;
      const geom = getKeyGeometry(midi);
      const glow = this.activeKeyGlow[midi];
      const hand = this.activeKeyHand[midi];
      const pressShift = glow * 5;

      ctx.fillStyle = glow > 0.15 ? (hand === 0 ? '#16a34a' : '#2563eb') : '#18181b';
      drawRoundRectPath(ctx, geom.x, KEY_Y + pressShift, geom.w, BLACK_H - pressShift, 5);
      ctx.fill();

      ctx.fillStyle = glow > 0.15 ? '#ffffff55' : 'rgba(255,255,255,0.12)';
      ctx.fillRect(geom.x + 3, KEY_Y + 6 + pressShift, geom.w - 6, BLACK_H * 0.72);

      if (glow > 0.25) {
        drawGlowCircle(ctx, geom.x + geom.w * 0.5, KEY_Y + 12, 18, hand === 0 ? '#4ade80' : '#60a5fa', 2.1, glow * 0.75);
      }
    }

    // Animated translucent stylized hands
    if (this.showHands) {
      this.drawStylizedHand(ctx, this.leftHandX, this.leftPress, false);
      this.drawStylizedHand(ctx, this.rightHandX, this.rightPress, true);
    }
    ctx.restore();

    // 3. Clean graceful floating song title centered nicely over notes
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 62px Georgia, "Times New Roman", serif';
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeText(this.songTitle, 540, 390, 920);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(this.songTitle, 540, 390, 920);
    ctx.restore();

    ctx.restore();
  }
}
