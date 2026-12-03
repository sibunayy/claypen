// Factories that build clean, editable `DocumentPart`s for every tool.
// Zero imports from three, react, or DOM APIs.

import { buildFreehandContour } from '../geometry/freehand';
import type { Vec2, Vec3 } from '../geometry/transforms';
import { contourInscribedRadius } from '../mesh/inflate2d';
import { limbPointRadii, limbRadii } from '../sdf/limb';
import {
  DEFAULT_SMILE_CONTROL,
  DEFAULT_SMILE_END,
  DEFAULT_SMILE_START,
  DEFAULT_SMILE_THICKNESS,
} from '../sdf/smile';
import type {
  ParametricShapeKind,
  PartTransform,
  ShapeKind,
  ShapeParams,
  SmileMode,
} from '../sdf/types';
import type { DocumentPart } from './types';

export const DEFAULT_CLAY_COLOUR: readonly [number, number, number] = [0.784, 0.404, 0.22];

export const IDENTITY_TRANSFORM: PartTransform = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  circle: 'Circle',
  roundedBox: 'Rounded Box',
  star: 'Star',
  heart: 'Heart',
  egg: 'Egg',
  capsule: 'Capsule',
  triangle: 'Triangle',
  drop: 'Drop',
  moon: 'Moon',
  freehand: 'Freehand',
  limb: 'Limb',
  eyes: 'Eyes',
  smile: 'Smile',
  importedMesh: 'Imported Model',
  sculptedMesh: 'Sculpted Mesh',
  pipe: 'Pipe',
};

export interface BasePartInit {
  id: string;
  name?: string;
  position?: readonly [number, number, number];
  rotation?: readonly [number, number, number];
  scale?: readonly [number, number, number];
  colour?: readonly [number, number, number];
  meltRadius?: number;
  mirrorX?: boolean;
  groupId?: string | null;
  flattenBaseY?: number;
}

function basePart(
  init: BasePartInit,
  shape: ShapeKind,
  params: ShapeParams,
  defaults: { meltRadius: number; operation: 'add' | 'subtract'; mirrorX?: boolean },
): DocumentPart {
  const part: DocumentPart = {
    id: init.id,
    name: init.name ?? SHAPE_LABELS[shape],
    visible: true,
    locked: false,
    groupId: init.groupId ?? null,
    sourceKind: shape,
    shape,
    params,
    transform: {
      position: init.position ?? [0, 0, 0],
      rotation: init.rotation ?? [0, 0, 0],
      scale: init.scale ?? [1, 1, 1],
    },
    meltRadius: init.meltRadius ?? defaults.meltRadius,
    colour: init.colour ?? DEFAULT_CLAY_COLOUR,
    operation: defaults.operation,
    mirrorX: init.mirrorX ?? defaults.mirrorX ?? false,
  };
  return init.flattenBaseY !== undefined ? { ...part, flattenBaseY: init.flattenBaseY } : part;
}

export interface ShapeToolOptions {
  /** Size (radius / half-width) in mm. */
  size?: number;
  starPoints?: number;
  starInnerRatio?: number;
}

/**
 * Plump, spherical-by-default parameters for each of the 9 parametric shapes at a given `size`
 * (mm). Dome heights match the cross-section width so a Circle is a true 3D sphere, an Egg / Drop
 * / Capsule has a round cross-section, and flat-outline shapes (star, heart, triangle, moon)
 * inflate into pillowed balloons instead of cookie-cutter slabs.
 */
export function defaultParametricParams(kind: ParametricShapeKind, options: ShapeToolOptions = {}): ShapeParams {
  const r = options.size ?? 14;
  const bevel = Math.min(5, Math.max(1.5, r * 0.2));
  switch (kind) {
    case 'circle': {
      // Silhouette radius = radius + roundness; dome height = the same → a true sphere.
      const roundness = Math.max(2, r * 0.35);
      return { radius: r, roundness, halfThickness: r + roundness };
    }
    case 'roundedBox':
      return { radius: r, height: r * 0.8, roundness: r * 0.4, halfThickness: r * 0.7 };
    case 'star': {
      const roundness = Math.max(1.5, r * 0.22);
      return {
        radius: r,
        roundness,
        halfThickness: Math.max(3, r * 0.5),
        points: options.starPoints ?? 5,
        innerRatio: options.starInnerRatio ?? 0.48,
      };
    }
    case 'heart':
      return { radius: r, roundness: Math.max(1.5, r * 0.2), halfThickness: Math.max(3, r * 0.65) };
    case 'egg':
      return { radius: r * 0.8, height: r * 1.05, roundness: bevel, halfThickness: r * 0.8 + bevel };
    case 'capsule': {
      const roundness = Math.max(1.5, r * 0.18);
      return { radius: r * 0.55, height: r * 0.9, roundness, halfThickness: r * 0.55 + roundness };
    }
    case 'triangle':
      return { radius: r, roundness: Math.max(1.5, r * 0.2), halfThickness: Math.max(3, r * 0.55) };
    case 'drop':
      return { radius: r * 0.75, height: r * 1.25, roundness: bevel, halfThickness: r * 0.75 + bevel };
    case 'moon':
      return {
        radius: r,
        roundness: Math.max(1.5, r * 0.15),
        halfThickness: Math.max(3, r * 0.45),
        innerRadius: r * 0.8,
        cutOffset: r * 0.55,
      };
  }
}

