import type { AABB } from '../sdf/aabb';
import { computeSceneBounds } from '../sdf/evaluate';
import type { PaintFieldData } from '../sdf/paintField';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { ScenePart } from '../sdf/types';
import { computeMeshCurvatureAndNormals } from './curvature';
import { CHUNK_SIZE, meshSurfaceNetsChunk, type MeshedChunk } from './surfaceNets';

export interface SceneMeshResult {
  readonly partIdTable: readonly string[];
  readonly chunks: readonly MeshedChunk[];
}

export interface DirtyMeshResult extends SceneMeshResult {
  /** Every chunk key inside the dirty region, INCLUDING chunks that meshed to nothing (now empty). */
  readonly touchedKeys: readonly string[];
}

/** Inclusive integer chunk coordinate range. */
export interface ChunkRange {
  readonly minCx: number;
  readonly minCy: number;
  readonly minCz: number;
  readonly maxCx: number;
  readonly maxCy: number;
  readonly maxCz: number;
}

/** Stable chunk identity used by the mesher, worker protocol and renderer. */
export function chunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

function buildPartTable(parts: readonly ScenePart[]): {
  partIdTable: string[];
  partIdToIndex: Map<string, number>;
} {
  const partIdTable: string[] = [];
  const partIdToIndex = new Map<string, number>();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (!partIdToIndex.has(p.id)) {
      partIdToIndex.set(p.id, partIdTable.length);
      partIdTable.push(p.id);
    }
  }
  return { partIdTable, partIdToIndex };
}

/** Chunk range covering the whole scene (parts + sculpt displacement). */
export function sceneChunkRange(
  parts: readonly ScenePart[],
  voxelSize: number,
  sculptField?: SculptFieldData,
): ChunkRange {
  const bounds = computeSceneBounds(parts, voxelSize * 2, false, sculptField);
  const chunkWorldSize = CHUNK_SIZE * voxelSize;
  return {
    minCx: Math.floor(bounds.minX / chunkWorldSize),
    minCy: Math.floor(bounds.minY / chunkWorldSize),
    minCz: Math.floor(bounds.minZ / chunkWorldSize),
    maxCx: Math.floor(bounds.maxX / chunkWorldSize),
    maxCy: Math.floor(bounds.maxY / chunkWorldSize),
    maxCz: Math.floor(bounds.maxZ / chunkWorldSize),
  };
}

/**
 * Integer chunk range whose sampled region (corners `16c .. 16c+17`, grown by a 1-voxel halo so
 * gradient taps and Newton steps are covered) intersects `dirty`. Pure integer math in global
 * lattice units, so patched chunks land on exactly the same grid as their untouched neighbours.
 */
export function dirtyChunkRange(dirty: AABB, voxelSize: number): ChunkRange {
  const lo = (v: number): number => Math.ceil((v / voxelSize - (CHUNK_SIZE + 2)) / CHUNK_SIZE);
  const hi = (v: number): number => Math.floor((v / voxelSize + 1) / CHUNK_SIZE);
  return {
    minCx: lo(dirty.min[0]),
    minCy: lo(dirty.min[1]),
    minCz: lo(dirty.min[2]),
    maxCx: hi(dirty.max[0]),
    maxCy: hi(dirty.max[1]),
    maxCz: hi(dirty.max[2]),
  };
}

export function chunkRangeCount(r: ChunkRange): number {
  return (
    Math.max(0, r.maxCx - r.minCx + 1) *
    Math.max(0, r.maxCy - r.minCy + 1) *
    Math.max(0, r.maxCz - r.minCz + 1)
  );
}

export function chunkKeysInRange(r: ChunkRange): string[] {
  const keys: string[] = [];
  for (let cz = r.minCz; cz <= r.maxCz; cz++) {
    for (let cy = r.minCy; cy <= r.maxCy; cy++) {
      for (let cx = r.minCx; cx <= r.maxCx; cx++) keys.push(chunkKey(cx, cy, cz));
    }
  }
  return keys;
}

interface MeshContext {
  readonly parts: readonly ScenePart[];
  readonly partIdToIndex: ReadonlyMap<string, number>;
  readonly voxelSize: number;
  readonly sculptField: SculptFieldData | undefined;
  readonly paintField: PaintFieldData | undefined;
}

function meshOne(ctx: MeshContext, cx: number, cy: number, cz: number): MeshedChunk | null {
  return meshSurfaceNetsChunk(
    ctx.parts,
    ctx.partIdToIndex,
    cx,
    cy,
    cz,
    ctx.voxelSize,
    ctx.sculptField,
    ctx.paintField,
  );
}

