// Pure magnetic snapping for the 3D transform gizmo.
// Zero imports from three, react, or DOM APIs.
//
// Priority per axis (highest first):
//   1. Centre axis  X = 0            (2.5 mm)
//   2. Floor        Y = 0 (bottom)   (2.5 mm)
//   3. Sibling part centres / edges  (2.0 mm)
//   4. Grid         1 / 5 / 10 mm    (half a cell, capped)
//
// `snapPosition` never mutates its inputs; it returns the corrected position plus the hairline
// guides the viewport should draw ONLY while a drag is live.

import type { WorldBounds } from '../sdf/bounds';
import type { Vec3 } from './transforms';

export type SnapGridMm = 1 | 5 | 10;
export type SnapAxis = 'x' | 'y' | 'z';
export type SnapKind = 'center' | 'floor' | 'sibling' | 'grid';

export interface SnapGuide {
  readonly axis: SnapAxis;
  /** World coordinate of the guide line (0 for the centre axis / floor). */
  readonly value: number;
  readonly kind: SnapKind;
  readonly start: Vec3;
  readonly end: Vec3;
}

export interface SnapOptions {
  readonly snapEnabled?: boolean;
  readonly gridMm?: SnapGridMm;
  readonly axisThresholdMm?: number;
  readonly floorThresholdMm?: number;
  readonly siblingThresholdMm?: number;
  /** Grid catch radius. Defaults to half a cell, capped at 2 mm. */
  readonly gridThresholdMm?: number;
  /** Angular snap step in degrees for `snapAngleDeg`. */
  readonly angleStepDeg?: number;
}

export interface SnapResult {
  readonly snappedPosition: Vec3;
  /** Correction applied to the desired position (zero when nothing snapped). */
  readonly delta: Vec3;
  readonly guides: SnapGuide[];
}

export const DEFAULT_AXIS_THRESHOLD_MM = 2.5;
export const DEFAULT_FLOOR_THRESHOLD_MM = 2.5;
export const DEFAULT_SIBLING_THRESHOLD_MM = 2;
export const DEFAULT_ANGLE_STEP_DEG = 15;

const DEFAULT_GRID_MM: SnapGridMm = 5;

function axisIndex(axis: SnapAxis): 0 | 1 | 2 {
  return axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
}

function boundsMin(b: WorldBounds, axis: 0 | 1 | 2): number {
  return axis === 0 ? b.minX : axis === 1 ? b.minY : b.minZ;
}

function boundsMax(b: WorldBounds, axis: 0 | 1 | 2): number {
  return axis === 0 ? b.maxX : axis === 1 ? b.maxY : b.maxZ;
}

function boundsCentre(b: WorldBounds, axis: 0 | 1 | 2): number {
  return (boundsMin(b, axis) + boundsMax(b, axis)) * 0.5;
}

/** Span of the guide line across the moving box plus the box it snapped to. */
function guideSpan(
  bounds: WorldBounds,
  partner: WorldBounds | null,
): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
  if (!partner) {
    return {
      minX: bounds.minX,
      maxX: bounds.maxX,
      minY: bounds.minY,
      maxY: bounds.maxY,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
    };
  }
  return {
    minX: Math.min(bounds.minX, partner.minX),
    maxX: Math.max(bounds.maxX, partner.maxX),
    minY: Math.min(bounds.minY, partner.minY),
    maxY: Math.max(bounds.maxY, partner.maxY),
    minZ: Math.min(bounds.minZ, partner.minZ),
    maxZ: Math.max(bounds.maxZ, partner.maxZ),
  };
}

function makeGuide(
  axis: SnapAxis,
  value: number,
  kind: SnapKind,
  bounds: WorldBounds,
  partner: WorldBounds | null,
): SnapGuide {
  const span = guideSpan(bounds, partner);
  const centreZ = (span.minZ + span.maxZ) * 0.5;
  const centreY = (span.minY + span.maxY) * 0.5;
  if (axis === 'x') {
    return { axis, value, kind, start: [value, span.minY, centreZ], end: [value, span.maxY, centreZ] };
  }
  if (axis === 'y') {
    return { axis, value, kind, start: [span.minX, value, centreZ], end: [span.maxX, value, centreZ] };
  }
  return { axis, value, kind, start: [span.minX, centreY, value], end: [span.maxX, centreY, value] };
}

/** Nearest sibling anchor (centre, min or max) for the moving box's matching anchor. */
function bestSiblingSnap(
  axis: 0 | 1 | 2,
  bounds: WorldBounds,
  siblings: readonly WorldBounds[],
  threshold: number,
): { correction: number; partner: WorldBounds; anchor: number } | null {
  const movingAnchors = [boundsCentre(bounds, axis), boundsMin(bounds, axis), boundsMax(bounds, axis)];
  let best: { correction: number; partner: WorldBounds; anchor: number } | null = null;
  for (const sibling of siblings) {
    const siblingAnchors = [
      boundsCentre(sibling, axis),
      boundsMin(sibling, axis),
      boundsMax(sibling, axis),
    ];
    for (const moving of movingAnchors) {
      for (const target of siblingAnchors) {
        const diff = target - moving;
        if (Math.abs(diff) > threshold) continue;
        if (!best || Math.abs(diff) < Math.abs(best.correction)) {
          best = { correction: diff, partner: sibling, anchor: target };
        }
      }
    }
  }
  return best;
}

