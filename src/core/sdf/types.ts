// Pure headless SDF types.
// Zero imports from three, react, or DOM APIs.

import type { MeshBVH } from './bvh';

export type ShapeKind =
  | 'circle'
  | 'roundedBox'
  | 'star'
  | 'heart'
  | 'egg'
  | 'capsule'
  | 'triangle'
  | 'drop'
  | 'moon'
  | 'freehand'
  | 'limb'
  | 'eyes'
  | 'smile'
  | 'importedMesh'
  /** A mesh the user sculpted directly; geometry lives in the asset store by `assetId`. */
  | 'sculptedMesh'
  /** A swept round tube through `pipePoints` (Catmull-Rom smoothed). */
  | 'pipe';

/** The 9 parametric 2D shape kinds (convertible to an editable reehand contour). */
export type ParametricShapeKind =
  | 'circle'
  | 'roundedBox'
  | 'star'
  | 'heart'
  | 'egg'
  | 'capsule'
  | 'triangle'
  | 'drop'
  | 'moon';

export type SmileMode = 'ribbon' | 'crease';

export type PartOperation = 'add' | 'subtract';

export interface PartTransform {
  /** World translation in mm (Y up, Y=0 is build plate floor). */
  position: readonly [number, number, number];
  /** Euler rotation in radians, composed as R = Rz · Ry · Rx (matches ops.ts:toLocalPoint). */
  rotation: readonly [number, number, number];
  /** Non-uniform scale factors (must be > 0). */
  scale: readonly [number, number, number];
}

export interface ShapeParams {
  /** Primary radius or half-width in mm. */
  radius: number;
  /** Secondary half-height in mm (used by roundedBox, egg, drop, capsule). */
  height?: number;
  /** Edge/corner roundness in mm. */
  roundness: number;
  /** Extrusion half-thickness along local Z in mm. */
  halfThickness: number;
  /** Star point count (default 5). */
  points?: number;
  /** Star inner radius ratio (0..1, default 0.48). */
  innerRatio?: number;
  /** Moon inner cutout radius in mm. */
  innerRadius?: number;
  /** Moon inner cutout X offset in mm. */
  cutOffset?: number;

  // --- Side thickness profiling (all optional; omitted = M2 behaviour, byte-identical) ---
  /** Front (+Z) silhouette taper in -0.5..0.5 (positive narrows toward the front face). */
  frontTaper?: number;
  /** Back (-Z) silhouette taper in -0.5..0.5 (positive narrows toward the back face). */
  backTaper?: number;
  /** Front (+Z) half-thickness in mm (falls back to halfThickness). */
  frontThickness?: number;
  /** Back (-Z) half-thickness in mm (falls back to halfThickness). */
  backThickness?: number;

  // --- 'freehand' ---
  /** Closed simple polygon in mm, local XY (any winding; cleaned to CCW by the tools). */
  contour?: readonly (readonly [number, number])[];

  // --- 'limb' ---
  /** Spine polyline in mm, local XYZ. */
  spine?: readonly (readonly [number, number, number])[];
  /** Tube DIAMETER at the first spine point, mm. */
  startThickness?: number;
  /** Tube DIAMETER at the last spine point, mm. */
  endThickness?: number;
  /** Round (default) or flat end caps. */
  roundCaps?: boolean;

  // --- 'eyes' ---
  /** Distance between the two eye centres, mm. */
  eyeSpacing?: number;
  /** Eye radius, mm. */
  eyeRadius?: number;
  /** How far the eye centre sinks behind the local Z = 0 surface plane, mm (negative protrudes). */
  eyeInset?: number;
  /** Optional pupil/iris colour painted on the front of each eye. */
  pupilColour?: readonly [number, number, number];

  // --- 'smile' ---
  smileStart?: readonly [number, number, number];
  smileControl?: readonly [number, number, number];
  smileEnd?: readonly [number, number, number];
  /** Tube DIAMETER of the smile stroke, mm. */
  smileThickness?: number;
  /** ibbon = raised clay (add), crease = carved groove (subtract). */
  smileMode?: SmileMode;

