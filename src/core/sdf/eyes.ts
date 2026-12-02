// Paired mirrored eyes: two slightly flattened ellipsoids at x = ±spacing/2.
// Zero imports from three, react, or DOM APIs.

import type { ShapeParams } from './types';

/** Z semi-axis relative to the eye radius (slightly flattened so eyes sit snug on the face). */
export const EYE_DEPTH_RATIO = 0.85;
export const DEFAULT_EYE_SPACING = 18;
export const DEFAULT_EYE_RADIUS = 4.5;
const PUPIL_RATIO = 0.52;

export interface EyeGeometry {
  spacing: number;
  radius: number;
  inset: number;
  /** Local Z of the eye centre (negative = sunk behind the Z = 0 surface plane). */
  centreZ: number;
  /** Local Z semi-axis. */
  depth: number;
}

export function resolveEyeGeometry(params: ShapeParams): EyeGeometry {
  const radius = Math.max(0.2, params.eyeRadius ?? DEFAULT_EYE_RADIUS);
  const spacing = Math.max(0, params.eyeSpacing ?? DEFAULT_EYE_SPACING);
  const inset = params.eyeInset ?? radius * 0.35;
  return { spacing, radius, inset, centreZ: -inset, depth: radius * EYE_DEPTH_RATIO };
}

/** IQ ellipsoid distance approximation (exact for spheres). */
function sdEllipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  if (k1 < 1e-9) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}

/** Distance to the nearest of the two eyes (mirrored on X by folding). */
export function sdEyes3D(px: number, py: number, pz: number, params: ShapeParams): number {
  const g = resolveEyeGeometry(params);
  const x = Math.abs(px) - g.spacing * 0.5;
  return sdEllipsoid(x, py, pz - g.centreZ, g.radius, g.radius, g.depth);
}

/**
 * Pupil/iris blend weight (0..1) at a local point on an eye: a soft disc on the front (+Z)
 * face of each eye. Zero when the part has no `pupilColour`.
 */
export function pupilWeight(params: ShapeParams, lx: number, ly: number, lz: number): number {
  if (!params.pupilColour) return 0;
  const g = resolveEyeGeometry(params);
  const x = Math.abs(lx) - g.spacing * 0.5;
  const rPupil = g.radius * PUPIL_RATIO;
  const radial = Math.hypot(x, ly);
  const t = (rPupil * 1.08 - radial) / (rPupil * 0.3);
  const disc = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  // Front hemisphere only (surface normal facing +Z).
  const f = (lz - g.centreZ) / g.depth;
  const ft = (f - 0.25) / 0.35;
  const front = ft <= 0 ? 0 : ft >= 1 ? 1 : ft * ft * (3 - 2 * ft);
  return disc * front;
}