export function createShapePart(
  kind: ParametricShapeKind,
  init: BasePartInit,
  options: ShapeToolOptions = {},
): DocumentPart {
  return basePart(init, kind, defaultParametricParams(kind, options), {
    meltRadius: 0,
    operation: 'add',
  });
}

export interface FreehandPartInit extends BasePartInit {
  halfThickness?: number;
  roundness?: number;
}

/**
 * Freehand part from an ALREADY clean contour (see `buildFreehandContour`). The dome height
 * defaults to the contour's inscribed radius (thickness ratio 1.0) with full-round profile
 * roundness, so a drawn loop inflates into a plump spherical clay pillow — never a flat slab.
 */
export function createFreehandPart(contour: readonly Vec2[], init: FreehandPartInit): DocumentPart {
  let maxR = 1;
  for (const p of contour) maxR = Math.max(maxR, Math.hypot(p[0], p[1]));
  const inscribed = Math.max(1.5, contourInscribedRadius(contour));
  return basePart(
    init,
    'freehand',
    {
      radius: maxR,
      roundness: init.roundness ?? inscribed,
      halfThickness: init.halfThickness ?? inscribed,
      contour: contour.map((p): [number, number] => [p[0], p[1]]),
    },
    { meltRadius: 0, operation: 'add' },
  );
}

/** Freehand part straight from a raw pointer stroke: smoothed, auto-closed and cleaned. */
export function createFreehandPartFromStroke(raw: readonly Vec2[], init: FreehandPartInit): DocumentPart {
  return createFreehandPart(buildFreehandContour(raw).contour, init);
}

export interface LimbPartInit extends BasePartInit {
  startThickness?: number;
  endThickness?: number;
  roundCaps?: boolean;
}

export function createLimbPart(spine: readonly Vec3[], init: LimbPartInit): DocumentPart {
  const startThickness = init.startThickness ?? 9;
  const endThickness = init.endThickness ?? 5;
  const maxD = Math.max(startThickness, endThickness);
  return basePart(
    init,
    'limb',
    {
      radius: maxD * 0.5,
      roundness: 0,
      halfThickness: maxD * 0.5,
      spine: spine.map((p): [number, number, number] => [p[0], p[1], p[2]]),
      startThickness,
      endThickness,
      roundCaps: init.roundCaps ?? true,
    },
    { meltRadius: 0, operation: 'add' },
  );
}

export interface EyesPartInit extends BasePartInit {
  eyeSpacing?: number;
  eyeRadius?: number;
  eyeInset?: number;
  pupilColour?: readonly [number, number, number];
}

export const EYE_WHITE: readonly [number, number, number] = [0.96, 0.94, 0.9];

export function createEyesPart(init: EyesPartInit): DocumentPart {
  const eyeRadius = init.eyeRadius ?? 4.5;
  const params: ShapeParams = {
    radius: eyeRadius,
    roundness: 0,
    halfThickness: eyeRadius,
    eyeSpacing: init.eyeSpacing ?? 18,
    eyeRadius,
    eyeInset: init.eyeInset ?? eyeRadius * 0.35,
    ...(init.pupilColour ? { pupilColour: init.pupilColour } : {}),
  };
  return basePart({ ...init, colour: init.colour ?? EYE_WHITE }, 'eyes', params, {
    meltRadius: 0,
    operation: 'add',
  });
}

export interface SmilePartInit extends BasePartInit {
  smileStart?: Vec3;
  smileControl?: Vec3;
  smileEnd?: Vec3;
  smileThickness?: number;
  smileMode?: SmileMode;
}

