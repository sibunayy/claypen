// Affine (4×4) composition / decomposition helpers for hierarchical transforms.
// Zero imports from three, react, or DOM APIs.
//
// A `PartTransform` is T·R(ZYX)·S. The product of two such transforms is a general affine map
// that is only representable as T·R·S when no shear appears (uniform parent scale, or axis-aligned
// children). `decomposeMat4` therefore keeps each column's length as the scale and re-orthonormalises
// the rotation; shear (rare, only from non-uniform scale on rotated nodes) is dropped.

import type { PartTransform } from '../sdf/types';
import {
  composeTransformMatrix,
  type Mat3,
  type Mat4,
  type Vec3,
} from './transforms';

export const MAT4_IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const MIN_SCALE = 1e-4;

export function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[r * 4 + k] ?? 0) * (b[k * 4 + c] ?? 0);
      out[r * 4 + c] = sum;
    }
  }
  return out as unknown as Mat4;
}

/** Inverse of an affine matrix (bottom row `0 0 0 1`). Returns identity for a singular matrix. */
export function mat4InvertAffine(m: Mat4): Mat4 {
  const a = m[0], b = m[1], c = m[2];
  const d = m[4], e = m[5], f = m[6];
  const g = m[8], h = m[9], i = m[10];
  const co0 = e * i - f * h;
  const co1 = f * g - d * i;
  const co2 = d * h - e * g;
  const det = a * co0 + b * co1 + c * co2;
  if (Math.abs(det) < 1e-14) return MAT4_IDENTITY;
  const inv = 1 / det;
  const r00 = co0 * inv;
  const r01 = (c * h - b * i) * inv;
  const r02 = (b * f - c * e) * inv;
  const r10 = co1 * inv;
  const r11 = (a * i - c * g) * inv;
  const r12 = (c * d - a * f) * inv;
  const r20 = co2 * inv;
  const r21 = (b * g - a * h) * inv;
  const r22 = (a * e - b * d) * inv;
  const tx = m[3], ty = m[7], tz = m[11];
  return [
    r00, r01, r02, -(r00 * tx + r01 * ty + r02 * tz),
    r10, r11, r12, -(r10 * tx + r11 * ty + r12 * tz),
    r20, r21, r22, -(r20 * tx + r21 * ty + r22 * tz),
    0, 0, 0, 1,
  ];
}

export function mat4Translation(t: Vec3): Mat4 {
  return [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2], 0, 0, 0, 1];
}

export function mat4Scaling(s: Vec3): Mat4 {
  return [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1];
}

/** Rotation by `angle` radians about the (normalised internally) world `axis` (Rodrigues). */
export function mat4RotationAxisAngle(axis: Vec3, angle: number): Mat4 {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len < 1e-12 || angle === 0) return MAT4_IDENTITY;
  const x = axis[0] / len;
  const y = axis[1] / len;
  const z = axis[2] / len;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}

export function mat4TransformPoint3(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

export function mat4IsIdentity(m: Mat4, eps: number = 1e-9): boolean {
  for (let i = 0; i < 16; i++) {
    if (Math.abs((m[i] ?? 0) - (MAT4_IDENTITY[i] ?? 0)) > eps) return false;
  }
  return true;
}

/** Euler angles (Rz·Ry·Rx convention of `rotationMatrixZYX`) from a rotation matrix. */
export function rotationMatrixToEulerZYX(r: Mat3): Vec3 {
  const sy = Math.max(-1, Math.min(1, -r[6]));
  const ry = Math.asin(sy);
  if (Math.abs(sy) < 0.999999) {
    return [Math.atan2(r[7], r[8]), ry, Math.atan2(r[3], r[0])];
  }
  // Gimbal lock (cos ry ≈ 0): fold all roll into X, Z = 0.
  const rx = sy > 0 ? Math.atan2(r[1], r[2]) : Math.atan2(-r[1], -r[2]);
  return [rx, ry, 0];
}

/** Splits an affine matrix into position / Euler rotation / positive scale (shear is dropped). */
export function decomposeMat4(m: Mat4): PartTransform {
  const c0: Vec3 = [m[0], m[4], m[8]];
  const c1: Vec3 = [m[1], m[5], m[9]];
  const c2: Vec3 = [m[2], m[6], m[10]];
  const sx = Math.max(MIN_SCALE, Math.hypot(c0[0], c0[1], c0[2]));
  const r0: Vec3 = [c0[0] / sx, c0[1] / sx, c0[2] / sx];
  const d01 = c1[0] * r0[0] + c1[1] * r0[1] + c1[2] * r0[2];
  let r1: Vec3 = [c1[0] - d01 * r0[0], c1[1] - d01 * r0[1], c1[2] - d01 * r0[2]];
  let l1 = Math.hypot(r1[0], r1[1], r1[2]);
  if (l1 < 1e-9) {
    // Degenerate: pick any axis perpendicular to r0.
    r1 = Math.abs(r0[1]) < 0.9 ? [-r0[2], 0, r0[0]] : [0, -r0[2], r0[1]];
    l1 = Math.hypot(r1[0], r1[1], r1[2]);
  }
  r1 = [r1[0] / l1, r1[1] / l1, r1[2] / l1];
  const r2: Vec3 = [
    r0[1] * r1[2] - r0[2] * r1[1],
    r0[2] * r1[0] - r0[0] * r1[2],
    r0[0] * r1[1] - r0[1] * r1[0],
  ];
  const sy = Math.max(MIN_SCALE, Math.hypot(c1[0], c1[1], c1[2]));
  const sz = Math.max(MIN_SCALE, Math.hypot(c2[0], c2[1], c2[2]));
  const rot: Mat3 = [r0[0], r1[0], r2[0], r0[1], r1[1], r2[1], r0[2], r1[2], r2[2]];
  return {
    position: [m[3], m[7], m[11]],
    rotation: rotationMatrixToEulerZYX(rot),
    scale: [sx, sy, sz],
  };
}

/** `parent · child` as a part transform (child expressed in the parent's local space). */
export function composeTransforms(parent: PartTransform, child: PartTransform): PartTransform {
  return decomposeMat4(mat4Mul(composeTransformMatrix(parent), composeTransformMatrix(child)));
}

/** `parent⁻¹ · world`: the local transform that places a node at `world` under `parent`. */
export function relativeTransform(parentWorld: PartTransform, world: PartTransform): PartTransform {
  return decomposeMat4(
    mat4Mul(mat4InvertAffine(composeTransformMatrix(parentWorld)), composeTransformMatrix(world)),
  );
}

export function isIdentityTransform(t: PartTransform, eps: number = 1e-9): boolean {
  return (
    Math.abs(t.position[0]) <= eps && Math.abs(t.position[1]) <= eps && Math.abs(t.position[2]) <= eps &&
    Math.abs(t.rotation[0]) <= eps && Math.abs(t.rotation[1]) <= eps && Math.abs(t.rotation[2]) <= eps &&
    Math.abs(t.scale[0] - 1) <= eps && Math.abs(t.scale[1] - 1) <= eps && Math.abs(t.scale[2] - 1) <= eps
  );
}

export function transformsClose(a: PartTransform, b: PartTransform, eps: number = 1e-6): boolean {
  for (let i = 0; i < 3; i++) {
    if (Math.abs((a.position[i] ?? 0) - (b.position[i] ?? 0)) > eps) return false;
    if (Math.abs((a.rotation[i] ?? 0) - (b.rotation[i] ?? 0)) > eps) return false;
    if (Math.abs((a.scale[i] ?? 1) - (b.scale[i] ?? 1)) > eps) return false;
  }
  return true;
}
