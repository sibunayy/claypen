// Module seam for Milestone 4: sparse volumetric sculpt displacement field.
// Zero imports from three, react, or DOM APIs.

export const SCULPT_BRICK_SIZE = 16;

export interface SculptBrick {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly deltas: Float32Array;
}

export interface SculptField {
  readonly voxelSize: number;
  readonly bricks: ReadonlyMap<string, SculptBrick>;
  sample(wx: number, wy: number, wz: number): number;
}
