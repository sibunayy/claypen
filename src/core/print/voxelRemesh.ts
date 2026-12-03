// Voxel Remesh: fuses any set of clay parts (and the Cut Outs that carve them) into ONE watertight,
// welded, indexed mesh in world space, keeping painted vertex colours. Pure; the geometry worker
// drives the async variant. Zero imports from three, react, or DOM APIs.

import {
  buildSceneChunks,
  buildSceneChunksAsync,
  type SceneMeshResult,
} from '../mesher/chunkManager';
import { computeMeshBounds, type EditableMesh } from '../mesh/editableMesh';
import { computeSceneBounds } from '../sdf/evaluate';
import type { ScenePart } from '../sdf/types';
import { weldChunks } from './weld';

/** Detail (voxel size) range offered in the UI, mm. */
export const REMESH_DETAIL_RANGE = { min: 0.6, max: 1.8, default: 1.0 } as const;
/** Smooth Join (blend radius) range offered in the UI, mm. */
export const REMESH_BLEND_RANGE = { min: 0, max: 6, default: 2.5 } as const;
/**
 * Memory / time budget: the grid never holds more than this many voxels, nor more than
 * `REMESH_MAX_AXIS` along its longest side, so a huge scene at fine detail cannot stall or run an
 * iPad out of memory - the voxel size is raised instead and reported back.
 */
export const REMESH_MAX_VOXELS = 4_000_000;
export const REMESH_MAX_AXIS = 280;

export interface VoxelRemeshInput {
  /** World-space scene parts (group transforms already baked), Cut Outs included. */
  readonly parts: readonly ScenePart[];
  /** Detail: requested voxel size in mm. */
  readonly voxelSizeMm: number;
  /** Smooth Join: blend radius in mm applied to every additive part for this one pass. */
  readonly blendRadiusMm: number;
}

export interface VoxelRemeshResult {
  /** Fused mesh in WORLD space; empty (no vertices) when there was nothing to remesh. */
  readonly mesh: EditableMesh;
  readonly triangleCount: number;
  readonly requestedVoxelSizeMm: number;
  /** Voxel size actually used (>= requested when the memory budget raised it). */
  readonly voxelSizeMm: number;
}

/**
 * Applies the one-shot Smooth Join: every ADDITIVE part gets `blendRadiusMm` as its melt radius
 * (touching pieces flow together with a soft clay seam); Cut Outs keep their own radius and carve
 * cleanly. The inputs are never mutated.
 */
export function prepareRemeshParts(parts: readonly ScenePart[], blendRadiusMm: number): ScenePart[] {
  const blend = Math.max(0, blendRadiusMm);
  return parts.map((p) => (p.operation === 'add' ? { ...p, meltRadius: blend } : p));
}

/** The voxel size honouring the grid budget; never smaller than `requested`. */
export function resolveRemeshVoxelSize(parts: readonly ScenePart[], requested: number): number {
  const want = Math.max(0.2, requested);
  if (parts.length === 0) return want;
  const b = computeSceneBounds(parts, want * 2, false);
  const ex = Math.max(0, b.maxX - b.minX);
  const ey = Math.max(0, b.maxY - b.minY);
  const ez = Math.max(0, b.maxZ - b.minZ);
  if (!Number.isFinite(ex + ey + ez)) return want;
  const byAxis = Math.max(ex, ey, ez) / REMESH_MAX_AXIS;
  const byVolume = Math.cbrt((ex * ey * ez) / REMESH_MAX_VOXELS);
  return Math.max(want, byAxis, byVolume);
}

function emptyMesh(): EditableMesh {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    colors: new Float32Array(0),
    indices: new Uint32Array(0),
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
  };
}

/** Welds the chunk set and compacts unused vertices into one indexed `EditableMesh` (world space). */
export function assembleRemeshMesh(result: SceneMeshResult): EditableMesh {
  const welded = weldChunks(result.chunks);
  if (welded.indices.length === 0) return emptyMesh();

  const oldCount = welded.positions.length / 3;
  const remap = new Int32Array(oldCount).fill(-1);
  let used = 0;
  const indices = new Uint32Array(welded.indices.length);
  for (let i = 0; i < welded.indices.length; i++) {
    const v = welded.indices[i] ?? 0;
    let m = remap[v] ?? -1;
    if (m < 0) {
      m = used++;
      remap[v] = m;
    }
    indices[i] = m;
  }
  const positions = new Float32Array(used * 3);
  const normals = new Float32Array(used * 3);
  const colors = new Float32Array(used * 3);
  for (let v = 0; v < oldCount; v++) {
    const m = remap[v] ?? -1;
    if (m < 0) continue;
    for (let k = 0; k < 3; k++) {
      positions[m * 3 + k] = welded.positions[v * 3 + k] ?? 0;
      normals[m * 3 + k] = welded.normals[v * 3 + k] ?? 0;
      colors[m * 3 + k] = welded.colors[v * 3 + k] ?? 0;
    }
  }
  return { positions, normals, colors, indices, bounds: computeMeshBounds(positions) };
}

function describe(mesh: EditableMesh, requested: number, voxel: number): VoxelRemeshResult {
  return {
    mesh,
    triangleCount: mesh.indices.length / 3,
    requestedVoxelSizeMm: requested,
    voxelSizeMm: voxel,
  };
}

/** Synchronous Voxel Remesh (Vitest / small scenes). */
export function buildVoxelRemesh(input: VoxelRemeshInput): VoxelRemeshResult {
  const parts = prepareRemeshParts(input.parts, input.blendRadiusMm);
  const voxel = resolveRemeshVoxelSize(parts, input.voxelSizeMm);
  if (!parts.some((p) => p.operation === 'add')) return describe(emptyMesh(), input.voxelSizeMm, voxel);
  const result = buildSceneChunks(parts, voxel);
  return describe(assembleRemeshMesh(result), input.voxelSizeMm, voxel);
}

/** Time-sliced Voxel Remesh for the worker; `null` when `shouldAbort` pre-empted it. */
export async function buildVoxelRemeshAsync(
  input: VoxelRemeshInput,
  shouldAbort: () => boolean,
  yieldFn: () => Promise<void>,
): Promise<VoxelRemeshResult | null> {
  const parts = prepareRemeshParts(input.parts, input.blendRadiusMm);
  const voxel = resolveRemeshVoxelSize(parts, input.voxelSizeMm);
  if (!parts.some((p) => p.operation === 'add')) return describe(emptyMesh(), input.voxelSizeMm, voxel);
  const result = await buildSceneChunksAsync(parts, voxel, shouldAbort, yieldFn);
  return result ? describe(assembleRemeshMesh(result), input.voxelSizeMm, voxel) : null;
}
