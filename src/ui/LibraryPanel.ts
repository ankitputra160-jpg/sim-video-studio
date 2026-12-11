import { studioStorage, type SavedPreset, type SavedRender } from '../engine/storage';
import { getSimPlugin } from '../sims/registry';
import type { SimConfig } from '../sims/types';

export interface LibraryPanelCallbacks {
  getCurrentState: () => { simId: string; config: SimConfig };
  onLoadPreset: (simId: string, config: SimConfig) => void;
  onNotify: (message: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export class LibraryPanel {
  private presetsListEl: HTMLElement;
  private rendersListEl: HTMLElement;
  private previewVideoWrapEl: HTMLElement;
  private activeObjectUrl: string | null = null;
  private callbacks: LibraryPanelCallbacks;

  constructor(container: HTMLElement, callbacks: LibraryPanelCallbacks) {
    this.callbacks = callbacks;

    container.innerHTML = `
      <section class="card" style="margin-bottom: 14px;">
        <div class="card-title-row">
          <span class="card-title">Saved Presets (IndexedDB)</span>
          <button type="button" class="btn btn-sm btn-accent" data-action="save-preset">+ Save Current</button>
        </div>
        <div class="seed-row" style="margin-bottom: 10px;">
          <input type="text" class="text-input" placeholder="Preset name (e.g. Fast Neon 12-Ring)" data-role="preset-name" />
        </div>
        <div class="library-list" data-role="presets-list"></div>
      </section>

      <section class="card">
        <div class="card-title-row">
          <span class="card-title">Recent Rendered Videos</span>
        </div>
        <div data-role="video-player-wrap" style="margin-bottom: 10px;"></div>
        <div class="library-list" data-role="renders-list"></div>
      </section>
    `;

    this.presetsListEl = container.querySelector('[data-role="presets-list"]')!;
    this.rendersListEl = container.querySelector('[data-role="renders-list"]')!;
    this.previewVideoWrapEl = container.querySelector('[data-role="video-player-wrap"]')!;
    const nameInput = container.querySelector<HTMLInputElement>('[data-role="preset-name"]')!;

    container.querySelector('[data-action="save-preset"]')!.addEventListener('click', async () => {
      const { simId, config } = this.callbacks.getCurrentState();
      const plugin = getSimPlugin(simId);
      const label = nameInput.value.trim() || `${plugin.name} #${config.seed}`;
      await studioStorage.savePreset(label, simId, config);
      nameInput.value = '';
      this.callbacks.onNotify(`Saved preset "${label}"`);
      await this.refresh();
    });

    void this.refresh();
  }

  async refresh(): Promise<void> {
    const [presets, renders] = await Promise.all([
      studioStorage.listPresets().catch(() => [] as SavedPreset[]),
      studioStorage.listRenders().catch(() => [] as SavedRender[]),
    ]);

    this.renderPresets(presets);
    this.renderVideos(renders);
  }

  private renderPresets(presets: SavedPreset[]): void {
    if (presets.length === 0) {
      this.presetsListEl.innerHTML =
        '<div class="empty-hint">No saved presets yet. Customize a simulation and tap "+ Save Current".</div>';
      return;
    }

    this.presetsListEl.innerHTML = '';
    for (const preset of presets) {
      const plugin = getSimPlugin(preset.simId);
      const item = document.createElement('div');
      item.className = 'library-item';
      item.innerHTML = `
        <div class="library-item-left">
          <span style="font-size: 20px;">${plugin.icon}</span>
          <div class="library-info">
            <div class="library-name"></div>
            <div class="library-sub">${plugin.name} • Seed ${preset.config.seed} • ${preset.config.duration}s</div>
          </div>
        </div>
        <div class="library-actions">
          <button type="button" class="btn btn-sm btn-accent" data-act="load">Load</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="del">✕</button>
        </div>
      `;
      item.querySelector('.library-name')!.textContent = preset.name;
      item.querySelector('[data-act="load"]')!.addEventListener('click', () => {
        this.callbacks.onLoadPreset(preset.simId, preset.config);
        this.callbacks.onNotify(`Loaded "${preset.name}"`);
      });
      item.querySelector('[data-act="del"]')!.addEventListener('click', async () => {
        await studioStorage.deletePreset(preset.id);
        await this.refresh();
      });
      this.presetsListEl.appendChild(item);
    }
  }

  private renderVideos(renders: SavedRender[]): void {
    if (renders.length === 0) {
      this.rendersListEl.innerHTML =
        '<div class="empty-hint">No exported MP4s yet. Export your first 1080×1920 60fps video!</div>';
      return;
    }

    this.rendersListEl.innerHTML = '';
    for (const rec of renders) {
      const item = document.createElement('div');
      item.className = 'library-item';

      const thumbHtml = rec.thumbnailDataUrl
        ? `<img class="library-thumb" src="${rec.thumbnailDataUrl}" alt="preview" />`
        : `<div class="library-thumb"></div>`;

      item.innerHTML = `
        <div class="library-item-left">
          ${thumbHtml}
          <div class="library-info">
            <div class="library-name"></div>
            <div class="library-sub">${rec.simName} • ${rec.duration}s • ${formatBytes(rec.sizeBytes)} • ${rec.extension.toUpperCase()}</div>
          </div>
        </div>
        <div class="library-actions">
          <button type="button" class="btn btn-sm" data-act="play">▶</button>
          <button type="button" class="btn btn-sm btn-accent" data-act="dl">↓</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="del">✕</button>
        </div>
      `;
      item.querySelector('.library-name')!.textContent = rec.title || `${rec.simName} #${rec.seed}`;

      item.querySelector('[data-act="play"]')!.addEventListener('click', () => {
        if (this.activeObjectUrl) URL.revokeObjectURL(this.activeObjectUrl);
        this.activeObjectUrl = URL.createObjectURL(rec.blob);
        this.previewVideoWrapEl.innerHTML = `
          <video class="export-video-preview" controls autoplay playsinline loop src="${this.activeObjectUrl}"></video>
        `;
      });

      item.querySelector('[data-act="dl"]')!.addEventListener('click', () => {
        triggerDownload(rec.blob, `${rec.simId}_seed-${rec.seed}.${rec.extension}`);
      });

      item.querySelector('[data-act="del"]')!.addEventListener('click', async () => {
        await studioStorage.deleteRender(rec.id);
        await this.refresh();
      });

      this.rendersListEl.appendChild(item);
    }
  }
}