export function createSmilePart(init: SmilePartInit): DocumentPart {
  const mode: SmileMode = init.smileMode ?? 'crease';
  const thickness = init.smileThickness ?? DEFAULT_SMILE_THICKNESS;
  const params: ShapeParams = {
    radius: thickness,
    roundness: 0,
    halfThickness: thickness,
    smileStart: init.smileStart ?? DEFAULT_SMILE_START,
    smileControl: init.smileControl ?? DEFAULT_SMILE_CONTROL,
    smileEnd: init.smileEnd ?? DEFAULT_SMILE_END,
    smileThickness: thickness,
    smileMode: mode,
  };
  return basePart(init, 'smile', params, {
    meltRadius: 0,
    operation: mode === 'crease' ? 'subtract' : 'add',
  });
}

export interface ImportedMeshPartInit extends BasePartInit {
  /** Content-hash id of the mesh in the asset registry. */
  assetId: string;
  /** Local (centred, unscaled) AABB of the mesh in mm. */
  meshMin: readonly [number, number, number];
  meshMax: readonly [number, number, number];
}

/** A part that references an imported mesh strictly by `assetId` (never holds the triangles). */
export function createImportedMeshPart(init: ImportedMeshPartInit): DocumentPart {
  const hx = (init.meshMax[0] - init.meshMin[0]) * 0.5;
  const hy = (init.meshMax[1] - init.meshMin[1]) * 0.5;
  const hz = (init.meshMax[2] - init.meshMin[2]) * 0.5;
  return basePart(
    init,
    'importedMesh',
    {
      radius: Math.max(hx, hy, hz, 1),
      roundness: 0,
      halfThickness: Math.max(hz, 0.5),
      assetId: init.assetId,
      meshMin: [init.meshMin[0], init.meshMin[1], init.meshMin[2]],
      meshMax: [init.meshMax[0], init.meshMax[1], init.meshMax[2]],
    },
    { meltRadius: 0, operation: 'add' },
  );
}

export interface SculptedMeshPartInit extends BasePartInit {
  /** Local (centred, unscaled) AABB of the sculpted mesh in mm. */
  meshMin: readonly [number, number, number];
  meshMax: readonly [number, number, number];
}

/** A part whose geometry the user sculpted directly; the triangles live in the asset store. */
export function createSculptedMeshPart(assetId: string, options: SculptedMeshPartInit): DocumentPart {
  const hx = (options.meshMax[0] - options.meshMin[0]) * 0.5;
  const hy = (options.meshMax[1] - options.meshMin[1]) * 0.5;
  const hz = (options.meshMax[2] - options.meshMin[2]) * 0.5;
  return basePart(
    options,
    'sculptedMesh',
    {
      radius: Math.max(hx, hy, hz, 1),
      roundness: 0,
      halfThickness: Math.max(hz, 0.5),
      assetId,
      meshMin: [options.meshMin[0], options.meshMin[1], options.meshMin[2]],
      meshMax: [options.meshMax[0], options.meshMax[1], options.meshMax[2]],
    },
    { meltRadius: 0, operation: 'add' },
  );
}

export interface PipePartInit extends BasePartInit {
  /** Tube radius at the first point, mm (default 2.5). */
  radius?: number;
  /** Tube radius at the last point, mm (default = `radius`). */
  endRadius?: number;
  /** Join the last point back to the first. */
  closed?: boolean;
}

/** A smooth round tube swept through `points` (local XYZ, mm). */
export function createPipePart(points: readonly Vec3[], options: PipePartInit): DocumentPart {
  const radius = options.radius ?? 2.5;
  const endRadius = options.endRadius ?? radius;
  const maxR = Math.max(radius, endRadius);
  return basePart(
    options,
    'pipe',
    {
      radius: maxR,
      roundness: 0,
      halfThickness: maxR,
      pipePoints: points.map((p): [number, number, number] => [p[0], p[1], p[2]]),
      pipeRadius: radius,
      pipeEndRadius: endRadius,
      pipeClosed: options.closed === true,
    },
    { meltRadius: 0, operation: 'add' },
  );
}

/** Tube radius (mm) at the thickest end of a limb part, used by UI hit slop and framing. */
export function limbMaxRadius(part: DocumentPart): number {
  const { r0, r1 } = limbRadii(part.params);
  return Math.max(r0, r1, ...limbPointRadii(part.params.spine ?? [], r0, r1));
}