function meshRangeSync(
  ctx: MeshContext,
  range: ChunkRange,
  shouldAbort?: () => boolean,
): MeshedChunk[] {
  const chunks: MeshedChunk[] = [];
  for (let cz = range.minCz; cz <= range.maxCz; cz++) {
    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        if (shouldAbort && shouldAbort()) return chunks;
        const chunk = meshOne(ctx, cx, cy, cz);
        if (chunk) chunks.push(chunk);
      }
    }
  }
  computeMeshCurvatureAndNormals(chunks);
  return chunks;
}

async function meshRangeAsync(
  ctx: MeshContext,
  range: ChunkRange,
  shouldAbort: () => boolean,
  yieldFn: () => Promise<void>,
  alwaysSlice: boolean,
): Promise<MeshedChunk[] | null> {
  const chunks: MeshedChunk[] = [];
  let lastYield = typeof performance !== 'undefined' ? performance.now() : 0;

  for (let cz = range.minCz; cz <= range.maxCz; cz++) {
    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        if (shouldAbort()) return null;
        const chunk = meshOne(ctx, cx, cy, cz);
        if (chunk) chunks.push(chunk);
        const now = typeof performance !== 'undefined' ? performance.now() : 0;
        // Full builds only time-slice at fine resolution; patches always do so a newer
        // pointer-move can pre-empt a stale in-flight patch.
        if ((alwaysSlice || ctx.voxelSize < 1.0) && now - lastYield >= 32) {
          await yieldFn();
          if (shouldAbort()) return null;
          lastYield = typeof performance !== 'undefined' ? performance.now() : 0;
        }
      }
    }
  }

  computeMeshCurvatureAndNormals(chunks);
  return chunks;
}

function makeContext(
  parts: readonly ScenePart[],
  voxelSize: number,
  sculptField: SculptFieldData | undefined,
  paintField: PaintFieldData | undefined,
): { ctx: MeshContext; partIdTable: string[] } {
  const { partIdTable, partIdToIndex } = buildPartTable(parts);
  return { ctx: { parts, partIdToIndex, voxelSize, sculptField, paintField }, partIdTable };
}

/**
 * Synchronous chunked mesher (used in Vitest and fast small scenes).
 */
export function buildSceneChunks(
  parts: readonly ScenePart[],
  voxelSize: number,
  shouldAbort?: () => boolean,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
): SceneMeshResult {
  const { ctx, partIdTable } = makeContext(parts, voxelSize, sculptField, paintField);
  const range = sceneChunkRange(parts, voxelSize, sculptField);
  return { partIdTable, chunks: meshRangeSync(ctx, range, shouldAbort) };
}

/**
 * Time-sliced async chunked mesher for the Web Worker: yields between chunk batches
 * so incoming newer generations can preempt an in-flight build.
 */
export async function buildSceneChunksAsync(
  parts: readonly ScenePart[],
  voxelSize: number,
  shouldAbort: () => boolean,
  yieldFn: () => Promise<void>,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
): Promise<SceneMeshResult | null> {
  const { ctx, partIdTable } = makeContext(parts, voxelSize, sculptField, paintField);
  const range = sceneChunkRange(parts, voxelSize, sculptField);
  const chunks = await meshRangeAsync(ctx, range, shouldAbort, yieldFn, false);
  return chunks ? { partIdTable, chunks } : null;
}

/**
 * Incremental patch: meshes ONLY the chunks whose halo-grown region intersects `dirtyBounds`
 * (zero sampling anywhere else), on the same global integer cell grid as a full build so patches
 * stitch seamlessly with untouched neighbours. `touchedKeys` lists every chunk in the region so
 * the caller can remove stale meshes for chunks that became empty (e.g. after a deep Push).
 */
export function buildDirtyChunks(
  parts: readonly ScenePart[],
  voxelSize: number,
  dirtyBounds: AABB,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
  shouldAbort?: () => boolean,
): DirtyMeshResult {
  const { ctx, partIdTable } = makeContext(parts, voxelSize, sculptField, paintField);
  const range = dirtyChunkRange(dirtyBounds, voxelSize);
  return {
    partIdTable,
    chunks: meshRangeSync(ctx, range, shouldAbort),
    touchedKeys: chunkKeysInRange(range),
  };
}

export async function buildDirtyChunksAsync(
  parts: readonly ScenePart[],
  voxelSize: number,
  dirtyBounds: AABB,
  shouldAbort: () => boolean,
  yieldFn: () => Promise<void>,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
): Promise<DirtyMeshResult | null> {
  const { ctx, partIdTable } = makeContext(parts, voxelSize, sculptField, paintField);
  const range = dirtyChunkRange(dirtyBounds, voxelSize);
  const chunks = await meshRangeAsync(ctx, range, shouldAbort, yieldFn, true);
  return chunks ? { partIdTable, chunks, touchedKeys: chunkKeysInRange(range) } : null;
}
