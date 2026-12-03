import {
  flattenBase,
  foldSymmetryX,
  sminPoly,
  ssubPoly,
  toLocalPoint,
  type LocalPoint,
} from './ops';
import { isMeshAssetShape, sdImportedMesh3D } from './importedMesh';
import { resolvePartColour } from './partColour';
import { isPaintFieldEmpty, samplePaintFieldInto, type PaintFieldData } from './paintField';
import { extrudeShape3D } from './primitives';
import { sampleSculptField } from './sculptField';
import { isSculptFieldEmpty, type SculptFieldData } from './sculptTypes';
import type { ScenePart } from './types';

export { computePartBounds, computeSceneBounds, type WorldBounds } from './bounds';

/**
 * Central-difference step in mm used for SDF gradients (normals, Newton projection).
 * 0.20 mm suppresses sub-voxel SDF ripple on 0.7 mm grids while keeping crease normals crisp.
 */
export const GRADIENT_EPSILON = 0.2;

export interface SceneEvalResult {
  distance: number;
  r: number;
  g: number;
  b: number;
  dominantPartId: string;
}

const _localPoint: LocalPoint = { x: 0, y: 0, z: 0, minScale: 1 };
const _partColour: [number, number, number] = [0, 0, 0];
const _paintRgb: [number, number, number] = [0, 0, 0];

function evaluatePartDistance(part: ScenePart, wx: number, wy: number, wz: number): number {
  const px = part.mirrorX ? foldSymmetryX(wx) : wx;
  toLocalPoint(px, wy, wz, part.transform, _localPoint);
  const raw =
    isMeshAssetShape(part.shape)
      ? sdImportedMesh3D(part.bvh, part.params, _localPoint.x, _localPoint.y, _localPoint.z)
      : extrudeShape3D(part.shape, _localPoint.x, _localPoint.y, _localPoint.z, part.params);
  let d = raw * _localPoint.minScale;
  if (part.flattenBaseY !== undefined) {
    d = flattenBase(d, wy, part.flattenBaseY, 1.5);
  }
  return d;
}

/**
 * Adds the sculpt displacement (sign convention in sculptTypes.ts) to the base CSG distance.
 * Clay pulled outward is still clipped flat at a grounded part's `flattenBaseY` so a Pull near the
 * bed can never poke below Y = 0 or break the pressed-foot contact.
 */
function applySculpt(
  parts: readonly ScenePart[],
  base: number,
  sculptField: SculptFieldData,
  wx: number,
  wy: number,
  wz: number,
): number {
  const delta = sampleSculptField(sculptField, wx, wy, wz);
  if (delta === 0) return base;
  let d = base + delta;
  if (delta < 0) {
    for (let i = 0; i < parts.length; i++) {
      const floorY = parts[i]?.flattenBaseY;
      if (floorY !== undefined) d = Math.max(d, floorY - wy);
    }
  }
  return d;
}

/**
 * Fast distance-only evaluation (zero allocations) for gradient, Newton projection, and curvature.
 * `sculptField` (optional) adds the volumetric displacement on top of the base CSG distance.
 */
export function evaluateDistance(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
  sculptField?: SculptFieldData,
): number {
  if (parts.length === 0) return 1e6;

  let acc = 1e6;
  let hasAdd = false;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const d = evaluatePartDistance(part, wx, wy, wz);

    if (part.operation === 'add') {
      if (!hasAdd) {
        acc = d;
        hasAdd = true;
      } else {
        acc = sminPoly(acc, d, part.meltRadius).distance;
      }
    } else if (hasAdd) {
      acc = ssubPoly(acc, d, part.meltRadius);
    }
  }

  if (sculptField && !isSculptFieldEmpty(sculptField)) {
    return applySculpt(parts, acc, sculptField, wx, wy, wz);
  }
  return acc;
}

/**
 * Full scene evaluation returning combined distance (base + sculpt), smooth-blended RGB colour
 * (with volumetric paint strokes layered on top), and dominant immutable `partId` for picking.
 */
export function evaluateScene(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
): SceneEvalResult {
  if (parts.length === 0) {
    return { distance: 1e6, r: 0.78, g: 0.4, b: 0.22, dominantPartId: '' };
  }

  let acc = 1e6;
  let r = 0.78;
  let g = 0.4;
  let b = 0.22;
  let dominantPartId = parts[0]?.id ?? '';
  let hasAdd = false;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const d = evaluatePartDistance(part, wx, wy, wz);

    if (part.operation === 'add') {
      // `_localPoint` still holds this part's local coordinates from evaluatePartDistance.
      resolvePartColour(part, _localPoint.x, _localPoint.y, _localPoint.z, _partColour);
      if (!hasAdd) {
        acc = d;
        r = _partColour[0];
        g = _partColour[1];
        b = _partColour[2];
        dominantPartId = part.id;
        hasAdd = true;
      } else {
        const blend = sminPoly(acc, d, part.meltRadius);
        const wA = blend.weightA;
        const wB = 1 - wA;
        acc = blend.distance;
        r = r * wA + _partColour[0] * wB;
        g = g * wA + _partColour[1] * wB;
        b = b * wA + _partColour[2] * wB;
        if (wB > 0.5) {
          dominantPartId = part.id;
        }
      }
    } else if (hasAdd) {
      acc = ssubPoly(acc, d, part.meltRadius);
    }
  }

  if (sculptField && !isSculptFieldEmpty(sculptField)) {
    acc = applySculpt(parts, acc, sculptField, wx, wy, wz);
  }
  if (paintField && !isPaintFieldEmpty(paintField)) {
    _paintRgb[0] = r;
    _paintRgb[1] = g;
    _paintRgb[2] = b;
    samplePaintFieldInto(paintField, wx, wy, wz, _paintRgb, _paintRgb);
    r = _paintRgb[0];
    g = _paintRgb[1];
    b = _paintRgb[2];
  }

  return { distance: acc, r, g, b, dominantPartId };
}

/**
 * Central-difference SDF gradient at (wx, wy, wz). Writes [gx, gy, gz] into `out`.
 */
export function computeGradient(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
  out: [number, number, number],
  eps: number = GRADIENT_EPSILON,
  sculptField?: SculptFieldData,
): void {
  const dx =
    evaluateDistance(parts, wx + eps, wy, wz, sculptField) -
    evaluateDistance(parts, wx - eps, wy, wz, sculptField);
  const dy =
    evaluateDistance(parts, wx, wy + eps, wz, sculptField) -
    evaluateDistance(parts, wx, wy - eps, wz, sculptField);
  const dz =
    evaluateDistance(parts, wx, wy, wz + eps, sculptField) -
    evaluateDistance(parts, wx, wy, wz - eps, sculptField);
  const inv2Eps = 0.5 / eps;
  out[0] = dx * inv2Eps;
  out[1] = dy * inv2Eps;
  out[2] = dz * inv2Eps;
}
