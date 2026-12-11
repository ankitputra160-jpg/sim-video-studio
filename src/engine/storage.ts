import type { SimConfig } from '../sims/types';

export interface SavedPreset {
  id: string;
  name: string;
  simId: string;
  config: SimConfig;
  createdAt: number;
  updatedAt: number;
}

export interface SavedRender {
  id: string;
  simId: string;
  simName: string;
  title: string;
  seed: number;
  duration: number;
  mimeType: string;
  extension: string;
  method: 'webcodecs' | 'mediarecorder';
  sizeBytes: number;
  createdAt: number;
  thumbnailDataUrl?: string;
  blob: Blob;
}

const DB_NAME = 'SimVideoStudioDB';
const DB_VERSION = 1;
const STORE_PRESETS = 'presets';
const STORE_RENDERS = 'renders';
const MAX_RENDERS = 10;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        const presetStore = db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
        presetStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_RENDERS)) {
        const renderStore = db.createObjectStore(STORE_RENDERS, { keyPath: 'id' });
        renderStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class SimStudioStorage {
  async savePreset(
    name: string,
    simId: string,
    config: SimConfig,
    existingId?: string
  ): Promise<SavedPreset> {
    const now = Date.now();
    const preset: SavedPreset = {
      id: existingId ?? `preset_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim() || `${simId} #${config.seed}`,
      simId,
      config: { ...config },
      createdAt: now,
      updatedAt: now,
    };

    if (!isIndexedDbAvailable()) return preset;

    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      tx.objectStore(STORE_PRESETS).put(preset);
      await txDone(tx);
      return preset;
    } finally {
      db.close();
    }
  }

  async listPresets(): Promise<SavedPreset[]> {
    if (!isIndexedDbAvailable()) return [];
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readonly');
      const items = await reqToPromise<SavedPreset[]>(tx.objectStore(STORE_PRESETS).getAll());
      return items.sort((a, b) => b.updatedAt - a.updatedAt);
    } finally {
      db.close();
    }
  }

  async deletePreset(id: string): Promise<void> {
    if (!isIndexedDbAvailable()) return;
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      tx.objectStore(STORE_PRESETS).delete(id);
      await txDone(tx);
    } finally {
      db.close();
    }
  }

  async saveRender(render: Omit<SavedRender, 'id' | 'createdAt'>): Promise<SavedRender> {
    const record: SavedRender = {
      ...render,
      id: `render_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
    };

    if (!isIndexedDbAvailable()) return record;

    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_RENDERS, 'readwrite');
      const store = tx.objectStore(STORE_RENDERS);
      store.put(record);
      await txDone(tx);

      // Prune older renders beyond MAX_RENDERS
      const all = await this.listRenders();
      if (all.length > MAX_RENDERS) {
        const toDelete = all.slice(MAX_RENDERS);
        const pruneTx = db.transaction(STORE_RENDERS, 'readwrite');
        const pruneStore = pruneTx.objectStore(STORE_RENDERS);
        for (const old of toDelete) {
          pruneStore.delete(old.id);
        }
        await txDone(pruneTx);
      }
      return record;
    } finally {
      db.close();
    }
  }

  async listRenders(): Promise<SavedRender[]> {
    if (!isIndexedDbAvailable()) return [];
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_RENDERS, 'readonly');
      const items = await reqToPromise<SavedRender[]>(tx.objectStore(STORE_RENDERS).getAll());
      return items.sort((a, b) => b.createdAt - a.createdAt);
    } finally {
      db.close();
    }
  }

  async deleteRender(id: string): Promise<void> {
    if (!isIndexedDbAvailable()) return;
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_RENDERS, 'readwrite');
      tx.objectStore(STORE_RENDERS).delete(id);
      await txDone(tx);
    } finally {
      db.close();
    }
  }
}

export const studioStorage = new SimStudioStorage();