  // --- 'importedMesh' / 'sculptedMesh' ---
  /** Content-hash id of the imported / sculpted mesh in the immutable asset registry. */
  assetId?: string;
  /** Local (centred, unscaled) AABB of the mesh in mm; lets bounds/projection work without the mesh. */
  meshMin?: readonly [number, number, number];
  meshMax?: readonly [number, number, number];

  // --- 'pipe' ---
  /** Spine control points in mm, local XYZ. */
  pipePoints?: readonly (readonly [number, number, number])[];
  /** Tube RADIUS at the first point, mm. */
  pipeRadius?: number;
  /** Tube RADIUS at the last point, mm (defaults to `pipeRadius`). */
  pipeEndRadius?: number;
  /** Join the last point back to the first (a loop / ring). */
  pipeClosed?: boolean;
}

export interface ScenePart {
  /** Stable immutable part identifier; never derived from array index. */
  readonly id: string;
  readonly shape: ShapeKind;
  readonly params: ShapeParams;
  readonly transform: PartTransform;
  /** Smooth union/subtraction blend radius in mm. */
  readonly meltRadius: number;
  /** Linear-ish RGB in [0, 1]. */
  readonly colour: readonly [number, number, number];
  readonly operation: PartOperation;
  /** Mirror across X = 0 symmetry plane. */
  readonly mirrorX?: boolean;
  /** Optional smooth base flatten at Y = flattenBaseY (mm). */
  readonly flattenBaseY?: number;
  /**
   * Resolved BVH of an `importedMesh` part. Attached by the asset registry right before meshing
   * (in the worker); never structured-cloned and absent on the main thread, where the part falls
   * back to its `meshMin..meshMax` box.
   */
  readonly bvh?: MeshBVH;
}

/**
 * Default authored clay parcel (~68 mm across, X-symmetric, sitting on Y = 0): a plump pillowed
 * body, two round side lobes and two finger-press cut-outs. Every part is a separate piece of
 * clay (meltRadius: 0); Voxel Remesh fuses pieces on demand instead of live continuous melt.
 */
export const DEFAULT_SCENE: readonly ScenePart[] = [
  {
    id: 'parcel-body',
    shape: 'roundedBox',
    params: {
      radius: 23,
      height: 10.5,
      roundness: 10,
      halfThickness: 15,
    },
    transform: {
      position: [0, 12.5, 0],
      rotation: [0.05, 0, 0],
      scale: [1.14, 0.88, 1.04],
    },
    meltRadius: 0,
    // #C86738 clay mid in sRGB-normalized [0..1]
    colour: [0.784, 0.404, 0.22],
    operation: 'add',
    flattenBaseY: 0,
  },
  {
    id: 'parcel-lobes',
    shape: 'egg',
    params: {
      radius: 8.5,
      height: 9.5,
      roundness: 5,
      halfThickness: 12,
    },
    transform: {
      position: [23.5, 9.5, 3],
      rotation: [0, 0.22, -0.26],
      scale: [1.0, 0.92, 0.94],
    },
    meltRadius: 0,
    colour: [0.784, 0.404, 0.22],
    operation: 'add',
    mirrorX: true,
    flattenBaseY: 0,
  },
  {
    id: 'parcel-press-top',
    shape: 'circle',
    params: {
      radius: 4.5,
      roundness: 3.5,
      halfThickness: 8,
    },
    transform: {
      position: [8.5, 17.5, 13.5],
      rotation: [0.25, 0.15, 0],
      scale: [1.2, 0.9, 0.7],
    },
    meltRadius: 0,
    colour: [0.784, 0.404, 0.22],
    operation: 'subtract',
    mirrorX: true,
  },
  {
    id: 'parcel-press-front',
    shape: 'circle',
    params: {
      radius: 4.0,
      roundness: 3.0,
      halfThickness: 7,
    },
    transform: {
      position: [13.5, 11.5, 14.8],
      rotation: [0.08, -0.18, 0],
      scale: [1.1, 0.85, 0.65],
    },
    meltRadius: 0,
    colour: [0.784, 0.404, 0.22],
    operation: 'subtract',
    mirrorX: true,
  },
];
