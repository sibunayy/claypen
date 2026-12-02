import { computeSceneBounds } from '../sdf/evaluate';
import type { ScenePart } from '../sdf/types';
import { computeMeshCurvatureAndNormals } from './curvature';
import { CHUNK_SIZE, meshSurfaceNetsChunk, type MeshedChunk } from './surfaceNets';

export interface SceneMeshResult {
  readonly partIdTable: readonly string[];
  readonly chunks: readonly MeshedChunk[];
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

/**
 * Synchronous chunked mesher (used in Vitest and fast small scenes).
 */
export function buildSceneChunks(
  parts: readonly ScenePart[],
  voxelSize: number,
  shouldAbort?: () => boolean,
): SceneMeshResult {
  const { partIdTable, partIdToIndex } = buildPartTable(parts);
  const bounds = computeSceneBounds(parts, voxelSize * 2);
  const chunkWorldSize = CHUNK_SIZE * voxelSize;

  const minCx = Math.floor(bounds.minX / chunkWorldSize);
  const minCy = Math.floor(bounds.minY / chunkWorldSize);
  const minCz = Math.floor(bounds.minZ / chunkWorldSize);
  const maxCx = Math.floor(bounds.maxX / chunkWorldSize);
  const maxCy = Math.floor(bounds.maxY / chunkWorldSize);
  const maxCz = Math.floor(bounds.maxZ / chunkWorldSize);

  const chunks: MeshedChunk[] = [];

  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        if (shouldAbort && shouldAbort()) {
          return { partIdTable, chunks };
        }
        const chunk = meshSurfaceNetsChunk(parts, partIdToIndex, cx, cy, cz, voxelSize);
        if (chunk) {
          chunks.push(chunk);
        }
      }
    }
  }

  computeMeshCurvatureAndNormals(chunks);
  return { partIdTable, chunks };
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
): Promise<SceneMeshResult | null> {
  const { partIdTable, partIdToIndex } = buildPartTable(parts);
  const bounds = computeSceneBounds(parts, voxelSize * 2);
  const chunkWorldSize = CHUNK_SIZE * voxelSize;

  const minCx = Math.floor(bounds.minX / chunkWorldSize);
  const minCy = Math.floor(bounds.minY / chunkWorldSize);
  const minCz = Math.floor(bounds.minZ / chunkWorldSize);
  const maxCx = Math.floor(bounds.maxX / chunkWorldSize);
  const maxCy = Math.floor(bounds.maxY / chunkWorldSize);
  const maxCz = Math.floor(bounds.maxZ / chunkWorldSize);

  const chunks: MeshedChunk[] = [];
  let lastYield = typeof performance !== 'undefined' ? performance.now() : 0;

  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        if (shouldAbort()) return null;
        const chunk = meshSurfaceNetsChunk(parts, partIdToIndex, cx, cy, cz, voxelSize);
        if (chunk) {
          chunks.push(chunk);
        }
        const now = typeof performance !== 'undefined' ? performance.now() : 0;
        if (voxelSize < 1.0 && now - lastYield >= 32) {
          await yieldFn();
          if (shouldAbort()) return null;
          lastYield = typeof performance !== 'undefined' ? performance.now() : 0;
        }
      }
    }
  }

  computeMeshCurvatureAndNormals(chunks);
  return { partIdTable, chunks };
}
