import { getSchemaForPlugin, listSimPlugins } from '../sims/registry';
import type { ParamSchemaField, SimConfig } from '../sims/types';

export interface ControlsPanelCallbacks {
  onSelectSim: (simId: string) => void;
  onConfigChange: (nextConfig: SimConfig) => void;
  onRandomizeAll: () => void;
  onNewSeed: () => void;
}

export class ControlsPanel {
  private simSelectorEl: HTMLElement;
  private seedInputEl: HTMLInputElement;
  private dynamicFieldsEl: HTMLElement;
  private autoHintEl: HTMLElement;
  private activeCategory: 'all' | 'physics' | 'visual' | 'sim' = 'all';

  private currentSimId: string;
  private currentConfig: SimConfig;
  private callbacks: ControlsPanelCallbacks;

  private simCardsAbort: AbortController | null = null;
  private fieldsAbort: AbortController | null = null;
  private debounceTimer: number | null = null;

  constructor(
    container: HTMLElement,
    initialSimId: string,
    initialConfig: SimConfig,
    callbacks: ControlsPanelCallbacks
  ) {
    this.currentSimId = initialSimId;
    this.currentConfig = { ...initialConfig };
    this.callbacks = callbacks;

    container.innerHTML = '';

    const plugins = listSimPlugins();

    // 1. Game Selector Card
    const simCard = document.createElement('section');
    simCard.className = 'card';
    simCard.innerHTML = `
      <div class="card-title-row">
        <span class="card-title">1. Simulation Mode (${plugins.length} Games)</span>
        <button type="button" class="btn btn-pink btn-sm" data-action="randomize-all">🎲 Randomize All</button>
      </div>
      <div class="sim-grid" data-role="sim-grid"></div>
    `;
    container.appendChild(simCard);

    this.simSelectorEl = simCard.querySelector('[data-role="sim-grid"]')!;
    simCard
      .querySelector('[data-action="randomize-all"]')!
      .addEventListener('click', () => this.callbacks.onRandomizeAll());

    // 2. Seed & Parameters Card
    const paramsCard = document.createElement('section');
    paramsCard.className = 'card';
    paramsCard.innerHTML = `
      <div class="card-title-row">
        <span class="card-title">2. Deterministic Seed & Parameters</span>
      </div>
      <div class="seed-row" style="margin-bottom: 12px;">
        <label class="seed-input-wrap">
          <span>SEED</span>
          <input type="number" min="1" max="4294967295" step="1" data-role="seed-input" />
        </label>
        <button type="button" class="btn" data-action="new-seed">🎲 New Seed</button>
      </div>
      <div class="tab-bar" style="margin-bottom: 10px; grid-template-columns: repeat(4, 1fr);" data-role="cat-tabs">
        <button type="button" class="tab-btn active" data-cat="all">All</button>
        <button type="button" class="tab-btn" data-cat="visual">Style</button>
        <button type="button" class="tab-btn" data-cat="physics">Physics</button>
        <button type="button" class="tab-btn" data-cat="sim">Mode</button>
      </div>
      <div data-role="auto-duration-badge" style="margin-bottom: 12px; font-size: 12px; padding: 7px 10px; border-radius: 9px; background: rgba(0, 245, 212, 0.08); border: 1px solid rgba(0, 245, 212, 0.25); color: var(--accent); font-weight: 700;"></div>
      <div class="params-grid" data-role="dynamic-fields"></div>
    `;
    container.appendChild(paramsCard);

    this.seedInputEl = paramsCard.querySelector('[data-role="seed-input"]')!;
    this.dynamicFieldsEl = paramsCard.querySelector('[data-role="dynamic-fields"]')!;
    this.autoHintEl = paramsCard.querySelector('[data-role="auto-duration-badge"]')!;

    this.seedInputEl.addEventListener('change', () => {
      this.clearDebounce();
      const parsed = Math.max(1, Math.floor(Number(this.seedInputEl.value) || 1));
      this.currentConfig = { ...this.currentConfig, seed: parsed };
      this.seedInputEl.value = String(parsed);
      this.callbacks.onConfigChange({ ...this.currentConfig });
    });

    paramsCard
      .querySelector('[data-action="new-seed"]')!
      .addEventListener('click', () => this.callbacks.onNewSeed());

    const catTabs = paramsCard.querySelector('[data-role="cat-tabs"]')!;
    catTabs.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-cat]');
      if (!btn) return;
      this.activeCategory = btn.dataset.cat as 'all' | 'physics' | 'visual' | 'sim';
      catTabs.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.renderFields();
    });

    this.renderSimCards();
    this.syncSeedInput();
    this.updateAutoDurationBadge();
    this.renderFields();
  }

  update(simId: string, config: SimConfig): void {
    this.clearDebounce();
    this.currentSimId = simId;
    this.currentConfig = { ...config };
    this.renderSimCards();
    this.syncSeedInput();
    this.updateAutoDurationBadge();
    this.renderFields();
  }

  private clearDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private scheduleDebouncedChange(): void {
    this.clearDebounce();
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      this.callbacks.onConfigChange({ ...this.currentConfig });
    }, 90);
  }

  private flushChangeNow(): void {
    this.clearDebounce();
    this.callbacks.onConfigChange({ ...this.currentConfig });
  }

  private syncSeedInput(): void {
    this.seedInputEl.value = String(this.currentConfig.seed);
  }

  private updateAutoDurationBadge(): void {
    const autoOn = this.currentConfig.autoDuration !== false;
    if (autoOn) {
      const cap = Math.round(Number(this.currentConfig.maxDuration ?? 45));
      this.autoHintEl.style.display = 'block';
      this.autoHintEl.textContent = `⚡ Auto Duration ON — Video ends automatically on game finale (cap ${cap}s)`;
    } else {
      this.autoHintEl.style.display = 'none';
    }
  }

  private renderSimCards(): void {
    const existing = this.simSelectorEl.querySelectorAll<HTMLButtonElement>('[data-sim-id]');
    if (existing.length > 0) {
      existing.forEach((btn) => {
        btn.classList.toggle('selected', btn.dataset.simId === this.currentSimId);
      });
      return;
    }

    this.simCardsAbort?.abort();
    this.simCardsAbort = new AbortController();
    const { signal } = this.simCardsAbort;

    const plugins = listSimPlugins();
    this.simSelectorEl.innerHTML = '';
    for (const plugin of plugins) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.simId = plugin.id;
      btn.className = `sim-card${plugin.id === this.currentSimId ? ' selected' : ''}`;
      btn.innerHTML = `
        <div class="sim-card-head">
          <span>${plugin.icon}</span>
          <span>${plugin.name}</span>
        </div>
        <div class="sim-card-desc">${plugin.tagline}</div>
      `;
      btn.addEventListener(
        'click',
        () => {
          if (plugin.id !== this.currentSimId) {
            this.clearDebounce();
            this.callbacks.onSelectSim(plugin.id);
          }
        },
        { signal }
      );
      this.simSelectorEl.appendChild(btn);
    }
  }

  private renderFields(): void {
    this.fieldsAbort?.abort();
    this.fieldsAbort = new AbortController();
    const { signal } = this.fieldsAbort;

    const autoOn = this.currentConfig.autoDuration !== false;
    const schema = getSchemaForPlugin(this.currentSimId).filter((f) => {
      if (autoOn && f.key === 'duration') return false;
      if (!autoOn && f.key === 'maxDuration') return false;
      return true;
    });

    const filtered =
      this.activeCategory === 'all'
        ? schema
        : schema.filter((f) => f.category === this.activeCategory);

    this.dynamicFieldsEl.innerHTML = '';
    for (const field of filtered) {
      this.dynamicFieldsEl.appendChild(this.createFieldElement(field, signal));
    }
  }

  private createFieldElement(field: ParamSchemaField, signal: AbortSignal): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const rawVal = this.currentConfig[field.key];

    if (field.type === 'range') {
      const numVal = Number(rawVal ?? field.min ?? 0);
      const unit = field.unit ?? '';
      const header = document.createElement('div');
      header.className = 'field-header';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = field.label;
      const valSpan = document.createElement('span');
      valSpan.className = 'field-value';
      valSpan.textContent = `${numVal}${unit}`;
      header.append(labelSpan, valSpan);

      const input = document.createElement('input');
      input.type = 'range';
      input.dataset.fieldKey = field.key;
      input.min = String(field.min ?? 0);
      input.max = String(field.max ?? 100);
      input.step = String(field.step ?? 1);
      input.value = String(numVal);

      input.addEventListener(
        'input',
        () => {
          const val = Number(input.value);
          valSpan.textContent = `${val}${unit}`;
          this.currentConfig = { ...this.currentConfig, [field.key]: val };
          if (field.key === 'maxDuration') {
            this.updateAutoDurationBadge();
          }
          this.scheduleDebouncedChange();
        },
        { signal }
      );

      input.addEventListener(
        'change',
        () => {
          const val = Number(input.value);
          valSpan.textContent = `${val}${unit}`;
          this.currentConfig = { ...this.currentConfig, [field.key]: val };
          if (field.key === 'maxDuration') {
            this.updateAutoDurationBadge();
          }
          this.flushChangeNow();
        },
        { signal }
      );

      wrap.append(header, input);
      return wrap;
    }

    if (field.type === 'select') {
      const header = document.createElement('div');
      header.className = 'field-header';
      header.innerHTML = `<span>${field.label}</span>`;

      const select = document.createElement('select');
      select.className = 'select-input';
      select.dataset.fieldKey = field.key;
      for (const opt of field.options ?? []) {
        const optEl = document.createElement('option');
        optEl.value = opt.value;
        optEl.textContent = opt.label;
        if (String(rawVal) === opt.value) optEl.selected = true;
        select.appendChild(optEl);
      }

      select.addEventListener(
        'change',
        () => {
          this.currentConfig = { ...this.currentConfig, [field.key]: select.value };
          this.flushChangeNow();
        },
        { signal }
      );

      wrap.append(header, select);
      return wrap;
    }

    if (field.type === 'boolean') {
      const row = document.createElement('label');
      row.className = 'toggle-row';
      row.innerHTML = `
        <span style="font-size:13px;font-weight:600;">${field.label}</span>
        <span class="switch">
          <input type="checkbox" data-field-key="${field.key}" ${rawVal ? 'checked' : ''} />
          <span class="switch-slider"></span>
        </span>
      `;
      const checkbox = row.querySelector('input')!;
      checkbox.addEventListener(
        'change',
        () => {
          this.currentConfig = { ...this.currentConfig, [field.key]: checkbox.checked };
          if (field.key === 'autoDuration') {
            this.updateAutoDurationBadge();
            this.renderFields();
          }
          this.flushChangeNow();
        },
        { signal }
      );
      wrap.appendChild(row);
      return wrap;
    }

    const header = document.createElement('div');
    header.className = 'field-header';
    header.innerHTML = `<span>${field.label}</span>`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'text-input';
    input.dataset.fieldKey = field.key;
    input.value = String(rawVal ?? '');
    if (field.placeholder) input.placeholder = field.placeholder;

    input.addEventListener(
      'input',
      () => {
        this.currentConfig = { ...this.currentConfig, [field.key]: input.value };
        this.scheduleDebouncedChange();
      },
      { signal }
    );

    input.addEventListener(
      'change',
      () => {
        this.currentConfig = { ...this.currentConfig, [field.key]: input.value };
        this.flushChangeNow();
      },
      { signal }
    );

    wrap.append(header, input);
    return wrap;
  }
}
