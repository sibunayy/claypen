import {
  flattenBase,
  foldSymmetryX,
  sminPoly,
  ssubPoly,
  toLocalPoint,
  type LocalPoint,
} from './ops';
import { extrudeShape3D } from './primitives';
import type { ScenePart } from './types';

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

export interface WorldBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

const _localPoint: LocalPoint = { x: 0, y: 0, z: 0, minScale: 1 };

function evaluatePartDistance(part: ScenePart, wx: number, wy: number, wz: number): number {
  const px = part.mirrorX ? foldSymmetryX(wx) : wx;
  toLocalPoint(px, wy, wz, part.transform, _localPoint);
  const raw = extrudeShape3D(
    part.shape,
    _localPoint.x,
    _localPoint.y,
    _localPoint.z,
    part.params,
  );
  let d = raw * _localPoint.minScale;
  if (part.flattenBaseY !== undefined) {
    d = flattenBase(d, wy, part.flattenBaseY, 1.5);
  }
  return d;
}

/**
 * Fast distance-only evaluation (zero allocations) for gradient, Newton projection, and curvature.
 */
export function evaluateDistance(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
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

  return acc;
}

/**
 * Full scene evaluation returning combined distance, smooth-blended RGB colour,
 * and dominant immutable `partId` for picking.
 */
export function evaluateScene(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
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
      if (!hasAdd) {
        acc = d;
        r = part.colour[0];
        g = part.colour[1];
        b = part.colour[2];
        dominantPartId = part.id;
        hasAdd = true;
      } else {
        const blend = sminPoly(acc, d, part.meltRadius);
        const wA = blend.weightA;
        const wB = 1 - wA;
        acc = blend.distance;
        r = r * wA + part.colour[0] * wB;
        g = g * wA + part.colour[1] * wB;
        b = b * wA + part.colour[2] * wB;
        if (wB > 0.5) {
          dominantPartId = part.id;
        }
      }
    } else if (hasAdd) {
      acc = ssubPoly(acc, d, part.meltRadius);
    }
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
): void {
  const dx =
    evaluateDistance(parts, wx + eps, wy, wz) - evaluateDistance(parts, wx - eps, wy, wz);
  const dy =
    evaluateDistance(parts, wx, wy + eps, wz) - evaluateDistance(parts, wx, wy - eps, wz);
  const dz =
    evaluateDistance(parts, wx, wy, wz + eps) - evaluateDistance(parts, wx, wy, wz - eps);
  const inv2Eps = 0.5 / eps;
  out[0] = dx * inv2Eps;
  out[1] = dy * inv2Eps;
  out[2] = dz * inv2Eps;
}

/**
 * Computes conservative per-axis world AABB from the union of additive parts' bounds
 * plus melt radius and extra padding (in mm).
 */
export function computeSceneBounds(
  parts: readonly ScenePart[],
  extraPadMm: number = 0,
): WorldBounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || part.operation === 'subtract') continue;

    const sx = part.transform.scale[0];
    const sy = part.transform.scale[1];
    const sz = part.transform.scale[2];
    const lx = (part.params.radius + part.params.roundness) * sx;
    const ly = ((part.params.height ?? part.params.radius) + part.params.roundness) * sy;
    const lz = (part.params.halfThickness + part.params.roundness) * sz;

    const rx = part.transform.rotation[0];
    const ry = part.transform.rotation[1];
    const rz = part.transform.rotation[2];

    // Conservative rotated AABB half-extents (exact for axis-aligned, tight for rotated)
    let halfX = lx;
    let halfY = ly;
    let halfZ = lz;
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      const cx = Math.cos(rx);
      const sxr = Math.sin(rx);
      const cy = Math.cos(ry);
      const syr = Math.sin(ry);
      const cz = Math.cos(rz);
      const szr = Math.sin(rz);

      const m00 = cy * cz;
      const m01 = sxr * syr * cz - cx * szr;
      const m02 = cx * syr * cz + sxr * szr;
      const m10 = cy * szr;
      const m11 = sxr * syr * szr + cx * cz;
      const m12 = cx * syr * szr - sxr * cz;
      const m20 = -syr;
      const m21 = sxr * cy;
      const m22 = cx * cy;

      halfX = Math.abs(m00) * lx + Math.abs(m01) * ly + Math.abs(m02) * lz;
      halfY = Math.abs(m10) * lx + Math.abs(m11) * ly + Math.abs(m12) * lz;
      halfZ = Math.abs(m20) * lx + Math.abs(m21) * ly + Math.abs(m22) * lz;
    }

    const pad = part.meltRadius + extraPadMm;
    const ex = halfX + pad;
    const ey = halfY + pad;
    const ez = halfZ + pad;

    const px = part.transform.position[0];
    const py = part.transform.position[1];
    const pz = part.transform.position[2];

    const xLo = part.mirrorX ? Math.min(px - ex, -px - ex) : px - ex;
    const xHi = part.mirrorX ? Math.max(px + ex, -px + ex) : px + ex;
    const yLo =
      part.flattenBaseY !== undefined ? Math.max(part.flattenBaseY - 2, py - ey) : py - ey;
    const yHi = py + ey;

    if (xLo < minX) minX = xLo;
    if (yLo < minY) minY = yLo;
    if (pz - ez < minZ) minZ = pz - ez;
    if (xHi > maxX) maxX = xHi;
    if (yHi > maxY) maxY = yHi;
    if (pz + ez > maxZ) maxZ = pz + ez;
  }

  if (!Number.isFinite(minX)) {
    return { minX: -10, minY: -2, minZ: -10, maxX: 10, maxY: 10, maxZ: 10 };
  }

  return { minX, minY, minZ, maxX, maxY, maxZ };
}
