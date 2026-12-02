// Pure vector / matrix helpers shared by the SDF, projection and document layers.
// Zero imports from three, react, or DOM APIs.

import type { PartTransform } from '../sdf/types';

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
/** Row-major 3×3 matrix. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];
/** Row-major 4×4 affine matrix. */
export type Mat4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

// ---------------------------------------------------------------------------
// 2D vectors
// ---------------------------------------------------------------------------

export function add2(a: Vec2, b: Vec2): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}
export function sub2(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}
export function scale2(a: Vec2, s: number): Vec2 {
  return [a[0] * s, a[1] * s];
}
export function dot2(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}
/** Z component of the 3D cross product (positive when `b` is CCW from `a`). */
export function cross2(a: Vec2, b: Vec2): number {
  return a[0] * b[1] - a[1] * b[0];
}
export function length2(a: Vec2): number {
  return Math.hypot(a[0], a[1]);
}
export function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
export function normalize2(a: Vec2, fallback: Vec2 = [1, 0]): Vec2 {
  const l = Math.hypot(a[0], a[1]);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : fallback;
}
export function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
/** Rotates `a` 90° CCW. */
export function perp2(a: Vec2): Vec2 {
  return [-a[1], a[0]];
}

// ---------------------------------------------------------------------------
// 3D vectors
// ---------------------------------------------------------------------------

export function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function length3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
export function normalize3(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
}
export function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// ---------------------------------------------------------------------------
// 3×3 matrices
// ---------------------------------------------------------------------------

export const MAT3_IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function mat3Transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function mat3MulVec3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/**
 * Rotation matrix for Euler angles composed as `R = Rz · Ry · Rx` (X applied first).
 * This is the exact inverse of the Rz→Ry→Rx un-rotation in `ops.ts:toLocalPoint`.
 */
export function rotationMatrixZYX(rx: number, ry: number, rz: number): Mat3 {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  return [
    cy * cz,
    sx * sy * cz - cx * sz,
    cx * sy * cz + sx * sz,
    cy * sz,
    sx * sy * sz + cx * cz,
    cx * sy * sz - sx * cz,
    -sy,
    sx * cy,
    cx * cy,
  ];
}

export function rotationMatrixOf(t: PartTransform): Mat3 {
  return rotationMatrixZYX(t.rotation[0], t.rotation[1], t.rotation[2]);
}

// ---------------------------------------------------------------------------
// Part transforms (T · R · S, matching ops.ts:toLocalPoint)
// ---------------------------------------------------------------------------

const MIN_SCALE = 1e-4;

function safeScale(s: number): number {
  return s > MIN_SCALE ? s : MIN_SCALE;
}

/** Local → world: scale, rotate (ZYX), translate. */
export function transformPoint(t: PartTransform, p: Vec3, rot: Mat3 = rotationMatrixOf(t)): Vec3 {
  const s: Vec3 = [
    p[0] * safeScale(t.scale[0]),
    p[1] * safeScale(t.scale[1]),
    p[2] * safeScale(t.scale[2]),
  ];
  const r = mat3MulVec3(rot, s);
  return [r[0] + t.position[0], r[1] + t.position[1], r[2] + t.position[2]];
}

/** World → local: exact inverse of `transformPoint`. */
export function inverseTransformPoint(
  t: PartTransform,
  p: Vec3,
  rot: Mat3 = rotationMatrixOf(t),
): Vec3 {
  const d: Vec3 = [p[0] - t.position[0], p[1] - t.position[1], p[2] - t.position[2]];
  const r = mat3MulVec3(mat3Transpose(rot), d);
  return [r[0] / safeScale(t.scale[0]), r[1] / safeScale(t.scale[1]), r[2] / safeScale(t.scale[2])];
}

/** Local direction → world direction (scale + rotate, no translation). */
export function transformDirection(
  t: PartTransform,
  d: Vec3,
  rot: Mat3 = rotationMatrixOf(t),
): Vec3 {
  return mat3MulVec3(rot, [
    d[0] * safeScale(t.scale[0]),
    d[1] * safeScale(t.scale[1]),
    d[2] * safeScale(t.scale[2]),
  ]);
}

/** Composes the full local→world affine matrix `T · R · S`. */
export function composeTransformMatrix(t: PartTransform): Mat4 {
  const r = rotationMatrixOf(t);
  const sx = safeScale(t.scale[0]);
  const sy = safeScale(t.scale[1]);
  const sz = safeScale(t.scale[2]);
  return [
    r[0] * sx, r[1] * sy, r[2] * sz, t.position[0],
    r[3] * sx, r[4] * sy, r[5] * sz, t.position[1],
    r[6] * sx, r[7] * sy, r[8] * sz, t.position[2],
    0, 0, 0, 1,
  ];
}

/** Composes the world→local affine matrix `S⁻¹ · Rᵀ · T⁻¹`. */
export function composeInverseTransformMatrix(t: PartTransform): Mat4 {
  const r = rotationMatrixOf(t);
  const isx = 1 / safeScale(t.scale[0]);
  const isy = 1 / safeScale(t.scale[1]);
  const isz = 1 / safeScale(t.scale[2]);
  // rows of S⁻¹ · Rᵀ
  const a00 = r[0] * isx; const a01 = r[3] * isx; const a02 = r[6] * isx;
  const a10 = r[1] * isy; const a11 = r[4] * isy; const a12 = r[7] * isy;
  const a20 = r[2] * isz; const a21 = r[5] * isz; const a22 = r[8] * isz;
  const px = t.position[0];
  const py = t.position[1];
  const pz = t.position[2];
  return [
    a00, a01, a02, -(a00 * px + a01 * py + a02 * pz),
    a10, a11, a12, -(a10 * px + a11 * py + a12 * pz),
    a20, a21, a22, -(a20 * px + a21 * py + a22 * pz),
    0, 0, 0, 1,
  ];
}

export function mat4TransformPoint(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}
