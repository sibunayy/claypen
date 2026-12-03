// Imported-mesh SDF + immutable asset registry seam.
// Zero imports from three, react, or DOM APIs.
//
// An `importedMesh` part references its geometry strictly by `params.assetId`. The geometry and
// its BVH live once in an asset registry (main-thread AssetStore / worker cache); the document and
// undo history only ever hold the id. Before meshing, `resolveImportedMeshes` attaches the BVH to
// each referencing ScenePart (a shallow copy), keeping every evaluator signature unchanged.

import type { MeshBVH } from './bvh';
import type { ScenePart, ShapeKind, ShapeParams } from './types';

/** True for shapes whose geometry lives in the asset store (imported STL or sculpted mesh). */
export function isMeshAssetShape(shape: ShapeKind): shape is 'importedMesh' | 'sculptedMesh' {
  return shape === 'importedMesh' || shape === 'sculptedMesh';
}

/** Read-only lookup of acceleration structures by content-hash asset id. */
export type MeshBvhRegistry = ReadonlyMap<string, MeshBVH>;

/** Read-only vertex data of imported meshes by asset id (2D projection samples these). */
export type MeshGeometryRegistry = ReadonlyMap<string, { readonly positions: Float32Array }>;

/** Fallback half extents (mm) when a part has no `meshMin` / `meshMax` yet. */
const DEFAULT_HALF_EXTENT = 10;

/** Local (centred, unscaled) AABB of an imported mesh part. */
export function importedMeshLocalBox(params: ShapeParams): {
  min: [number, number, number];
  max: [number, number, number];
} {
  const h = params.radius > 1e-3 ? params.radius : DEFAULT_HALF_EXTENT;
  const min = params.meshMin ?? [-h, -h, -h];
  const max = params.meshMax ?? [h, h, h];
  return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] };
}

/** Exact signed distance to a box (negative inside) — the stand-in while an asset is unresolved. */
export function sdLocalBox(
  px: number, py: number, pz: number,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): number {
  const cx = (min[0] + max[0]) * 0.5;
  const cy = (min[1] + max[1]) * 0.5;
  const cz = (min[2] + max[2]) * 0.5;
  const qx = Math.abs(px - cx) - (max[0] - min[0]) * 0.5;
  const qy = Math.abs(py - cy) - (max[1] - min[1]) * 0.5;
  const qz = Math.abs(pz - cz) - (max[2] - min[2]) * 0.5;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  return out + Math.min(Math.max(qx, qy, qz), 0);
}

/**
 * Local-space signed distance of an imported mesh part (before the part's min-scale factor).
 * Uses the exact BVH distance when resolved, otherwise the local bounding box.
 */
export function sdImportedMesh3D(
  bvh: MeshBVH | undefined,
  params: ShapeParams,
  px: number,
  py: number,
  pz: number,
): number {
  if (bvh) return bvh.querySignedDistance(px, py, pz);
  const box = importedMeshLocalBox(params);
  return sdLocalBox(px, py, pz, box.min, box.max);
}

/**
 * Returns `parts` with each `importedMesh` part's BVH attached from `registry`. Parts without an
 * imported mesh (and the array itself, when there is nothing to resolve) keep their identity.
 */
export function resolveImportedMeshes(
  parts: readonly ScenePart[],
  registry: MeshBvhRegistry | undefined,
): readonly ScenePart[] {
  if (!registry || registry.size === 0) return parts;
  let out: ScenePart[] | null = null;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || !isMeshAssetShape(p.shape) || p.bvh) continue;
    const id = p.params.assetId;
    const bvh = id === undefined ? undefined : registry.get(id);
    if (!bvh) continue;
    if (!out) out = parts.slice();
    out[i] = { ...p, bvh };
  }
  return out ?? parts;
}
