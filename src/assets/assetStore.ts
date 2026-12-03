// Content-addressed, immutable store of imported meshes.
//
// Dual layer: a fast in-memory Map (the source of truth for the session) plus IndexedDB
// persistence (`claypen-assets` inside `claypen-db`). When IndexedDB is unavailable — unit tests,
// Safari Private Browsing, a blocked or full database — the store silently stays memory-only, so
// an import can never fail because of storage.
//
// The document only ever holds an `assetId` (the STL's content hash); the triangles live here once
// and in the geometry worker once, so undo history never copies a multi-megabyte mesh.

import type { ClayDocument } from '../core/document/types';
import type { StlBounds } from '../core/io/stlParser';
import { isMeshAssetShape } from '../core/sdf/importedMesh';
import type { ScenePart } from '../core/sdf/types';
import { DB_NAME, STORE_ASSETS, openClayPenDb, resetDbForTests } from '../storage/db';

export interface StoredMeshAsset {
  /** Content hash (`stl-` + 16 hex chars) from `parseStl`. */
  readonly assetId: string;
  /** Friendly display name (file name without extension). */
  readonly name: string;
  /** Centred vertex positions in mm (3 floats per vertex). */
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /** Optional per-vertex sRGB colours (3 floats per vertex), e.g. painted sculpted meshes. */
  readonly colors?: Float32Array;
  /** Bounds of `positions` (centred on the origin). */
  readonly bounds: StlBounds;
  readonly triangleCount: number;
}

export interface PutAssetResult {
  /** The asset now stored (the existing one when this was a duplicate). */
  readonly asset: StoredMeshAsset;
  readonly deduplicated: boolean;
}

/** The slice of `GeometryScheduler` the store needs (kept narrow so tests can mock it). */
export interface AssetWorkerLike {
  hasAsset(assetId: string): boolean;
  registerAsset(
    assetId: string,
    positions: Float32Array,
    indices: Uint32Array,
    options?: { colors?: Float32Array },
  ): Promise<unknown>;
}

// The connection (and its schema upgrade) is shared with the project store: see `storage/db.ts`.
export const ASSET_DB_NAME = DB_NAME;
export const ASSET_STORE_NAME = STORE_ASSETS;

/** Asset ids of meshes created by sculpting (`sculpt-<part>-<time>-<n>`). */
export const SCULPT_ASSET_PREFIX = 'sculpt-';

const memory = new Map<string, StoredMeshAsset>();
/** Assets already written (or queued to be written) to IndexedDB. */
const persisted = new Set<string>();
const listeners = new Set<() => void>();
let initPromise: Promise<void> | null = null;

declare global {
  interface Window {
    /** Test / debug hook: how many distinct meshes the asset store holds. */
    __claypenAssets?: { count: () => number; ids: () => string[] };
  }
}

function notify(): void {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      // A misbehaving subscriber must never break an import.
    }
  }
}

