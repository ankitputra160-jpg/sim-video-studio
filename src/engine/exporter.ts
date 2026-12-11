import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { SimConfig, Simulation, SoundProfile } from '../sims/types';
import {
  createMasterBus,
  renderOfflineAudio,
  scheduleBackgroundBed,
  scheduleSynthVoice,
  type AudioEventRecord,
} from './audio';
import { PhysicsRunner } from './physics';

export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;
export const VIDEO_FPS = 60;
export const DEFAULT_SUBSTEPS = 6;

export type ExportPhase = 'preparing' | 'rendering-video' | 'rendering-audio' | 'muxing' | 'done';

export interface ExportProgress {
  phase: ExportPhase;
  progress: number; // 0..1
  currentFrame: number;
  totalFrames: number;
  etaSeconds: number | null;
  method: 'webcodecs' | 'mediarecorder';
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  method: 'webcodecs' | 'mediarecorder';
  durationSec: number;
  totalFrames: number;
  audioCodec?: 'aac' | 'opus' | null;
  audioRms?: number;
  thumbnailDataUrl?: string;
}

export interface ExportCapabilities {
  webCodecsSupported: boolean;
  videoCodec: string | null;
  audioCodec: 'aac' | 'opus' | null;
  audioCodecString: string | null;
  mediaRecorderSupported: boolean;
  preferredMethod: 'webcodecs' | 'mediarecorder' | 'unsupported';
}

