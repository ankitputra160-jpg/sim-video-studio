import { LiveAudioEngine } from '../engine/audio';
import {
  DEFAULT_SUBSTEPS,
  VIDEO_FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  detectExportCapabilities,
  exportSimulationVideo,
  type ExportCapabilities,
  type ExportProgress,
} from '../engine/exporter';
import { PhysicsRunner } from '../engine/physics';
import { studioStorage } from '../engine/storage';
import { getDefaultConfig, getSimPlugin, listSimPlugins, randomizeConfig } from '../sims/registry';
import type { SimConfig, Simulation } from '../sims/types';
import { ControlsPanel } from './ControlsPanel';
import { LibraryPanel } from './LibraryPanel';
import { createSafeZoneOverlay } from './SafeZoneOverlay';

export class StudioApp {
  private root: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private safeZoneEl!: HTMLElement;

  private timeLabelEl!: HTMLElement;
  private frameLabelEl!: HTMLElement;
  private stageProgressFillEl!: HTMLElement;
  private playBtnEl!: HTMLButtonElement;
  private muteBtnEl!: HTMLButtonElement;
  private safeZoneBtnEl!: HTMLButtonElement;
  private capPillEl!: HTMLElement;

  private exportBtnEl!: HTMLButtonElement;
  private quickExportBtnEl!: HTMLButtonElement;
  private exportProgressCardEl!: HTMLElement;
  private exportPhaseEl!: HTMLElement;
  private exportPctEl!: HTMLElement;
  private exportFillEl!: HTMLElement;
  private exportMetaEl!: HTMLElement;
  private exportCancelBtnEl!: HTMLButtonElement;
  private exportResultCardEl!: HTMLElement;

  private controlsTabEl!: HTMLElement;
  private exportTabEl!: HTMLElement;
  private libraryTabEl!: HTMLElement;

  private controlsPanel!: ControlsPanel;
  private libraryPanel!: LibraryPanel;

  private simId = 'ringEscape';
  private config: SimConfig = getDefaultConfig('ringEscape');
  private sim: Simulation = getSimPlugin('ringEscape').create();
  private runner = new PhysicsRunner({ fps: VIDEO_FPS, subSteps: DEFAULT_SUBSTEPS });
  private audio = new LiveAudioEngine();

  private previewScale = 1;
  private playing = true;
  private exporting = false;
  private safeZoneVisible = false;
  private rafId: number | null = null;
  private activeRafLoops = 0;
  private simInitCount = 0;
  private lastTickMs = 0;
  private exportAbortController: AbortController | null = null;
  private lastResultUrl: string | null = null;
  private toastTimer: number | null = null;
  private toastEl!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.buildLayout();
    this.syncPreviewResolution(false);
    this.restartCleanSimulation();
    window.addEventListener('resize', () => this.syncPreviewResolution(true), { passive: true });
    void this.loadCapabilities();

