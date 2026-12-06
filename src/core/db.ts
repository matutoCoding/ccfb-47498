/**
 * IndexedDB 持久化。
 * 库 morpho-lab-db v1：
 *   specimens（keyPath id，含 PhotoBlob 结构化克隆）、
 *   settings（单例 id='app'）、
 *   meta（播种标记 id='seeded'）。
 */
import { DEFAULT_SETTINGS, type AppSettings, type Specimen } from '../types.ts';
import { buildSeedSpecimens } from './seeds.ts';

const DB_NAME = 'morpho-lab-db';
const DB_VERSION = 1;
const STORE_SPECIMENS = 'specimens';
const STORE_SETTINGS = 'settings';
const STORE_META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SPECIMENS)) db.createObjectStore(STORE_SPECIMENS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) db.createObjectStore(STORE_SETTINGS);
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

type ChangeListener = () => void;

class SpecimenDatabase {
  private db: IDBDatabase | null = null;
  private listeners = new Set<ChangeListener>();

  async ensure(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    this.db = await openDb();
    return this.db;
  }

  /** 首次启动写入 12 种测试标本。 */
  async seedIfEmpty(): Promise<boolean> {
    const db = await this.ensure();
    const seeded = await tx(db, STORE_META, 'readonly', (s) => s.get('seeded'));
    if (seeded) return false;
    const specimens = buildSeedSpecimens();
    const t = db.transaction([STORE_SPECIMENS, STORE_META], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      const sp = t.objectStore(STORE_SPECIMENS);
      for (const s of specimens) sp.put(s);
      t.objectStore(STORE_META).put(true, 'seeded');
    });
    this.emit();
    return true;
  }

  subscribe(fn: ChangeListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  async listAll(): Promise<Specimen[]> {
    const db = await this.ensure();
    const rows = await tx<Specimen[]>(db, STORE_SPECIMENS, 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async get(id: string): Promise<Specimen | undefined> {
    const db = await this.ensure();
    return tx<Specimen | undefined>(db, STORE_SPECIMENS, 'readonly', (s) => s.get(id));
  }

  async put(specimen: Specimen): Promise<void> {
    const db = await this.ensure();
    await tx(db, STORE_SPECIMENS, 'readwrite', (s) => s.put(specimen));
    this.emit();
  }

  async remove(id: string): Promise<void> {
    const db = await this.ensure();
    await tx(db, STORE_SPECIMENS, 'readwrite', (s) => s.delete(id));
    this.emit();
  }

  async getSettings(): Promise<AppSettings> {
    const db = await this.ensure();
    const v = await tx<AppSettings | undefined>(db, STORE_SETTINGS, 'readonly', (s) => s.get('app'));
    return v ?? structuredClone(DEFAULT_SETTINGS);
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = await this.ensure();
    await tx(db, STORE_SETTINGS, 'readwrite', (s) => s.put(settings, 'app'));
    this.emit();
  }

  /** 清空并重新播种（设置页的“重置演示数据”）。 */
  async resetToSeeds(): Promise<void> {
    const db = await this.ensure();
    const t = db.transaction([STORE_SPECIMENS, STORE_META], 'readwrite');
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.objectStore(STORE_SPECIMENS).clear();
      t.objectStore(STORE_META).delete('seeded');
    });
    await this.seedIfEmpty();
  }
}

export const specimenDb = new SpecimenDatabase();
