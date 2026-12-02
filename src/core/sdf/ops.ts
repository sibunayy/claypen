import type { PartTransform } from './types';

export interface SmoothBlendResult {
  distance: number;
  /** Blend weight in [0, 1]: 1 means `a` dominates, 0 means `b` dominates. */
  weightA: number;
}

/**
 * Polynomial smooth minimum (Inigo Quilez) with blend radius `k` in mm.
 * Continuous C1-smooth join for meltable clay.
 */
export function sminPoly(a: number, b: number, k: number): SmoothBlendResult {
  if (k <= 1e-6) {
    return a <= b ? { distance: a, weightA: 1 } : { distance: b, weightA: 0 };
  }
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  const distance = b + (a - b) * h - k * h * (1 - h);
  return { distance, weightA: h };
}

/**
 * Polynomial smooth maximum with blend radius `k` in mm.
 */
export function smaxPoly(a: number, b: number, k: number): number {
  if (k <= 1e-6) {
    return a >= b ? a : b;
  }
  const h = Math.max(0, Math.min(1, 0.5 - (0.5 * (b - a)) / k));
  return b + (a - b) * h + k * h * (1 - h);
}

/**
 * Smooth subtraction: removes `b` from `a` with melt radius `k` in mm.
 */
export function ssubPoly(a: number, b: number, k: number): number {
  return smaxPoly(a, -b, k);
}

/**
 * Symmetry fold across X = 0.
 */
export function foldSymmetryX(px: number): number {
  return px < 0 ? -px : px;
}

/**
 * Smoothly flattens the bottom of a distance field at `floorY` (e.g. Y = 0)
 * using a generous 3.5 mm melt so the contact reads as a pressed foot rather than a cut.
 */
export function flattenBase(distance: number, py: number, floorY: number, blend: number = 3.5): number {
  return smaxPoly(distance, floorY - py, blend);
}

export interface LocalPoint {
  x: number;
  y: number;
  z: number;
  minScale: number;
}

/**
 * Transforms a world point into a part's local space (inverse translate, inverse XYZ rotation,
 * inverse non-uniform scale). Writes into `out` to avoid allocations in hot loops.
 */
export function toLocalPoint(
  wx: number,
  wy: number,
  wz: number,
  transform: PartTransform,
  out: LocalPoint,
): void {
  const tx = wx - transform.position[0];
  const ty = wy - transform.position[1];
  const tz = wz - transform.position[2];

  const rx = transform.rotation[0];
  const ry = transform.rotation[1];
  const rz = transform.rotation[2];

  // Inverse ZYX Euler: apply Rz(-rz), then Ry(-ry), then Rx(-rx)
  let x = tx;
  let y = ty;
  let z = tz;

  if (rz !== 0) {
    const cz = Math.cos(-rz);
    const sz = Math.sin(-rz);
    const nx = x * cz - y * sz;
    const ny = x * sz + y * cz;
    x = nx;
    y = ny;
  }

  if (ry !== 0) {
    const cy = Math.cos(-ry);
    const sy = Math.sin(-ry);
    const nx = x * cy + z * sy;
    const nz = -x * sy + z * cy;
    x = nx;
    z = nz;
  }

  if (rx !== 0) {
    const cx = Math.cos(-rx);
    const sx = Math.sin(-rx);
    const ny = y * cx - z * sx;
    const nz = y * sx + z * cx;
    y = ny;
    z = nz;
  }

  const sx = transform.scale[0] > 1e-4 ? transform.scale[0] : 1e-4;
  const sy = transform.scale[1] > 1e-4 ? transform.scale[1] : 1e-4;
  const sz = transform.scale[2] > 1e-4 ? transform.scale[2] : 1e-4;

  out.x = x / sx;
  out.y = y / sy;
  out.z = z / sz;
  out.minScale = Math.min(sx, sy, sz);
}