    // Expose lightweight read-only diagnostics for automated E2E checks
    (window as unknown as Record<string, unknown>).__simStudioStats = () => ({
      simId: this.simId,
      rafId: this.rafId,
      activeRafLoops: this.activeRafLoops,
      simInitCount: this.simInitCount,
      frameCount: this.runner.frameCount,
      previewWidth: this.canvas.width,
      previewHeight: this.canvas.height,
      previewScale: this.previewScale,
      autoDuration: this.config.autoDuration !== false,
    });
  }

  private syncPreviewResolution(renderAfter = true): void {
    const isMobileViewport = window.innerWidth < 880;
    const nextScale = isMobileViewport ? 0.5 : 1.0;
    const targetW = Math.round(VIDEO_WIDTH * nextScale);
    const targetH = Math.round(VIDEO_HEIGHT * nextScale);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH || this.previewScale !== nextScale) {
      this.previewScale = nextScale;
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      if (renderAfter && this.simInitCount > 0) {
        this.renderCurrentFrame();
      }
    }
  }

  private renderCurrentFrame(): void {
    this.ctx.setTransform(this.previewScale, 0, 0, this.previewScale, 0, 0);
    this.ctx.globalAlpha = 1;
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.clearRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
    this.sim.render(this.ctx, VIDEO_WIDTH, VIDEO_HEIGHT);
  }

  private buildLayout(): void {
    const simCount = listSimPlugins().length;
    this.root.innerHTML = `
      <div class="studio-shell">
        <header class="studio-header">
          <div class="brand">
            <div class="brand-badge">9:16</div>
            <div>
              <div class="brand-title">SimVideo Studio</div>
              <div class="brand-sub">${simCount} Modes • 1080×1920 @ 60fps MP4</div>
            </div>
          </div>
          <div class="header-actions">
            <span class="cap-pill" data-role="cap-pill">Checking WebCodecs...</span>
            <button type="button" class="btn btn-accent btn-sm" data-action="quick-export">⬇ Export MP4</button>
          </div>
        </header>

        <main class="studio-main">
          <section class="stage-panel">
            <div class="preview-frame-wrap">
              <canvas class="preview-canvas" width="540" height="960"></canvas>
            </div>

            <div class="stage-toolbar">
              <div class="stage-progress-row">
                <span data-role="time-label">0.0s • Auto (cap 90s)</span>
                <span data-role="frame-label">Frame 0</span>
              </div>
              <div class="stage-bar-track">
                <div class="stage-bar-fill" data-role="stage-fill"></div>
              </div>
              <div class="stage-btn-row">
                <button type="button" class="btn" data-action="play-toggle">⏸ Pause</button>
                <button type="button" class="btn" data-action="restart">↺ Reset</button>
                <button type="button" class="btn" data-action="mute-toggle">🔊 100%</button>
                <button type="button" class="btn" data-action="safezone-toggle">📐 Safe</button>
              </div>
            </div>
          </section>

          <section class="controls-panel">
            <div class="tab-bar" data-role="main-tabs">
              <button type="button" class="tab-btn active" data-tab="studio">🎛 Studio</button>
              <button type="button" class="tab-btn" data-tab="export">🎬 Export</button>
              <button type="button" class="tab-btn" data-tab="library">💾 Library</button>
            </div>

            <div data-panel="studio"></div>

            <div data-panel="export" style="display: none;">
              <section class="card export-box">
                <div class="card-title-row">
                  <span class="card-title">Render 1080×1920 @ 60fps MP4</span>
                  <span class="field-value" data-role="export-spec">48kHz AAC + Full-HD</span>
                </div>
                <p style="margin: 0; font-size: 13px; color: var(--text-muted); line-height: 1.45;">
                  Pauses live preview and steps physics deterministically at exact <code>1/60s</code> intervals with OfflineAudioContext synthesis. When <strong>Auto Duration</strong> is ON, export stops cleanly right on the game finale.
                </p>
                <button type="button" class="btn btn-accent" style="width: 100%; padding: 13px;" data-action="start-export">
                  🎬 Render & Export MP4
                </button>

                <div class="export-progress-card" data-role="export-progress" style="display: none;">
                  <div class="field-header">
                    <span data-role="export-phase">Preparing...</span>
                    <span class="field-value" data-role="export-pct">0%</span>
                  </div>
                  <div class="export-bar-track">
                    <div class="export-bar-fill" data-role="export-fill"></div>
                  </div>
                  <div class="export-meta">
                    <span data-role="export-meta">Frame 0 / 0</span>
                    <button type="button" class="btn btn-sm btn-danger" data-action="cancel-export">Cancel</button>
                  </div>
                </div>

                <div class="export-result-card" data-role="export-result" style="display: none;"></div>
              </section>
            </div>

            <div data-panel="library" style="display: none;"></div>
          </section>
        </main>
      </div>
      <div class="status-toast" data-role="toast"></div>
    `;

    this.canvas = this.root.querySelector('.preview-canvas')!;
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.safeZoneEl = createSafeZoneOverlay();
    this.canvas.parentElement!.appendChild(this.safeZoneEl);

    this.timeLabelEl = this.root.querySelector('[data-role="time-label"]')!;
    this.frameLabelEl = this.root.querySelector('[data-role="frame-label"]')!;
    this.stageProgressFillEl = this.root.querySelector('[data-role="stage-fill"]')!;
    this.playBtnEl = this.root.querySelector('[data-action="play-toggle"]')!;
    this.muteBtnEl = this.root.querySelector('[data-action="mute-toggle"]')!;
    this.safeZoneBtnEl = this.root.querySelector('[data-action="safezone-toggle"]')!;
    this.capPillEl = this.root.querySelector('[data-role="cap-pill"]')!;
    this.toastEl = this.root.querySelector('[data-role="toast"]')!;

    this.controlsTabEl = this.root.querySelector('[data-panel="studio"]')!;
    this.exportTabEl = this.root.querySelector('[data-panel="export"]')!;
    this.libraryTabEl = this.root.querySelector('[data-panel="library"]')!;

    this.exportBtnEl = this.root.querySelector('[data-action="start-export"]')!;
    this.quickExportBtnEl = this.root.querySelector('[data-action="quick-export"]')!;
    this.exportProgressCardEl = this.root.querySelector('[data-role="export-progress"]')!;
    this.exportPhaseEl = this.root.querySelector('[data-role="export-phase"]')!;
    this.exportPctEl = this.root.querySelector('[data-role="export-pct"]')!;
    this.exportFillEl = this.root.querySelector('[data-role="export-fill"]')!;
    this.exportMetaEl = this.root.querySelector('[data-role="export-meta"]')!;
    this.exportCancelBtnEl = this.root.querySelector('[data-action="cancel-export"]')!;
    this.exportResultCardEl = this.root.querySelector('[data-role="export-result"]')!;

    this.controlsPanel = new ControlsPanel(this.controlsTabEl, this.simId, this.config, {
      onSelectSim: (simId) => this.selectSim(simId),
      onConfigChange: (next) => this.applyConfig(next),
      onRandomizeAll: () => this.handleRandomizeAll(),
      onNewSeed: () => this.handleNewSeed(),
    });

    this.libraryPanel = new LibraryPanel(this.libraryTabEl, {
      getCurrentState: () => ({ simId: this.simId, config: { ...this.config } }),
      onLoadPreset: (simId, config) => {
        this.simId = simId;
        this.config = {
          ...getDefaultConfig(simId),
          ...config,
        };
        this.controlsPanel.update(this.simId, this.config);
        this.restartCleanSimulation();
        this.switchMainTab('studio');
      },
      onNotify: (msg) => this.showToast(msg),
    });

    const mainTabs = this.root.querySelector('[data-role="main-tabs"]')!;
    mainTabs.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tab]');
      if (!btn) return;
      this.switchMainTab(btn.dataset.tab as 'studio' | 'export' | 'library');
    });

    const unlockAudio = () => {
      void this.audio.resume();
    };
    for (const evt of ['pointerdown', 'touchstart', 'click', 'keydown'] as const) {
      document.addEventListener(evt, unlockAudio, { capture: true, passive: true });
    }

    this.playBtnEl.addEventListener('click', () => {
      void this.audio.resume();
      this.playing = !this.playing;
      this.audio.setPlaying(this.playing);
      this.playBtnEl.textContent = this.playing ? '⏸ Pause' : '▶ Play';
      if (this.playing) {
        this.startRaf();
      } else {
        this.stopRaf();
      }
    });

    this.root.querySelector('[data-action="restart"]')!.addEventListener('click', () => {
      void this.audio.resume();
      this.restartCleanSimulation();
    });

    this.muteBtnEl.addEventListener('click', () => {
      void this.audio.resume();
      this.audio.setMuted(!this.audio.isMuted);
      this.muteBtnEl.textContent = this.audio.isMuted ? '🔇 Muted' : '🔊 100%';
      this.muteBtnEl.classList.toggle('btn-active', !this.audio.isMuted);
    });
    this.muteBtnEl.classList.add('btn-active');

    this.safeZoneBtnEl.addEventListener('click', () => {
      this.safeZoneVisible = !this.safeZoneVisible;
      this.safeZoneEl.classList.toggle('active', this.safeZoneVisible);
      this.safeZoneBtnEl.classList.toggle('btn-active', this.safeZoneVisible);
    });

    this.quickExportBtnEl.addEventListener('click', () => {
      this.switchMainTab('export');
      if (!this.exporting) void this.startExport();
    });

    this.exportBtnEl.addEventListener('click', () => {
      if (!this.exporting) void this.startExport();
    });

    this.exportCancelBtnEl.addEventListener('click', () => {
      this.exportAbortController?.abort();
    });
  }

  private switchMainTab(tab: 'studio' | 'export' | 'library'): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    this.controlsTabEl.style.display = tab === 'studio' ? '' : 'none';
    this.exportTabEl.style.display = tab === 'export' ? '' : 'none';
    this.libraryTabEl.style.display = tab === 'library' ? '' : 'none';
    if (tab === 'library') {
      void this.libraryPanel.refresh();
    }
  }

  private async loadCapabilities(): Promise<void> {
    const caps: ExportCapabilities = await detectExportCapabilities();
    if (caps.preferredMethod === 'webcodecs') {
      this.capPillEl.textContent = `WebCodecs Ready (${caps.audioCodec?.toUpperCase() ?? 'Video'})`;
    } else if (caps.preferredMethod === 'mediarecorder') {
      this.capPillEl.textContent = 'MediaRecorder Fallback';
    } else {
      this.capPillEl.textContent = 'Export Unsupported';
    }
  }

  private selectSim(simId: string): void {
    this.simId = simId;
    this.config = getDefaultConfig(simId);
    this.controlsPanel.update(this.simId, this.config);
    this.restartCleanSimulation();
  }

  private applyConfig(nextConfig: SimConfig): void {
    this.config = { ...nextConfig };
    this.restartCleanSimulation();
  }

  private handleNewSeed(): void {
    const seed = Math.floor(Math.random() * 999999) + 1;
    this.config = { ...this.config, seed };
    this.controlsPanel.update(this.simId, this.config);
    this.restartCleanSimulation();
  }

  private handleRandomizeAll(): void {
    const seed = Math.floor(Math.random() * 0x7fffffff) + 1;
    const prevAuto = this.config.autoDuration;
    this.config = {
      ...randomizeConfig(this.simId, seed),
      autoDuration: prevAuto,
    };
    this.controlsPanel.update(this.simId, this.config);
    this.restartCleanSimulation();
    this.showToast(`Randomized ${getSimPlugin(this.simId).name} (Seed ${this.config.seed})`);
  }

  /**
   * Guarantees zero stacked RAF loops, zero overlapping audio loops,
   * clean canvas transform/composite state, and exact single sim.init().
   */
  private restartCleanSimulation(): void {
    this.stopRaf();
    this.audio.stopAll();
    this.runner.reset();

    const plugin = getSimPlugin(this.simId);
    this.audio.setScale(this.config.scale ?? 'pentatonic');
    this.audio.setProfile(plugin.soundProfile);

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    this.sim = plugin.create();
    this.sim.init(this.config.seed, this.config);
    this.simInitCount++;
    this.renderCurrentFrame();
    this.updateStageReadout();

    if (this.playing && !this.exporting) {
      this.startRaf();
    }
  }

  private updateStageReadout(): void {
    const simTime = this.runner.simTime;
    const autoOn = this.config.autoDuration !== false;
    const targetDur = Math.max(1, autoOn ? this.config.maxDuration ?? 90 : this.config.duration);
    const pct = Math.min(100, (simTime / targetDur) * 100);
    this.timeLabelEl.textContent = autoOn
      ? `${simTime.toFixed(1)}s • Auto (cap ${targetDur}s)`
      : `${simTime.toFixed(1)}s / ${targetDur.toFixed(1)}s`;
    this.frameLabelEl.textContent = `Frame ${this.runner.frameCount}`;
    this.stageProgressFillEl.style.width = `${pct}%`;
  }

  private startRaf(): void {
    // Always guarantee a single active RAF loop
    this.stopRaf();
    this.lastTickMs = 0;

    const tick = (nowMs: number) => {
      if (this.rafId === null) return;
      if (this.exporting || !this.playing) {
        this.rafId = null;
        this.activeRafLoops = 0;
        this.lastTickMs = 0;
        return;
      }

      if (this.lastTickMs === 0) {
        this.lastTickMs = nowMs;
      }
      const elapsedSec = Math.min(0.05, Math.max(0, (nowMs - this.lastTickMs) / 1000));
      this.lastTickMs = nowMs;

      const stepped = this.runner.advanceRealtime(elapsedSec, (subDt) => {
        this.sim.step(subDt, (event) => {
          this.audio.trigger(event);
        });
      });

      if (stepped > 0) {
        const autoOn = this.config.autoDuration !== false;
        const limitSec = autoOn ? Math.max(5, this.config.maxDuration ?? 90) : Math.max(1, this.config.duration);
        const reachedEnd = autoOn
          ? (this.runner.simTime >= 1.0 && this.sim.isFinished()) || this.runner.simTime >= limitSec
          : this.runner.simTime >= limitSec;

        if (reachedEnd) {
          this.restartCleanSimulation();
          return;
        }
        this.renderCurrentFrame();
        this.updateStageReadout();
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.activeRafLoops = 1;
    this.rafId = requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.activeRafLoops = 0;
    this.lastTickMs = 0;
  }

  private async startExport(): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    const wasPlaying = this.playing;

    this.stopRaf();
    this.audio.setPlaying(false);
    this.audio.stopAll();
    this.exportAbortController = new AbortController();

    this.exportBtnEl.disabled = true;
    this.quickExportBtnEl.disabled = true;
    this.exportProgressCardEl.style.display = 'flex';
    this.exportResultCardEl.style.display = 'none';
    this.exportResultCardEl.innerHTML = '';

    const plugin = getSimPlugin(this.simId);

    try {
      const result = await exportSimulationVideo({
        createSimulation: () => plugin.create(),
        seed: this.config.seed,
        config: { ...this.config },
        soundProfile: plugin.soundProfile,
        subSteps: DEFAULT_SUBSTEPS,
        signal: this.exportAbortController.signal,
        onProgress: (p: ExportProgress) => this.renderExportProgress(p),
      });

      const saved = await studioStorage
        .saveRender({
          simId: this.simId,
          simName: plugin.name,
          title: this.config.titleText || `${plugin.name} #${this.config.seed}`,
          seed: this.config.seed,
          duration: Number(result.durationSec.toFixed(2)),
          mimeType: result.mimeType,
          extension: result.extension,
          method: result.method,
          sizeBytes: result.blob.size,
          thumbnailDataUrl: result.thumbnailDataUrl,
          blob: result.blob,
        })
        .catch(() => null);

      if (this.lastResultUrl) URL.revokeObjectURL(this.lastResultUrl);
      this.lastResultUrl = URL.createObjectURL(result.blob);
      const sizeMb = (result.blob.size / (1024 * 1024)).toFixed(2);
      const filename = `${this.simId}_seed-${this.config.seed}.${result.extension}`;
      const codecLabel =
        result.method === 'webcodecs'
          ? `H.264 + ${result.audioCodec?.toUpperCase() ?? 'Video'} • ${result.durationSec.toFixed(1)}s`
          : `MediaRecorder • ${result.durationSec.toFixed(1)}s`;

      this.exportResultCardEl.style.display = 'flex';
      this.exportResultCardEl.innerHTML = `
        <div class="field-header">
          <span style="color: var(--success); font-weight: 800;">✅ Export Complete (${sizeMb} MB)</span>
          <span class="field-value">${codecLabel}</span>
        </div>
        <video class="export-video-preview" controls playsinline loop src="${this.lastResultUrl}"></video>
        <a class="btn btn-accent" style="text-decoration: none;" href="${this.lastResultUrl}" download="${filename}">
          ⬇ Download ${filename}
        </a>
      `;

      if (saved) {
        void this.libraryPanel.refresh();
      }
      this.showToast(`Rendered ${filename} (${result.durationSec.toFixed(1)}s, ${sizeMb} MB)`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        this.showToast('Export cancelled');
      } else {
        console.error(err);
        this.exportResultCardEl.style.display = 'flex';
        this.exportResultCardEl.innerHTML = `
          <div style="color: var(--danger); font-size: 13px; font-weight: 700;">
            Export failed: ${(err as Error)?.message ?? String(err)}
          </div>
        `;
      }
    } finally {
      this.exporting = false;
      this.exportBtnEl.disabled = false;
      this.quickExportBtnEl.disabled = false;
      this.exportAbortController = null;
      this.playing = wasPlaying;
      this.audio.setPlaying(wasPlaying);
      if (wasPlaying) {
        this.startRaf();
      }
    }
  }

  private renderExportProgress(p: ExportProgress): void {
    const pct = Math.round(p.progress * 100);
    const phaseLabel =
      p.phase === 'preparing'
        ? 'Preparing 1080×1920 pipeline...'
        : p.phase === 'rendering-video'
        ? `Encoding frames (${p.method === 'webcodecs' ? 'WebCodecs H.264' : 'MediaRecorder'})`
        : p.phase === 'rendering-audio'
        ? 'Synthesizing 48kHz OfflineAudioContext...'
        : p.phase === 'muxing'
        ? 'Muxing MP4 container...'
        : 'Finalized!';

    this.exportPhaseEl.textContent = phaseLabel;
    this.exportPctEl.textContent = `${pct}%`;
    this.exportFillEl.style.width = `${pct}%`;
    const etaText = p.etaSeconds !== null && p.etaSeconds > 0.5 ? ` • ~${Math.ceil(p.etaSeconds)}s left` : '';
    const frameStatus = p.autoDuration
      ? `Frame ${p.currentFrame} (max ${p.totalFrames})`
      : `Frame ${p.currentFrame} / ${p.totalFrames}`;
    this.exportMetaEl.textContent = `${frameStatus}${etaText}`;
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2600);
  }
}