export interface ExportOptions {
  createSimulation: () => Simulation;
  seed: number;
  config: SimConfig;
  soundProfile?: SoundProfile;
  subSteps?: number;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

const H264_CODEC_CANDIDATES = [
  'avc1.640032', // High Profile Level 5.0
  'avc1.4d0032', // Main Profile Level 5.0
  'avc1.420032', // Baseline Profile Level 5.0
  'avc1.64002a', // High Profile Level 4.2
  'avc1.4d002a', // Main Profile Level 4.2
  'avc1.42002a', // Baseline Profile Level 4.2
];

async function findSupportedVideoCodec(): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }
  for (const codec of H264_CODEC_CANDIDATES) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
        bitrate: 10_000_000,
        framerate: VIDEO_FPS,
        avc: { format: 'avc' },
      } as VideoEncoderConfig);
      if (support.supported) return codec;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function findSupportedAudioCodec(): Promise<{
  muxerCodec: 'aac' | 'opus';
  encoderCodec: string;
  sampleRate: number;
  bitrate: number;
  chunkFrames: number;
} | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioEncoder.isConfigSupported !== 'function') {
    return null;
  }

  const candidates: Array<{
    muxerCodec: 'aac' | 'opus';
    encoderCodec: string;
    sampleRate: number;
    bitrate: number;
    chunkFrames: number;
  }> = [
    { muxerCodec: 'aac', encoderCodec: 'mp4a.40.2', sampleRate: 48000, bitrate: 192_000, chunkFrames: 1024 },
    { muxerCodec: 'aac', encoderCodec: 'mp4a.40.2', sampleRate: 48000, bitrate: 128_000, chunkFrames: 1024 },
    { muxerCodec: 'aac', encoderCodec: 'mp4a.40.2', sampleRate: 44100, bitrate: 160_000, chunkFrames: 1024 },
    { muxerCodec: 'opus', encoderCodec: 'opus', sampleRate: 48000, bitrate: 128_000, chunkFrames: 960 },
  ];

  for (const cand of candidates) {
    try {
      const support = await AudioEncoder.isConfigSupported({
        codec: cand.encoderCodec,
        sampleRate: cand.sampleRate,
        numberOfChannels: 2,
        bitrate: cand.bitrate,
      });
      if (support.supported) {
        return cand;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export async function detectExportCapabilities(): Promise<ExportCapabilities> {
  const videoCodec = await findSupportedVideoCodec();
  const audioInfo = await findSupportedAudioCodec();
  const mediaRecorderSupported =
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';

  const webCodecsSupported = videoCodec !== null;
  return {
    webCodecsSupported,
    videoCodec,
    audioCodec: audioInfo?.muxerCodec ?? null,
    audioCodecString: audioInfo?.encoderCodec ?? null,
    mediaRecorderSupported,
    preferredMethod: webCodecsSupported
      ? 'webcodecs'
      : mediaRecorderSupported
      ? 'mediarecorder'
      : 'unsupported',
  };
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function captureThumbnail(sourceCanvas: HTMLCanvasElement): string | undefined {
  try {
    const thumb = document.createElement('canvas');
    thumb.width = 270;
    thumb.height = 480;
    const tCtx = thumb.getContext('2d');
    if (!tCtx) return undefined;
    tCtx.drawImage(sourceCanvas, 0, 0, thumb.width, thumb.height);
    return thumb.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Export cancelled by user', 'AbortError');
  }
}

function computeAudioBufferRms(buffer: AudioBuffer): number {
  const ch0 = buffer.getChannelData(0);
  if (ch0.length === 0) return 0;
  let sumSq = 0;
  const stride = Math.max(1, Math.floor(ch0.length / 16000));
  let count = 0;
  for (let i = 0; i < ch0.length; i += stride) {
    const s = ch0[i];
    sumSq += s * s;
    count++;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

async function encodeWithWebCodecs(
  options: ExportOptions,
  caps: ExportCapabilities
): Promise<ExportResult> {
  const { createSimulation, seed, config, onProgress, signal } = options;
  const subSteps = options.subSteps ?? DEFAULT_SUBSTEPS;
  const durationSec = Math.max(1, config.duration);
  const totalFrames = Math.max(1, Math.round(durationSec * VIDEO_FPS));
  const soundProfile: SoundProfile = options.soundProfile ?? config.soundProfile ?? 'harmonic';
  const audioSupport = await findSupportedAudioCodec();

  const canvas = document.createElement('canvas');
  canvas.width = VIDEO_WIDTH;
  canvas.height = VIDEO_HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D context for 1080x1920 export canvas');
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: VIDEO_WIDTH,
      height: VIDEO_HEIGHT,
      frameRate: VIDEO_FPS,
    },
    audio: audioSupport
      ? {
          codec: audioSupport.muxerCodec,
          numberOfChannels: 2,
          sampleRate: audioSupport.sampleRate,
        }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'strict',
  });

  let encoderError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: caps.videoCodec!,
    width: VIDEO_WIDTH,
    height: VIDEO_HEIGHT,
    bitrate: 10_000_000,
    framerate: VIDEO_FPS,
    avc: { format: 'avc' },
  } as VideoEncoderConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (audioSupport) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: audioSupport.encoderCodec,
      sampleRate: audioSupport.sampleRate,
      numberOfChannels: 2,
      bitrate: audioSupport.bitrate,
    });
  }

  const sim = createSimulation();
  sim.init(seed, config);
  const runner = new PhysicsRunner({ fps: VIDEO_FPS, subSteps });
  const audioEvents: AudioEventRecord[] = [];
  let thumbnailDataUrl: string | undefined;
  const thumbTargetFrame = Math.min(totalFrames - 1, Math.floor(totalFrames * 0.35));

  const startMs = performance.now();
  const frameDurationUs = Math.round(1_000_000 / VIDEO_FPS);
  let audioRms = 0;

  try {
    for (let f = 0; f < totalFrames; f++) {
      throwIfAborted(signal);
      if (encoderError) throw encoderError;

      // Deterministic fixed-timestep physics with sub-stepping
      runner.stepFrame((subDt, subIdx, frameIdx) => {
        const subTime = (frameIdx + subIdx / subSteps) / VIDEO_FPS;
        sim.step(subDt, (event) => {
          audioEvents.push({ time: subTime, event });
        });
      });

      sim.render(ctx, VIDEO_WIDTH, VIDEO_HEIGHT);

      if (f === thumbTargetFrame) {
        thumbnailDataUrl = captureThumbnail(canvas);
      }

      const timestampUs = Math.round((f * 1_000_000) / VIDEO_FPS);
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      try {
        videoEncoder.encode(frame, { keyFrame: f % 120 === 0 });
      } finally {
        frame.close();
      }

      while (videoEncoder.encodeQueueSize >= 6) {
        throwIfAborted(signal);
        if (encoderError) throw encoderError;
        await yieldToMainThread();
      }

      if (f % 4 === 0 || f === totalFrames - 1) {
        const elapsedSec = (performance.now() - startMs) / 1000;
        const doneRatio = (f + 1) / totalFrames;
        const eta = doneRatio > 0.03 ? (elapsedSec / doneRatio) * (1 - doneRatio) : null;
        onProgress?.({
          phase: 'rendering-video',
          progress: doneRatio * 0.82,
          currentFrame: f + 1,
          totalFrames,
          etaSeconds: eta,
          method: 'webcodecs',
        });
        await yieldToMainThread();
      }
    }

    await videoEncoder.flush();
    if (encoderError) throw encoderError;

    // Render and encode frame-accurate offline audio (continuous music bed + all collision SFX)
    if (audioEncoder && audioSupport) {
      throwIfAborted(signal);
      onProgress?.({
        phase: 'rendering-audio',
        progress: 0.86,
        currentFrame: totalFrames,
        totalFrames,
        etaSeconds: 1,
        method: 'webcodecs',
      });

      const audioBuffer = await renderOfflineAudio(
        audioEvents,
        durationSec,
        audioSupport.sampleRate,
        config.scale ?? 'pentatonic',
        soundProfile
      );

      audioRms = computeAudioBufferRms(audioBuffer);
      if (audioRms <= 0.0001) {
        throw new Error('Offline audio render produced silence');
      }

      const left = audioBuffer.getChannelData(0);
      const right =
        audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : audioBuffer.getChannelData(0);
      const totalSamples = audioBuffer.length;
      const chunkFrames = audioSupport.chunkFrames;

      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        throwIfAborted(signal);
        if (encoderError) throw encoderError;

        const len = Math.min(chunkFrames, totalSamples - offset);
        const planar = new Float32Array(len * 2);
        planar.set(left.subarray(offset, offset + len), 0);
        planar.set(right.subarray(offset, offset + len), len);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: audioSupport.sampleRate,
          numberOfFrames: len,
          numberOfChannels: 2,
          timestamp: Math.round((offset / audioSupport.sampleRate) * 1_000_000),
          data: planar,
        });

        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }

        while (audioEncoder.encodeQueueSize >= 16) {
          throwIfAborted(signal);
          if (encoderError) throw encoderError;
          await yieldToMainThread();
        }

        if (offset % (chunkFrames * 32) === 0) {
          await yieldToMainThread();
        }
      }

      await audioEncoder.flush();
      if (encoderError) throw encoderError;
    }

    onProgress?.({
      phase: 'muxing',
      progress: 0.96,
      currentFrame: totalFrames,
      totalFrames,
      etaSeconds: 0,
      method: 'webcodecs',
    });

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });

    onProgress?.({
      phase: 'done',
      progress: 1,
      currentFrame: totalFrames,
      totalFrames,
      etaSeconds: 0,
      method: 'webcodecs',
    });

    return {
      blob,
      mimeType: 'video/mp4',
      extension: 'mp4',
      method: 'webcodecs',
      durationSec,
      totalFrames,
      audioCodec: audioSupport?.muxerCodec ?? null,
      audioRms,
      thumbnailDataUrl,
    };
  } finally {
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore cleanup error
    }
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore cleanup error
    }
  }
}