/**
 * Snaps a moving selection (already translated to `bounds`) to the strongest nearby anchor.
 * `desiredPosition` is the selection pivot / gizmo position; `delta` is the correction to add.
 */
export function snapPosition(
  desiredPosition: Vec3,
  bounds: WorldBounds,
  siblings: readonly WorldBounds[] = [],
  options: SnapOptions = {},
): SnapResult {
  if (options.snapEnabled === false) {
    return { snappedPosition: desiredPosition, delta: [0, 0, 0], guides: [] };
  }

  const gridMm = options.gridMm ?? DEFAULT_GRID_MM;
  const axisThreshold = options.axisThresholdMm ?? DEFAULT_AXIS_THRESHOLD_MM;
  const floorThreshold = options.floorThresholdMm ?? DEFAULT_FLOOR_THRESHOLD_MM;
  const siblingThreshold = options.siblingThresholdMm ?? DEFAULT_SIBLING_THRESHOLD_MM;
  const gridThreshold = options.gridThresholdMm ?? Math.min(gridMm * 0.5, 2);

  const corrections: [number, number, number] = [0, 0, 0];
  const snapped: [boolean, boolean, boolean] = [false, false, false];
  const guides: SnapGuide[] = [];

  // 1. Centre axis X = 0.
  const centreX = boundsCentre(bounds, 0);
  if (Math.abs(centreX) <= axisThreshold) {
    corrections[0] = -centreX;
    snapped[0] = true;
    guides.push(makeGuide('x', 0, 'center', bounds, null));
  }

  // 2. Floor Y = 0: the BOTTOM of the selection lands on the build plate.
  if (Math.abs(bounds.minY) <= floorThreshold) {
    corrections[1] = -bounds.minY;
    snapped[1] = true;
    guides.push(makeGuide('y', 0, 'floor', bounds, null));
  }

  // 3. Sibling centres / edges.
  for (const axis of [0, 1, 2] as const) {
    if (snapped[axis]) continue;
    const partner = bestSiblingSnap(axis, bounds, siblings, siblingThreshold);
    if (!partner) continue;
    corrections[axis] = partner.correction;
    snapped[axis] = true;
    guides.push(makeGuide(axis === 0 ? 'x' : axis === 1 ? 'y' : 'z', partner.anchor, 'sibling', bounds, partner.partner));
  }

  // 4. Grid (only on axes not already snapped to the axis / floor / a sibling).
  for (const axis of [0, 1, 2] as const) {
    if (snapped[axis]) continue;
    const value = desiredPosition[axis];
    const nearest = Math.round(value / gridMm) * gridMm;
    if (Math.abs(nearest - value) <= gridThreshold) {
      corrections[axis] = nearest - value;
      snapped[axis] = true;
      guides.push(makeGuide(axis === 0 ? 'x' : axis === 1 ? 'y' : 'z', nearest, 'grid', bounds, null));
    }
  }

  const snappedPosition: Vec3 = [
    desiredPosition[0] + corrections[0],
    desiredPosition[1] + corrections[1],
    desiredPosition[2] + corrections[2],
  ];
  return { snappedPosition, delta: corrections, guides };
}

/** Snaps an angle in DEGREES to the nearest `stepDeg` increment when snapping is on. */
export function snapAngleDeg(
  angleDeg: number,
  snapEnabled: boolean = true,
  stepDeg: number = DEFAULT_ANGLE_STEP_DEG,
): number {
  if (!snapEnabled || !Number.isFinite(angleDeg)) return angleDeg;
  const step = stepDeg > 1e-6 ? stepDeg : DEFAULT_ANGLE_STEP_DEG;
  const snapped = Math.round(angleDeg / step) * step;
  return snapped === 0 ? 0 : snapped;
}

/** Snaps an angle in RADIANS to the nearest `stepDeg` increment when snapping is on. */
export function snapAngleRad(
  angleRad: number,
  snapEnabled: boolean = true,
  stepDeg: number = DEFAULT_ANGLE_STEP_DEG,
): number {
  const deg = snapAngleDeg((angleRad * 180) / Math.PI, snapEnabled, stepDeg);
  return (deg * Math.PI) / 180;
}

/** Translates a world AABB by `delta` (used to build the candidate bounds during a drag). */
export function translateBounds(b: WorldBounds, delta: Vec3): WorldBounds {
  return {
    minX: b.minX + delta[0],
    maxX: b.maxX + delta[0],
    minY: b.minY + delta[1],
    maxY: b.maxY + delta[1],
    minZ: b.minZ + delta[2],
    maxZ: b.maxZ + delta[2],
  };
}

/** Axis-aligned extent of a set of boxes on `axis` (for UI guide lengths). */
export function boundsAxisExtent(bounds: readonly WorldBounds[], axis: SnapAxis): [number, number] {
  const i = axisIndex(axis);
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bounds) {
    lo = Math.min(lo, boundsMin(b, i));
    hi = Math.max(hi, boundsMax(b, i));
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0];
}