/** Calls `listener` whenever a new asset is added (or hydrated). Returns an unsubscribe. */
export function subscribeAssets(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// IndexedDB (best effort, never throws)
// ---------------------------------------------------------------------------

function openDb(): Promise<IDBDatabase | null> {
  return openClayPenDb();
}

function isStoredAsset(value: unknown): value is StoredMeshAsset {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<StoredMeshAsset>;
  return (
    typeof v.assetId === 'string' &&
    typeof v.name === 'string' &&
    v.positions instanceof Float32Array &&
    v.indices instanceof Uint32Array &&
    typeof v.triangleCount === 'number' &&
    typeof v.bounds === 'object'
  );
}

async function persist(asset: StoredMeshAsset): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function hydrate(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const stored = await new Promise<unknown[]>((resolve) => {
    try {
      const request = db.transaction(ASSET_STORE_NAME, 'readonly').objectStore(ASSET_STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  let added = false;
  for (const item of stored) {
    if (isStoredAsset(item) && !memory.has(item.assetId)) {
      memory.set(item.assetId, item);
      persisted.add(item.assetId);
      added = true;
    }
  }
  if (added) notify();
}

function installDebugHook(): void {
  if (typeof window === 'undefined') return;
  window.__claypenAssets = {
    count: () => memory.size,
    ids: () => [...memory.keys()],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Hydrates the memory cache from IndexedDB once. Safe to call repeatedly; never rejects. */
export function initAssetStore(): Promise<void> {
  installDebugHook();
  if (!initPromise) {
    initPromise = hydrate().catch(() => undefined);
  }
  return initPromise;
}

/**
 * Stores `asset` unless the same content hash is already held (then it is a no-op that returns
 * the existing asset). Persistence to IndexedDB is fire-and-forget.
 */
export function putAsset(asset: StoredMeshAsset, options: { readonly persist?: boolean } = {}): PutAssetResult {
  const existing = memory.get(asset.assetId);
  if (existing) return { asset: existing, deduplicated: true };
  memory.set(asset.assetId, asset);
  if (options.persist !== false) {
    persisted.add(asset.assetId);
    void persist(asset);
  }
  notify();
  return { asset, deduplicated: false };
}

/**
 * Writes the listed assets to IndexedDB if they have not been yet. Sculpt strokes keep their
 * intermediate mesh versions in memory only (undo history); the versions a saved toy actually
 * references are persisted here when the toy is saved.
 */
export function persistAssets(assetIds: readonly string[]): void {
  for (const id of assetIds) {
    const asset = memory.get(id);
    if (!asset || persisted.has(id)) continue;
    persisted.add(id);
    void persist(asset);
  }
}

/**
 * Frees in-memory sculpt versions that no undo / redo state references any more. Persisted assets
 * are never dropped: a saved toy (or another one) may still need them.
 */
export function dropUnreferencedSculptAssets(referenced: ReadonlySet<string>): number {
  let dropped = 0;
  for (const id of [...memory.keys()]) {
    if (!id.startsWith(SCULPT_ASSET_PREFIX) || persisted.has(id) || referenced.has(id)) continue;
    memory.delete(id);
    dropped++;
  }
  return dropped;
}

export function getAsset(assetId: string): StoredMeshAsset | undefined {
  return memory.get(assetId);
}

export function hasAsset(assetId: string): boolean {
  return memory.has(assetId);
}

export function listAssets(): StoredMeshAsset[] {
  return [...memory.values()];
}

/**
 * Read-only vertex data by asset id for the 2D projection (accurate imported silhouettes). This is
 * a live view of the store, so a mesh added later is visible without re-fetching the registry.
 */
export function getMeshGeometryRegistry(): ReadonlyMap<string, StoredMeshAsset> {
  return memory;
}

/** Drops every in-memory asset and listener state (Vitest only). IndexedDB is left alone. */
export function clearMemoryForTests(): void {
  memory.clear();
  persisted.clear();
  listeners.clear();
  initPromise = null;
  resetDbForTests();
}

function importedAssetIds(source: ClayDocument | readonly ScenePart[]): string[] {
  const parts: readonly ScenePart[] = 'parts' in source ? source.parts : source;
  const ids = new Set<string>();
  for (const part of parts) {
    if (isMeshAssetShape(part.shape) && part.params.assetId !== undefined) {
      ids.add(part.params.assetId);
    }
  }
  return [...ids];
}

/** Registers one stored mesh with the worker unless it already holds it. Resolves on the ack. */
export function registerAssetInWorker(scheduler: AssetWorkerLike, assetId: string): Promise<void> {
  const asset = memory.get(assetId);
  if (!asset || scheduler.hasAsset(assetId)) return Promise.resolve();
  // Painted vertex colours travel with the mesh so Voxel Remesh, Print Check and every export keep them.
  const options = asset.colors ? { colors: asset.colors } : undefined;
  return scheduler
    .registerAsset(asset.assetId, asset.positions, asset.indices, options)
    .then(() => undefined);
}

/**
 * Makes sure the geometry worker holds every mesh an `importedMesh` part references, BEFORE any
 * meshing / print check / export job is posted. Registration is posted synchronously (worker
 * messages are ordered), so a build requested right after this call already sees the BVH; the
 * returned promise resolves when the worker has acknowledged them all.
 */
export function syncAssetsToWorker(
  scheduler: AssetWorkerLike,
  source: ClayDocument | readonly ScenePart[],
): Promise<void> {
  return Promise.all(importedAssetIds(source).map((id) => registerAssetInWorker(scheduler, id))).then(
    () => undefined,
  );
}
