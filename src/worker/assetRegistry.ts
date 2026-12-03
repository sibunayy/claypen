// Worker-side imported-mesh registry: parsed triangles in, cached BVH out (keyed by content hash).
// Zero DOM / three / react imports — usable (and unit-tested) outside a Worker.

import { buildMeshBvh, type MeshBVH } from '../core/sdf/bvh';
import { resolveImportedMeshes } from '../core/sdf/importedMesh';
import type { ScenePart } from '../core/sdf/types';

export class WorkerAssetRegistry {
  private readonly bvhs = new Map<string, MeshBVH>();

  /**
   * Builds (once) and caches the BVH for `assetId`. Re-registering the same id is a no-op.
   * Optional per-vertex `colors` (sRGB 0..1) let painted sculpted meshes keep their paint through
   * Voxel Remesh, Print Check and every export.
   */
  register(assetId: string, positions: Float32Array, indices: Uint32Array, colors?: Float32Array): MeshBVH {
    const cached = this.bvhs.get(assetId);
    if (cached) return cached;
    const bvh = buildMeshBvh(assetId, positions, indices, colors);
    this.bvhs.set(assetId, bvh);
    return bvh;
  }

  has(assetId: string): boolean {
    return this.bvhs.has(assetId);
  }

  get(assetId: string): MeshBVH | undefined {
    return this.bvhs.get(assetId);
  }

  get size(): number {
    return this.bvhs.size;
  }

  /** Attaches each mesh part's BVH (parts without a registered asset keep their box). */
  resolve(parts: readonly ScenePart[]): readonly ScenePart[] {
    return resolveImportedMeshes(parts, this.bvhs);
  }
}
