// Front-surface queries so eyes / smiles hug the body. Zero imports from three, react, or DOM.

import type { Vec3 } from '../geometry/transforms';
import { computeSceneBounds } from '../sdf/bounds';
import { evaluateDistance } from '../sdf/evaluate';
import type { ScenePart } from '../sdf/types';
import { sampleSmileArc } from '../sdf/smile';

const MARCH_STEP_MM = 0.5;
const BISECT_ITERATIONS = 22;

/** Parts that define the "body" a face feature sits on: additive, and not faces themselves. */
function bodyParts(parts: readonly ScenePart[]): ScenePart[] {
  return parts.filter(
    (p) => p.operation === 'add' && p.shape !== 'eyes' && p.shape !== 'smile',
  );
}

/**
 * World Z of the additive body's FRONT (+Z) surface at world (x, y): marches the additive SDF
 * from above the bounds downward, then bisects the first outside→inside crossing. Returns
 * `null` when the ray through (x, y) misses the clay entirely.
 */
export function computeFrontSurfaceZ(
  parts: readonly ScenePart[],
  x: number,
  y: number,
): number | null {
  const body = bodyParts(parts);
  if (body.length === 0) return null;
  const bounds = computeSceneBounds(body, 0);
  let zHi = bounds.maxZ + 1;
  const zMin = bounds.minZ - 1;

  if (evaluateDistance(body, x, y, zHi) <= 0) return zHi; // pathological: start inside
  for (let z = zHi - MARCH_STEP_MM; z >= zMin; z -= MARCH_STEP_MM) {
    if (evaluateDistance(body, x, y, z) <= 0) {
      let lo = z; // inside
      zHi = z + MARCH_STEP_MM; // outside
      for (let i = 0; i < BISECT_ITERATIONS; i++) {
        const mid = (lo + zHi) * 0.5;
        if (evaluateDistance(body, x, y, mid) <= 0) lo = mid;
        else zHi = mid;
      }
      return (lo + zHi) * 0.5;
    }
  }
  return null;
}

/** Front surface Z under the eye position (x, y); eyes then sit on this plane. */
export function computeEyeFrontZ(parts: readonly ScenePart[], x: number, y: number): number | null {
  return computeFrontSurfaceZ(parts, x, y);
}

/** Front surface Z under a smile point (x, y). */
export function computeSmileFrontZ(
  parts: readonly ScenePart[],
  x: number,
  y: number,
): number | null {
  return computeFrontSurfaceZ(parts, x, y);
}

/**
 * Best single local-Z plane for a pair of eyes centred at (x, y): the average of the front
 * surface under each eye (so both eyes touch a curved head). `null` when neither eye is over clay.
 */
export function computeEyePairZ(
  parts: readonly ScenePart[],
  x: number,
  y: number,
  spacing: number,
): number | null {
  const left = computeEyeFrontZ(parts, x - spacing * 0.5, y);
  const right = computeEyeFrontZ(parts, x + spacing * 0.5, y);
  if (left === null && right === null) return null;
  if (left === null) return right;
  if (right === null) return left;
  return (left + right) * 0.5;
}

/**
 * Sets the Z of a smile's three local control points so the arc rides the body's front
 * surface. Points that miss the clay fall back to `fallbackZ`. Quadratic Bezier midpoint
 * Z = ¼a + ½c + ¼b, so the control Z is solved to put the arc's midpoint on the surface.
 */
export function hugSmileToSurface(
  parts: readonly ScenePart[],
  start: Vec3,
  control: Vec3,
  end: Vec3,
  fallbackZ: number = 0,
): { start: Vec3; control: Vec3; end: Vec3 } {
  const zStart = computeSmileFrontZ(parts, start[0], start[1]) ?? fallbackZ;
  const zEnd = computeSmileFrontZ(parts, end[0], end[1]) ?? fallbackZ;
  const mid = sampleSmileArc(
    { radius: 1, roundness: 0, halfThickness: 1, smileStart: start, smileControl: control, smileEnd: end },
    2,
  )[1];
  const midX = mid ? mid[0] : (start[0] + end[0]) * 0.5;
  const midY = mid ? mid[1] : (start[1] + end[1]) * 0.5;
  const zMid = computeSmileFrontZ(parts, midX, midY) ?? (zStart + zEnd) * 0.5;
  const zControl = 2 * zMid - 0.5 * (zStart + zEnd);
  return {
    start: [start[0], start[1], zStart],
    control: [control[0], control[1], zControl],
    end: [end[0], end[1], zEnd],
  };
}
