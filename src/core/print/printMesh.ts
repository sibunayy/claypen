// Watertight print mesh builder: chunked Surface Nets → one welded, centred, grounded mesh.
// Zero imports from three, react, or DOM APIs.

import {
  buildSceneChunks,
  buildSceneChunksAsync,
  type SceneMeshResult,
} from '../mesher/chunkManager';
import { computeSceneBounds, evaluateDistance } from '../sdf/evaluate';
import type { PaintFieldData } from '../sdf/paintField';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { ScenePart } from '../sdf/types';
import { weldChunks } from './weld';

/** Crisp export resolution (spec 5G). */
export const EXPORT_VOXEL_SIZE = 0.5;
/** Fast interactive Print Check resolution. */
export const PRINT_CHECK_VOXEL_SIZE = 0.85;
/**
 * Safety floor: a model whose longest side would need more than this many voxels is meshed on a
 * proportionally coarser grid so a huge scale never runs an iPad out of memory.
 */
export const MAX_VOXELS_PER_AXIS = 800;

export interface PrintMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Linear-ish RGB 0..1 (sRGB-authored part colours + paint, no finish transform). */
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  /** Per-vertex index into `partIdTable` (stable immutable part ids). */
  readonly partIds: Uint32Array;
  readonly partIdTable: string[];
  /** AABB of the print mesh: X/Z centred on 0, Y grounded at 0. */
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  /** Translation added to world coordinates to get print coordinates. */
  readonly offsetMm: readonly [number, number, number];
  /** Voxel size actually used (>= the requested one when the safety floor kicked in). */
  readonly voxelSizeMm: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface PrintMeshInput {
  readonly parts: readonly ScenePart[];
  readonly sculpt?: SculptFieldData;
  readonly paint?: PaintFieldData;
  /** Clip a flat base at Y = 0. */
  readonly flattenBase?: boolean;
  /** Requested voxel size in mm (default `EXPORT_VOXEL_SIZE`); may be raised by the axis budget. */
  readonly voxelSizeMm?: number;
}

/** Every ADDITIVE part without its own base clip gets one at Y = 0 (idempotent). */
export function applyFlattenBase(parts: readonly ScenePart[]): readonly ScenePart[] {
  let out: ScenePart[] | null = null;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || p.operation !== 'add' || p.flattenBaseY !== undefined) continue;
    if (!out) out = parts.slice();
    out[i] = { ...p, flattenBaseY: 0 };
  }
  return out ?? parts;
}

/** Voxel size honouring the per-axis memory budget. */
export function resolvePrintVoxelSize(
  parts: readonly ScenePart[],
  requested: number,
  sculpt?: SculptFieldData,
): number {
  if (parts.length === 0) return requested;
  const b = computeSceneBounds(parts, requested * 2, false, sculpt);
  const longest = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
  const floor = longest / MAX_VOXELS_PER_AXIS;
  return Math.max(requested, floor);
}

function emptyPrintMesh(voxelSizeMm: number): PrintMesh {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    colors: new Float32Array(0),
    indices: new Uint32Array(0),
    partIds: new Uint32Array(0),
    partIdTable: [],
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    offsetMm: [0, 0, 0],
    voxelSizeMm,
    vertexCount: 0,
    triangleCount: 0,
  };
}

/** Welds the chunk set, compacts unused vertices, centres X/Z on 0 and grounds Y at 0. */
export function assemblePrintMesh(result: SceneMeshResult, voxelSizeMm: number): PrintMesh {
  const welded = weldChunks(result.chunks);
  if (welded.indices.length === 0) return emptyPrintMesh(voxelSizeMm);

  // Compact: keep only vertices referenced by a triangle.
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
  const partIds = new Uint32Array(used);
  for (let v = 0; v < oldCount; v++) {
    const m = remap[v] ?? -1;
    if (m < 0) continue;
    for (let k = 0; k < 3; k++) {
      positions[m * 3 + k] = welded.positions[v * 3 + k] ?? 0;
      normals[m * 3 + k] = welded.normals[v * 3 + k] ?? 0;
      colors[m * 3 + k] = welded.colors[v * 3 + k] ?? 0;
    }
    partIds[m] = welded.partIds[v] ?? 0;
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const ox = -(minX + maxX) * 0.5;
  const oy = -minY;
  const oz = -(minZ + maxZ) * 0.5;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] ?? 0) + ox;
    positions[i + 1] = (positions[i + 1] ?? 0) + oy;
    positions[i + 2] = (positions[i + 2] ?? 0) + oz;
  }

  return {
    positions,
    normals,
    colors,
    indices,
    partIds,
    partIdTable: [...result.partIdTable],
    bounds: {
      min: [minX + ox, 0, minZ + oz],
      max: [maxX + ox, maxY + oy, maxZ + oz],
    },
    offsetMm: [ox, oy, oz],
    voxelSizeMm,
    vertexCount: used,
    triangleCount: indices.length / 3,
  };
}

function prepare(input: PrintMeshInput): { parts: readonly ScenePart[]; voxel: number } {
  const parts = input.flattenBase ? applyFlattenBase(input.parts) : input.parts;
  const voxel = resolvePrintVoxelSize(parts, input.voxelSizeMm ?? EXPORT_VOXEL_SIZE, input.sculpt);
  return { parts, voxel };
}

/** Synchronous build (Vitest / small scenes). */
export function buildPrintMesh(input: PrintMeshInput): PrintMesh {
  const { parts, voxel } = prepare(input);
  if (parts.length === 0) return emptyPrintMesh(voxel);
  const result = buildSceneChunks(parts, voxel, undefined, input.sculpt, input.paint);
  return assemblePrintMesh(result, voxel);
}

/** Time-sliced build for the worker; `null` when `shouldAbort` pre-empted it. */
export async function buildPrintMeshAsync(
  input: PrintMeshInput,
  shouldAbort: () => boolean,
  yieldFn: () => Promise<void>,
): Promise<PrintMesh | null> {
  const { parts, voxel } = prepare(input);
  if (parts.length === 0) return emptyPrintMesh(voxel);
  const result = await buildSceneChunksAsync(
    parts,
    voxel,
    shouldAbort,
    yieldFn,
    input.sculpt,
    input.paint,
  );
  return result ? assemblePrintMesh(result, voxel) : null;
}

/**
 * Signed-distance function in PRINT space (the same frame as `PrintMesh.positions`): the world
 * field sampled at `p - offset`. Used by the printability checker's inward thickness probes.
 */
export function createPrintSpaceSdf(
  input: PrintMeshInput,
  mesh: PrintMesh,
): (x: number, y: number, z: number) => number {
  const parts = input.flattenBase ? applyFlattenBase(input.parts) : input.parts;
  const [ox, oy, oz] = mesh.offsetMm;
  const sculpt = input.sculpt;
  return (x, y, z) => evaluateDistance(parts, x - ox, y - oy, z - oz, sculpt);
}
