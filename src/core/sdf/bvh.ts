// Module seam for Milestone 6: BVH-accelerated signed distance query for imported STL meshes.
// Zero imports from three, react, or DOM APIs.

export interface BvhNode {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly leftOrFirst: number;
  readonly count: number;
}

export interface MeshBVH {
  readonly assetId: string;
  readonly nodes: readonly BvhNode[];
  readonly positions: Float32Array;
  querySignedDistance(px: number, py: number, pz: number): number;
}
