import { createId } from '../core/math';
import { cloneWorld, WORLD_SCHEMA_VERSION } from '../core/worldManager';
import type { AppPreferences, WorldData, WorldSummary } from '../core/types';

const DB_NAME = 'wayscape_db_v1';
const DB_VERSION = 1;
const STORE_WORLDS = 'worlds';
const LS_FALLBACK_KEY = 'wayscape_worlds_fallback_v1';
const LS_PREFS_KEY = 'wayscape_prefs_v1';

interface StoredWorldRecord {
  id: string;
  summary: WorldSummary;
  data: WorldData;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  soundEnabled: true,
  showFlowOverlay: false,
  snapToGrid: false,
  gridSize: 20,
};

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return { ...DEFAULT_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: AppPreferences): void {
  try {
    localStorage.setItem(LS_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function buildWorldSummary(
  world: WorldData,
  thumbnailDataUrl?: string,
): WorldSummary {
  return {
    id: world.id,
    name: world.name,
    createdAt: world.createdAt,
    updatedAt: world.updatedAt,
    drivingSide: world.settings.drivingSide,
    roadCount: world.segments.length,
    propCount: world.props.length,
    widthMeters: Math.round(world.bounds.maxX - world.bounds.minX),
    heightMeters: Math.round(world.bounds.maxY - world.bounds.minY),
    thumbnailDataUrl,
  };
}

/**
 * Validate and normalize an imported WorldData JSON payload.
 */
export function validateWorldJson(raw: unknown): WorldData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<WorldData>;
  if (
    !obj.bounds ||
    typeof obj.bounds.minX !== 'number' ||
    typeof obj.bounds.maxX !== 'number' ||
    !obj.settings ||
    !Array.isArray(obj.nodes) ||
    !Array.isArray(obj.segments) ||
    !Array.isArray(obj.props)
  ) {
    return null;
  }

  const now = Date.now();
  return {
    id: createId('world'),
    version: WORLD_SCHEMA_VERSION,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Dunia Impor',
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: now,
    bounds: {
      minX: obj.bounds.minX,
      maxX: obj.bounds.maxX,
      minY: obj.bounds.minY,
      maxY: obj.bounds.maxY,
    },
    settings: {
      drivingSide: obj.settings.drivingSide === 'right' ? 'right' : 'left',
      timeOfDay: typeof obj.settings.timeOfDay === 'number' ? obj.settings.timeOfDay : 8.5,
      dayNightCycle: obj.settings.dayNightCycle !== false,
      realSecondsPerGameHour:
        typeof obj.settings.realSecondsPerGameHour === 'number'
          ? obj.settings.realSecondsPerGameHour
          : 18,
      weather:
        obj.settings.weather === 'rain' || obj.settings.weather === 'cloudy'
          ? obj.settings.weather
          : 'clear',
      autoWeather: Boolean(obj.settings.autoWeather),
      trafficCurve:
        obj.settings.trafficCurve && Array.isArray(obj.settings.trafficCurve.points)
          ? {
              presetId: obj.settings.trafficCurve.presetId ?? 'custom',
              points: obj.settings.trafficCurve.points.slice(0, 12),
            }
          : {
              presetId: 'balanced',
              points: [0.25, 0.18, 0.25, 0.72, 1.55, 1.05, 1.15, 1.0, 1.38, 1.72, 1.05, 0.52],
            },
    },
    nodes: obj.nodes,
    segments: obj.segments,
    props: obj.props,
  };
}

/**
 * Multi-world persistent storage powered by IndexedDB with automatic localStorage fallback.
 */
export class WorldStorage {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_WORLDS)) {
            db.createObjectStore(STORE_WORLDS, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private readFallbackMap(): Record<string, StoredWorldRecord> {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (!raw) return {};
      return JSON.parse(raw) as Record<string, StoredWorldRecord>;
    } catch {
      return {};
    }
  }

  private writeFallbackMap(map: Record<string, StoredWorldRecord>): void {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(map));
    } catch {
      // ignore
    }
  }

  async listWorlds(): Promise<WorldSummary[]> {
    const db = await this.openDb();
    if (!db) {
      const map = this.readFallbackMap();
      return Object.values(map)
        .map((r) => r.summary)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_WORLDS, 'readonly');
      const store = tx.objectStore(STORE_WORLDS);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as StoredWorldRecord[]) ?? [];
        const summaries = records
          .map((r) => r.summary)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(summaries);
      };
      req.onerror = () => resolve([]);
    });
  }

  async loadWorld(id: string): Promise<WorldData | null> {
    const db = await this.openDb();
    if (!db) {
      const map = this.readFallbackMap();
      return map[id] ? cloneWorld(map[id].data) : null;
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_WORLDS, 'readonly');
      const store = tx.objectStore(STORE_WORLDS);
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredWorldRecord | undefined;
        resolve(rec ? cloneWorld(rec.data) : null);
      };
      req.onerror = () => resolve(null);
    });
  }

  async saveWorld(world: WorldData, thumbnailDataUrl?: string): Promise<WorldSummary> {
    const copy = cloneWorld(world);
    copy.updatedAt = Date.now();

    // Preserve previous thumbnail if none passed
    let finalThumb = thumbnailDataUrl;
    if (!finalThumb) {
      const existingList = await this.listWorlds();
      finalThumb = existingList.find((w) => w.id === copy.id)?.thumbnailDataUrl;
    }

    const summary = buildWorldSummary(copy, finalThumb);
    const record: StoredWorldRecord = {
      id: copy.id,
      summary,
      data: copy,
    };

    const db = await this.openDb();
    if (!db) {
      const map = this.readFallbackMap();
      map[record.id] = record;
      this.writeFallbackMap(map);
      return summary;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_WORLDS, 'readwrite');
      const store = tx.objectStore(STORE_WORLDS);
      store.put(record);
      tx.oncomplete = () => resolve(summary);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteWorld(id: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      const map = this.readFallbackMap();
      delete map[id];
      this.writeFallbackMap(map);
      return;
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_WORLDS, 'readwrite');
      tx.objectStore(STORE_WORLDS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async duplicateWorld(id: string): Promise<WorldSummary | null> {
    const original = await this.loadWorld(id);
    if (!original) return null;
    const list = await this.listWorlds();
    const oldThumb = list.find((w) => w.id === id)?.thumbnailDataUrl;

    const copy = cloneWorld(original);
    copy.id = createId('world');
    copy.name = `${original.name} (Salinan)`;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    return this.saveWorld(copy, oldThumb);
  }

  exportWorldToFile(world: WorldData): void {
    const json = JSON.stringify(world, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = world.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'dunia-wayscape';
    a.href = url;
    a.download = `${safeName}.wayscape.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
