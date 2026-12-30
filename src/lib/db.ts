import type {
  EpisodeProject,
  HistoryEntry,
  ReferenceSample,
  StudioSettings,
  VoiceProfile,
} from '../types/studio';

const DB_NAME = 'sain-voice-studio-db';
const DB_VERSION = 1;

const STORES = {
  episodes: 'episodes',
  profiles: 'voiceProfiles',
  samples: 'referenceSamples',
  history: 'history',
  settings: 'settings',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.episodes)) {
        db.createObjectStore(STORES.episodes, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.profiles)) {
        db.createObjectStore(STORES.profiles, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.samples)) {
        db.createObjectStore(STORES.samples, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.history)) {
        db.createObjectStore(STORES.history, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putItem<T>(storeName: string, value: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteItem(storeName: string, id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const studioDB = {
  // Episodes
  getEpisodes: () => getAll<EpisodeProject>(STORES.episodes),
  saveEpisode: (ep: EpisodeProject) => putItem(STORES.episodes, ep),
  deleteEpisode: (id: string) => deleteItem(STORES.episodes, id),

  // Voice Profiles
  getProfiles: () => getAll<VoiceProfile>(STORES.profiles),
  saveProfile: (profile: VoiceProfile) => putItem(STORES.profiles, profile),
  deleteProfile: (id: string) => deleteItem(STORES.profiles, id),

  // Reference Audio Samples
  getSamples: () => getAll<ReferenceSample>(STORES.samples),
  saveSample: (sample: ReferenceSample) => putItem(STORES.samples, sample),
  deleteSample: (id: string) => deleteItem(STORES.samples, id),

  // Generation History
  getHistory: () => getAll<HistoryEntry>(STORES.history),
  saveHistory: (entry: HistoryEntry) => putItem(STORES.history, entry),
  deleteHistory: (id: string) => deleteItem(STORES.history, id),

  // Settings
  async getSettings(): Promise<StudioSettings | null> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.settings, 'readonly');
      const req = tx.objectStore(STORES.settings).get('studio_settings');
      req.onsuccess = () => resolve(req.result?.value ?? null);
      req.onerror = () => reject(req.error);
    });
  },
  async saveSettings(settings: StudioSettings): Promise<void> {
    return putItem(STORES.settings, { key: 'studio_settings', value: settings });
  },

  async estimateStorageUsage(): Promise<{ usedBytes: number; quotaBytes: number }> {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usedBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
      };
    }
    return { usedBytes: 0, quotaBytes: 0 };
  },

  async clearAll(): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const names = Object.values(STORES);
      const tx = db.transaction(names, 'readwrite');
      for (const name of names) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

export async function exportFullBackupJson(): Promise<Blob> {
  const [episodes, profiles, settings] = await Promise.all([
    studioDB.getEpisodes(),
    studioDB.getProfiles(),
    studioDB.getSettings(),
  ]);

  // Metadata backup (keeps JSON compact and portable)
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    app: 'SAIN Voice Studio',
    episodes: episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map(({ audio: _a, history: _h, ...rest }) => rest),
    })),
    profiles,
    settings,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}
