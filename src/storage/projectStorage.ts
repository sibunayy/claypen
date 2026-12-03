// Saved toys in IndexedDB (`claypen-projects`) with a graceful in-memory fallback.
//
// A record is the lightweight document (structured-cloned: parts, groups, sculpt bricks, paint
// strokes), a small thumbnail, and the `assetIds` of any imported meshes. The meshes themselves
// live ONCE in the content-addressed `AssetStore`; a toy only remembers which ones it needs.
//
// Every public function is async and NEVER rejects. When IndexedDB is unavailable (Vitest, Safari
// Private Browsing, a blocked or full database) the same API runs on a module-level Map, so the
// studio keeps working for the session and nothing in the UI has to care.
//
// Reads are migrated through `migrateDocument`, so an old or hand-edited record always opens
// cleanly (and an unreadable one is simply skipped instead of breaking the gallery).

import { migrateDocument, SCHEMA_VERSION } from '../core/document/migrate';
import type { ClayDocument } from '../core/document/types';
import { persistAssets } from '../assets/assetStore';
import { isMeshAssetShape } from '../core/sdf/importedMesh';
import { STORE_META, STORE_PROJECTS, getOpenDb, openClayPenDb } from './db';

export interface StoredProject {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly schemaVersion: number;
  /** `data:image/png` preview (≈320 px) or `null` until one has been captured. */
  readonly thumbnailDataUrl: string | null;
  readonly document: ClayDocument;
  /** Content-hash ids of the imported meshes the document references. */
  readonly assetIds: string[];
}

/** What the gallery lists: everything except the (heavy) document. */
export interface ProjectSummary {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly schemaVersion: number;
  readonly thumbnailDataUrl: string | null;
  readonly assetIds: string[];
  /** Number of clay parts (0 = a blank plate). */
  readonly partCount: number;
}

export interface SaveProjectInput {
  readonly id: string;
  readonly document: ClayDocument;
  /** Defaults to the document's title. */
  readonly title?: string;
  /** `string` sets it, `null` clears it, `undefined` keeps whatever is already stored. */
  readonly thumbnailDataUrl?: string | null;
  /** False keeps `updatedAt` as it was (a thumbnail-only refresh must not reorder the gallery). */
  readonly touchUpdatedAt?: boolean;
  /** Overrides `createdAt` for a brand-new record (imports, duplicates). */
  readonly createdAt?: number;
}

export const ACTIVE_PROJECT_KEY = 'activeProjectId';

const memoryProjects = new Map<string, StoredProject>();
const memoryMeta = new Map<string, string | null>();
/** createdAt + thumbnail of every record this session has seen, so a save never has to read first. */
const known = new Map<string, { createdAt: number; thumbnailDataUrl: string | null }>();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Imported-mesh ids a document references (sorted, unique). */
export function assetIdsOf(doc: ClayDocument): string[] {
  const ids = new Set<string>();
  for (const part of doc.parts) {
    if (isMeshAssetShape(part.shape) && part.params.assetId !== undefined) ids.add(part.params.assetId);
  }
  return [...ids].sort();
}

