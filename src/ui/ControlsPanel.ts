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
  private activeCategory: 'all' | 'physics' | 'visual' | 'sim' = 'all';

  private currentSimId: string;
  private currentConfig: SimConfig;
  private callbacks: ControlsPanelCallbacks;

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

    // 1. Game Selector Card
    const simCard = document.createElement('section');
    simCard.className = 'card';
    simCard.innerHTML = `
      <div class="card-title-row">
        <span class="card-title">1. Simulation Mode (${listSimPlugins().length} Games)</span>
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
      <div class="tab-bar" style="margin-bottom: 14px; grid-template-columns: repeat(4, 1fr);" data-role="cat-tabs">
        <button type="button" class="tab-btn active" data-cat="all">All</button>
        <button type="button" class="tab-btn" data-cat="visual">Style</button>
        <button type="button" class="tab-btn" data-cat="physics">Physics</button>
        <button type="button" class="tab-btn" data-cat="sim">Mode</button>
      </div>
      <div class="params-grid" data-role="dynamic-fields"></div>
    `;
    container.appendChild(paramsCard);

    this.seedInputEl = paramsCard.querySelector('[data-role="seed-input"]')!;
    this.dynamicFieldsEl = paramsCard.querySelector('[data-role="dynamic-fields"]')!;

    this.seedInputEl.addEventListener('change', () => {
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
    this.renderFields();
  }

  update(simId: string, config: SimConfig): void {
    this.currentSimId = simId;
    this.currentConfig = { ...config };
    this.renderSimCards();
    this.syncSeedInput();
    this.renderFields();
  }

  private syncSeedInput(): void {
    this.seedInputEl.value = String(this.currentConfig.seed);
  }

  private renderSimCards(): void {
    const plugins = listSimPlugins();
    this.simSelectorEl.innerHTML = '';
    for (const plugin of plugins) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sim-card${plugin.id === this.currentSimId ? ' selected' : ''}`;
      btn.innerHTML = `
        <div class="sim-card-head">
          <span>${plugin.icon}</span>
          <span>${plugin.name}</span>
        </div>
        <div class="sim-card-desc">${plugin.tagline}</div>
      `;
      btn.addEventListener('click', () => {
        if (plugin.id !== this.currentSimId) {
          this.callbacks.onSelectSim(plugin.id);
        }
      });
      this.simSelectorEl.appendChild(btn);
    }
  }

  private renderFields(): void {
    const schema = getSchemaForPlugin(this.currentSimId);
    const filtered =
      this.activeCategory === 'all'
        ? schema
        : schema.filter((f) => f.category === this.activeCategory);

    this.dynamicFieldsEl.innerHTML = '';
    for (const field of filtered) {
      this.dynamicFieldsEl.appendChild(this.createFieldElement(field));
    }
  }

  private createFieldElement(field: ParamSchemaField): HTMLElement {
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
      input.min = String(field.min ?? 0);
      input.max = String(field.max ?? 100);
      input.step = String(field.step ?? 1);
      input.value = String(numVal);

      input.addEventListener('input', () => {
        const val = Number(input.value);
        valSpan.textContent = `${val}${unit}`;
        this.currentConfig = { ...this.currentConfig, [field.key]: val };
        this.callbacks.onConfigChange({ ...this.currentConfig });
      });

      wrap.append(header, input);
      return wrap;
    }

    if (field.type === 'select') {
      const header = document.createElement('div');
      header.className = 'field-header';
      header.innerHTML = `<span>${field.label}</span>`;

      const select = document.createElement('select');
      select.className = 'select-input';
      for (const opt of field.options ?? []) {
        const optEl = document.createElement('option');
        optEl.value = opt.value;
        optEl.textContent = opt.label;
        if (String(rawVal) === opt.value) optEl.selected = true;
        select.appendChild(optEl);
      }

      select.addEventListener('change', () => {
        this.currentConfig = { ...this.currentConfig, [field.key]: select.value };
        this.callbacks.onConfigChange({ ...this.currentConfig });
      });

      wrap.append(header, select);
      return wrap;
    }

    if (field.type === 'boolean') {
      const row = document.createElement('label');
      row.className = 'toggle-row';
      row.innerHTML = `
        <span style="font-size:13px;font-weight:600;">${field.label}</span>
        <span class="switch">
          <input type="checkbox" ${rawVal ? 'checked' : ''} />
          <span class="switch-slider"></span>
        </span>
      `;
      const checkbox = row.querySelector('input')!;
      checkbox.addEventListener('change', () => {
        this.currentConfig = { ...this.currentConfig, [field.key]: checkbox.checked };
        this.callbacks.onConfigChange({ ...this.currentConfig });
      });
      wrap.appendChild(row);
      return wrap;
    }

    // Text field
    const header = document.createElement('div');
    header.className = 'field-header';
    header.innerHTML = `<span>${field.label}</span>`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'text-input';
    input.value = String(rawVal ?? '');
    if (field.placeholder) input.placeholder = field.placeholder;

    input.addEventListener('input', () => {
      this.currentConfig = { ...this.currentConfig, [field.key]: input.value };
      this.callbacks.onConfigChange({ ...this.currentConfig });
    });

    wrap.append(header, input);
    return wrap;
  }
}
