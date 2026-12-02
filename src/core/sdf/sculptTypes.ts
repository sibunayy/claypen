// Sculpt displacement field: shared types, constants and serialized (worker) forms.
// Zero imports from three, react, or DOM APIs.
//
// SIGN CONVENTION (read this before touching anything sculpt-related):
//   f_total(p) = f_base(p) + sampleSculptField(field, p)
// The base SDF is NEGATIVE inside the clay. Therefore
//   negative delta  => the surface moves OUTWARD  (Pull / Inflate / Build)
//   positive delta  => the surface moves INWARD   (Push / Carve / Groove)

import type { Vec3 } from '../geometry/transforms';
import type { AABB } from './aabb';

/** Lattice nodes per brick edge: 8³ = 512 floats per brick. */
export const SCULPT_BRICK_SIZE = 8;
export const SCULPT_BRICK_VOLUME = SCULPT_BRICK_SIZE * SCULPT_BRICK_SIZE * SCULPT_BRICK_SIZE;

/** Lattice spacing in mm (a brick spans 16 mm per edge). */
export const DEFAULT_SCULPT_VOXEL_SIZE = 2.0;

/**
 * Hard clamp on any stored displacement in mm. Gentle on purpose: a child (or a Pencil pressure
 * spike) can never blow up or tear the mesh.
 */
export const MAX_SCULPT_DISPLACEMENT = 24.0;

export type GrooveProfile = 'v' | 'u';

export interface GrooveStroke {
  readonly id: string;
  readonly points: readonly Vec3[];
  /** Full channel width in mm. */
  readonly width: number;
  /** Carve depth in mm. */
  readonly depth: number;
  readonly profile: GrooveProfile;
  readonly mirrorX: boolean;
  /** Tight AABB (includes the mirrored half when `mirrorX`). Recomputed by `addOrUpdateGroove`. */
  readonly bounds: AABB;
}

export interface SculptFieldData {
  readonly voxelSize: number;
  /** Copy-on-write bricks keyed by `"bx,by,bz"`; an untouched brick keeps its Float32Array identity. */
  readonly bricks: ReadonlyMap<string, Float32Array>;
  readonly grooves: readonly GrooveStroke[];
}

export const EMPTY_SCULPT_FIELD: SculptFieldData = {
  voxelSize: DEFAULT_SCULPT_VOXEL_SIZE,
  bricks: new Map<string, Float32Array>(),
  grooves: [],
};

/** Result of every stamp / groove edit: the new field plus the world region whose SDF changed. */
export interface SculptEditResult {
  readonly field: SculptFieldData;
  readonly dirtyBounds: AABB;
}

/** Plain, structured-clone friendly form posted to the geometry worker. */
export interface SerializedSculptField {
  readonly voxelSize: number;
  readonly bricks: ReadonlyArray<{ readonly key: string; readonly data: Float32Array }>;
  readonly grooves: readonly GrooveStroke[];
}

export function isSculptFieldEmpty(field: SculptFieldData | undefined): boolean {
  return field === undefined || (field.bricks.size === 0 && field.grooves.length === 0);
}

export function brickKey(bx: number, by: number, bz: number): string {
  return `${bx},${by},${bz}`;
}