async function encodeWithMediaRecorder(options: ExportOptions): Promise<ExportResult> {
  const { createSimulation, seed, config, onProgress, signal } = options;
  const subSteps = options.subSteps ?? DEFAULT_SUBSTEPS;
  const durationSec = Math.max(1, config.duration);
  const totalFrames = Math.max(1, Math.round(durationSec * VIDEO_FPS));
  const soundProfile: SoundProfile = options.soundProfile ?? config.soundProfile ?? 'harmonic';

  const canvas = document.createElement('canvas');
  canvas.width = VIDEO_WIDTH;
  canvas.height = VIDEO_HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for MediaRecorder export');
  }

  const mimeCandidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
  const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';

  const stream = canvas.captureStream(VIDEO_FPS);
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  let audioCtx: AudioContext | null = null;
  let masterBus: AudioNode | null = null;

  if (AudioCtx) {
    audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    const dest = audioCtx.createMediaStreamDestination();
    const compressor = createMasterBus(audioCtx, 1.0);
    const silentDestGain = audioCtx.createGain();
    silentDestGain.gain.value = 1;
    // Route audio solely to MediaStreamDestination during export
    // Master bus ends at audioCtx.destination, so create a fresh isolated chain to dest
    const bgDest = audioCtx.createDynamicsCompressor();
    bgDest.threshold.value = -11;
    bgDest.knee.value = 8;
    bgDest.ratio.value = 10;
    const makeup = audioCtx.createGain();
    makeup.gain.value = 1.65;
    makeup.connect(bgDest);
    bgDest.connect(silentDestGain);
    silentDestGain.connect(dest);
    void compressor;

    masterBus = makeup;
    scheduleBackgroundBed(
      audioCtx,
      masterBus,
      durationSec,
      config.scale ?? 'pentatonic',
      soundProfile
    );
    for (const track of dest.stream.getAudioTracks()) {
      stream.addTrack(track);
    }
  }

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 10_000_000,
    audioBitsPerSecond: 192_000,
  });

  const stoppedPromise = new Promise<void>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => resolve();
    recorder.onerror = (e) => reject(e);
  });

  const sim = createSimulation();
  sim.init(seed, config);
  const runner = new PhysicsRunner({ fps: VIDEO_FPS, subSteps });
  let thumbnailDataUrl: string | undefined;
  const thumbTargetFrame = Math.min(totalFrames - 1, Math.floor(totalFrames * 0.35));

  recorder.start(250);
  const frameIntervalMs = 1000 / VIDEO_FPS;
  const startWallMs = performance.now();

  try {
    for (let f = 0; f < totalFrames; f++) {
      throwIfAborted(signal);

      runner.stepFrame((subDt) => {
        sim.step(subDt, (event) => {
          if (audioCtx && masterBus) {
            scheduleSynthVoice(
              audioCtx,
              masterBus,
              audioCtx.currentTime + 0.004,
              event,
              config.scale ?? 'pentatonic',
              soundProfile
            );
          }
        });
      });

      sim.render(ctx, VIDEO_WIDTH, VIDEO_HEIGHT);
      if (f === thumbTargetFrame) {
        thumbnailDataUrl = captureThumbnail(canvas);
      }

      if (f % 4 === 0 || f === totalFrames - 1) {
        const done = (f + 1) / totalFrames;
        const remaining = Math.max(0, (totalFrames - f - 1) / VIDEO_FPS);
        onProgress?.({
          phase: 'rendering-video',
          progress: done * 0.95,
          currentFrame: f + 1,
          totalFrames,
          etaSeconds: remaining,
          method: 'mediarecorder',
        });
      }

      const targetTimeMs = startWallMs + (f + 1) * frameIntervalMs;
      const delayMs = targetTimeMs - performance.now();
      if (delayMs > 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      } else {
        await yieldToMainThread();
      }
    }

    recorder.stop();
    await stoppedPromise;

    const blob = new Blob(chunks, { type: mimeType });
    onProgress?.({
      phase: 'done',
      progress: 1,
      currentFrame: totalFrames,
      totalFrames,
      etaSeconds: 0,
      method: 'mediarecorder',
    });

    return {
      blob,
      mimeType,
      extension,
      method: 'mediarecorder',
      durationSec,
      totalFrames,
      thumbnailDataUrl,
    };
  } finally {
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (audioCtx) {
      void audioCtx.close();
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}

export async function exportSimulationVideo(options: ExportOptions): Promise<ExportResult> {
  options.onProgress?.({
    phase: 'preparing',
    progress: 0,
    currentFrame: 0,
    totalFrames: Math.max(1, Math.round(options.config.duration * VIDEO_FPS)),
    etaSeconds: null,
    method: 'webcodecs',
  });

  const caps = await detectExportCapabilities();
  if (caps.webCodecsSupported && caps.videoCodec) {
    return encodeWithWebCodecs(options, caps);
  }
  if (caps.mediaRecorderSupported) {
    return encodeWithMediaRecorder(options);
  }
  throw new Error(
    'Neither WebCodecs nor MediaRecorder canvas capture is supported in this browser.'
  );
}
