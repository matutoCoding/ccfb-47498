/**
 * db.ts — IndexedDB 持久化层
 * 数据库 scale-chromia-db：
 *   specimens : 标本档案（含翅面图片 Blob、分区、鳞片参数），keyPath = id
 *   meta      : 键值元数据（种子版本等），keyPath = key
 */
import type { Specimen } from '../core/types';

const DB_NAME = 'scale-chromia-db';
const DB_VERSION = 1;
const STORE_SPECIMENS = 'specimens';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SPECIMENS)) {
        const s = db.createObjectStore(STORE_SPECIMENS, { keyPath: 'id' });
        s.createIndex('code', 'code', { unique: false });
        s.createIndex('nameCn', 'nameCn', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const db = {
  async getAllSpecimens(): Promise<Specimen[]> {
    const all = await tx<Specimen[]>(STORE_SPECIMENS, 'readonly', (s) => s.getAll() as IDBRequest<Specimen[]>);
    return all.sort((a, b) => a.code.localeCompare(b.code, 'zh-Hans-CN'));
  },

  async getSpecimen(id: string): Promise<Specimen | undefined> {
    return tx<Specimen | undefined>(STORE_SPECIMENS, 'readonly', (s) => s.get(id) as IDBRequest<Specimen | undefined>);
  },

  async putSpecimen(spec: Specimen): Promise<void> {
    // objectURL 是运行时字段，不入库
    const { wingImage, ...rest } = spec;
    const record: Specimen = { ...rest, wingImage: wingImage ? { ...wingImage, url: undefined } : null };
    await tx(STORE_SPECIMENS, 'readwrite', (s) => s.put(record));
  },

  async bulkPutSpecimens(list: Specimen[]): Promise<void> {
    const database = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = database.transaction(STORE_SPECIMENS, 'readwrite');
      const s = t.objectStore(STORE_SPECIMENS);
      for (const spec of list) {
        const { wingImage, ...rest } = spec;
        s.put({ ...rest, wingImage: wingImage ? { ...wingImage, url: undefined } : null });
      }
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  async deleteSpecimen(id: string): Promise<void> {
    await tx(STORE_SPECIMENS, 'readwrite', (s) => s.delete(id));
  },

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    const row = await tx<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (s) =>
      s.get(key) as IDBRequest<{ key: string; value: T } | undefined>,
    );
    return row?.value;
  },

  async setMeta(key: string, value: unknown): Promise<void> {
    await tx(STORE_META, 'readwrite', (s) => s.put({ key, value }));
  },

  async clearAll(): Promise<void> {
    const database = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = database.transaction([STORE_SPECIMENS, STORE_META], 'readwrite');
      t.objectStore(STORE_SPECIMENS).clear();
      t.objectStore(STORE_META).clear();
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
};

/** 为已持久化的标本补建 wingImage ObjectURL */
export function attachImageUrl(spec: Specimen): Specimen {
  if (spec.wingImage?.blob && !spec.wingImage.url) {
    try {
      spec.wingImage.url = URL.createObjectURL(spec.wingImage.blob);
    } catch {
      /* ignore */
    }
  }
  return spec;
}