export function newProjectId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `toy-${crypto.randomUUID()}`;
    }
  } catch {
    // fall through to the timestamp id
  }
  return `toy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function summaryOf(record: StoredProject): ProjectSummary {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    schemaVersion: record.schemaVersion,
    thumbnailDataUrl: record.thumbnailDataUrl,
    assetIds: record.assetIds,
    partCount: record.document.parts.length,
  };
}

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates + migrates one raw stored value. `null` for anything unusable. */
function revive(value: unknown): StoredProject | null {
  if (!isRecordLike(value) || typeof value.id !== 'string' || value.id.length === 0) return null;
  let document: ClayDocument;
  try {
    document = migrateDocument(value.document);
  } catch {
    return null;
  }
  const now = Date.now();
  const createdAt = typeof value.createdAt === 'number' ? value.createdAt : now;
  const record: StoredProject = {
    id: value.id,
    title: typeof value.title === 'string' && value.title.trim().length > 0 ? value.title : document.title,
    createdAt,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : createdAt,
    schemaVersion: SCHEMA_VERSION,
    thumbnailDataUrl: typeof value.thumbnailDataUrl === 'string' ? value.thumbnailDataUrl : null,
    document,
    assetIds: assetIdsOf(document),
  };
  known.set(record.id, { createdAt: record.createdAt, thumbnailDataUrl: record.thumbnailDataUrl });
  return record;
}

// ---------------------------------------------------------------------------
// IndexedDB plumbing (every helper resolves, never rejects)
// ---------------------------------------------------------------------------

function requestResult<T>(request: IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(undefined);
  });
}

/** Starts a write on `db` right now (synchronously) and resolves when it settles. */
function putInto(db: IDBDatabase, storeName: string, value: unknown): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function getFrom(db: IDBDatabase, storeName: string, key: string): Promise<unknown> {
  try {
    return await requestResult(db.transaction(storeName, 'readonly').objectStore(storeName).get(key));
  } catch {
    return undefined;
  }
}

function deleteFrom(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function buildRecord(input: SaveProjectInput, existing: StoredProject | null): StoredProject {
  const now = Date.now();
  const seen = known.get(input.id);
  const title = (input.title ?? input.document.title).trim() || input.document.title;
  const touch = input.touchUpdatedAt !== false;
  const record: StoredProject = {
    id: input.id,
    title,
    createdAt: input.createdAt ?? existing?.createdAt ?? seen?.createdAt ?? now,
    updatedAt: touch ? now : (existing?.updatedAt ?? now),
    schemaVersion: SCHEMA_VERSION,
    thumbnailDataUrl:
      input.thumbnailDataUrl === undefined
        ? (existing?.thumbnailDataUrl ?? seen?.thumbnailDataUrl ?? null)
        : input.thumbnailDataUrl,
    document: input.document,
    assetIds: assetIdsOf(input.document),
  };
  known.set(record.id, { createdAt: record.createdAt, thumbnailDataUrl: record.thumbnailDataUrl });
  return record;
}

/**
 * Creates or replaces a saved toy. The write is STARTED synchronously whenever the database is
 * already open, so a `pagehide` / `visibilitychange` flush is in flight before the page goes away.
 */
export async function saveProject(input: SaveProjectInput): Promise<StoredProject> {
  // Sculpted meshes live in memory until a saved toy references them: write those now.
  persistAssets(assetIdsOf(input.document));
  const live = getOpenDb();
  const touch = input.touchUpdatedAt !== false;
  // A thumbnail-only refresh must keep the stored updatedAt: that needs the existing row.
  const needsExisting = !touch;
  if (live && !needsExisting) {
    const record = buildRecord(input, null);
    await putInto(live, STORE_PROJECTS, record);
    return record;
  }
  const db = await openClayPenDb();
  if (!db) {
    const record = buildRecord(input, memoryProjects.get(input.id) ?? null);
    memoryProjects.set(record.id, record);
    return record;
  }
  const existing = needsExisting ? revive(await getFrom(db, STORE_PROJECTS, input.id)) : null;
  const record = buildRecord(input, existing);
  await putInto(db, STORE_PROJECTS, record);
  return record;
}

/** One saved toy (migrated), or `null` when it does not exist or cannot be read. */
export async function getProject(id: string): Promise<StoredProject | null> {
  const db = await openClayPenDb();
  if (!db) return memoryProjects.get(id) ?? null;
  return revive(await getFrom(db, STORE_PROJECTS, id));
}

/** Every readable saved toy, newest first (documents are not held on to). */
export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await openClayPenDb();
  let out: ProjectSummary[] = [];
  if (!db) {
    out = [...memoryProjects.values()].map(summaryOf);
  } else {
    out = await new Promise<ProjectSummary[]>((resolve) => {
      const list: ProjectSummary[] = [];
      try {
        const request = db.transaction(STORE_PROJECTS, 'readonly').objectStore(STORE_PROJECTS).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            resolve(list);
            return;
          }
          const record = revive(cursor.value);
          if (record) list.push(summaryOf(record));
          cursor.continue();
        };
        request.onerror = () => resolve(list);
      } catch {
        resolve(list);
      }
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

/** Renames a toy (record title AND document title stay in step). `null` when it is not there. */
export async function renameProject(id: string, title: string): Promise<StoredProject | null> {
  const trimmed = title.trim();
  if (trimmed.length === 0) return null;
  const record = await getProject(id);
  if (!record) return null;
  return saveProject({
    id,
    title: trimmed,
    document: record.document.title === trimmed ? record.document : { ...record.document, title: trimmed },
    thumbnailDataUrl: record.thumbnailDataUrl,
  });
}

/** Copies a toy under a new id and "… copy" title. `null` when the original is not there. */
export async function duplicateProject(id: string): Promise<StoredProject | null> {
  const record = await getProject(id);
  if (!record) return null;
  const title = `${record.title} copy`.slice(0, 48);
  const now = Date.now();
  return saveProject({
    id: newProjectId(),
    title,
    document: { ...record.document, title },
    thumbnailDataUrl: record.thumbnailDataUrl,
    createdAt: now,
  });
}

export async function deleteProject(id: string): Promise<void> {
  known.delete(id);
  const db = await openClayPenDb();
  if (!db) {
    memoryProjects.delete(id);
    return;
  }
  await deleteFrom(db, STORE_PROJECTS, id);
}

// ---------------------------------------------------------------------------
// Active project bookkeeping
// ---------------------------------------------------------------------------

export async function getActiveProjectId(): Promise<string | null> {
  const db = await openClayPenDb();
  if (!db) return memoryMeta.get(ACTIVE_PROJECT_KEY) ?? null;
  const row = await getFrom(db, STORE_META, ACTIVE_PROJECT_KEY);
  return isRecordLike(row) && typeof row.value === 'string' ? row.value : null;
}

export async function setActiveProjectId(id: string | null): Promise<void> {
  const live = getOpenDb();
  const db = live ?? (await openClayPenDb());
  if (!db) {
    memoryMeta.set(ACTIVE_PROJECT_KEY, id);
    return;
  }
  await putInto(db, STORE_META, { key: ACTIVE_PROJECT_KEY, value: id });
}

/** Drops every in-memory record and remembered id (Vitest only). IndexedDB is left alone. */
export function clearProjectStorageForTests(): void {
  memoryProjects.clear();
  memoryMeta.clear();
  known.clear();
}
