// The ONE IndexedDB connection for ClayPen (`claypen-db`).
//
// Three object stores live in it:
//   claypen-assets   (keyPath `assetId`)  imported meshes, owned by `src/assets/assetStore.ts`
//   claypen-projects (keyPath `id`)       saved toys, owned by `projectStorage.ts`
//   claypen-meta     (keyPath `key`)      small bookkeeping values (the active project id)
//
// Version 1 only had `claypen-assets`; version 2 ADDS the other two and never touches the first,
// so every mesh a child already imported survives the upgrade. Everything here is best effort and
// never throws: when IndexedDB is unavailable (Vitest, Safari Private Browsing, a blocked or
// broken database) `openClayPenDb()` resolves `null` and callers fall back to memory.

export const DB_NAME = 'claypen-db';
export const DB_VERSION = 2;
export const STORE_ASSETS = 'claypen-assets';
export const STORE_PROJECTS = 'claypen-projects';
export const STORE_META = 'claypen-meta';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let openHandle: IDBDatabase | null = null;

function upgrade(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_ASSETS)) {
    db.createObjectStore(STORE_ASSETS, { keyPath: 'assetId' });
  }
  if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
    db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(STORE_META)) {
    db.createObjectStore(STORE_META, { keyPath: 'key' });
  }
}

/** Opens (once) and returns the shared database, or `null` when storage is unavailable. */
export function openClayPenDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => upgrade(request.result);
      request.onsuccess = () => {
        const db = request.result;
        // Another tab upgrading (or the browser reclaiming storage) must never wedge this one.
        db.onversionchange = () => {
          db.close();
          if (openHandle === db) openHandle = null;
          dbPromise = null;
        };
        db.onclose = () => {
          if (openHandle === db) openHandle = null;
          dbPromise = null;
        };
        openHandle = db;
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * The already-open connection, if any. Lets `pagehide` / `visibilitychange` flushes start their
 * write transaction synchronously (no awaiting a promise while the page is going away).
 */
export function getOpenDb(): IDBDatabase | null {
  return openHandle;
}

/** Forgets the cached connection so the next call reopens (Vitest only). */
export function resetDbForTests(): void {
  openHandle?.close();
  openHandle = null;
  dbPromise = null;
}
