// Pure camera maths for the 3D studio: orientation presets, spherical easing and the exact
// perspective ⇄ orthographic framing parity used by `StudioController`.
//
// `halfHeight = distance * tan(fov / 2)` is the world half-height visible at the orbit target in
// perspective. Giving the orthographic camera the SAME half-height therefore preserves apparent
// size when the projection mode changes.

import * as THREE from 'three';

export type CameraProjection = 'perspective' | 'orthographic';
export type ViewPreset = 'front' | 'back' | 'left' | 'right' | 'top' | 'threeQuarter';

export interface OrbitPose {
  readonly theta: number;
  readonly phi: number;
}

/** Vertical field of view, in degrees (matches the M2 studio camera). */
export const CAMERA_FOV_DEG = 36;
/** Camera preset / framing ease duration. */
export const CAMERA_EASE_MS = 240;
/** Narrowest pole angle so `top` never hits the look-at singularity. */
export const MIN_PHI = 0.18;
export const MAX_PHI = Math.PI * 0.48;

/**
 * Orbit angles for each orientation pill. `theta` rotates around +Y (0 = camera on +Z), `phi`
 * is the polar angle from +Y (π/2 = horizon).
 */
export const VIEW_PRESET_POSES: Record<ViewPreset, OrbitPose> = {
  front: { theta: 0, phi: Math.PI * 0.5 },
  back: { theta: Math.PI, phi: Math.PI * 0.5 },
  left: { theta: -Math.PI * 0.5, phi: Math.PI * 0.5 },
  right: { theta: Math.PI * 0.5, phi: Math.PI * 0.5 },
  top: { theta: 0, phi: MIN_PHI },
  threeQuarter: { theta: 0.42, phi: 1.08 },
};

export function fovRadians(fovDeg: number = CAMERA_FOV_DEG): number {
  return THREE.MathUtils.degToRad(fovDeg);
}

/** World half-height visible at the orbit target for a perspective camera. */
export function halfHeightForDistance(distanceMm: number, fovDeg: number = CAMERA_FOV_DEG): number {
  return Math.max(0.001, distanceMm) * Math.tan(fovRadians(fovDeg) * 0.5);
}

/** Distance that produces `halfHeightMm` at the target for a perspective camera. */
export function distanceForHalfHeight(
  halfHeightMm: number,
  fovDeg: number = CAMERA_FOV_DEG,
): number {
  return Math.max(0.001, halfHeightMm) / Math.max(1e-6, Math.tan(fovRadians(fovDeg) * 0.5));
}

/** Spherical orbit position around `target` (matches StudioController's convention). */
export function sphericalToPosition(
  target: readonly [number, number, number],
  theta: number,
  phi: number,
  radius: number,
): [number, number, number] {
  const sinPhi = Math.sin(phi);
  return [
    target[0] + radius * sinPhi * Math.sin(theta),
    target[1] + radius * Math.cos(phi),
    target[2] + radius * sinPhi * Math.cos(theta),
  ];
}

/** Signed shortest angular distance from `from` to `to` (radians), in (-π, π]. */
export function shortestAngleDelta(from: number, to: number): number {
  const twoPi = Math.PI * 2;
  let delta = (to - from) % twoPi;
  if (delta > Math.PI) delta -= twoPi;
  if (delta <= -Math.PI) delta += twoPi;
  return delta;
}

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

export function clampPhi(phi: number): number {
  return Math.max(MIN_PHI, Math.min(MAX_PHI, phi));
}

/** Orthographic camera sized to the same apparent framing as the perspective orbit. */
export function createOrthographicCamera(
  width: number,
  height: number,
  halfHeightMm: number,
): THREE.OrthographicCamera {
  const aspect = height > 0 ? Math.max(0.001, width / height) : 1;
  const h = Math.max(0.001, halfHeightMm);
  const camera = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, -4000, 4000);
  camera.updateProjectionMatrix();
  return camera;
}

export function createPerspectiveCamera(
  width: number,
  height: number,
  fovDeg: number = CAMERA_FOV_DEG,
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(
    fovDeg,
    height > 0 ? Math.max(0.001, width / height) : 1,
    1,
    4000,
  );
  camera.updateProjectionMatrix();
  return camera;
}

/** Applies width / height / half-height to an orthographic frustum. */
export function setOrthographicFrustum(
  camera: THREE.OrthographicCamera,
  width: number,
  height: number,
  halfHeightMm: number,
): void {
  const aspect = height > 0 ? Math.max(0.001, width / height) : 1;
  const h = Math.max(0.001, halfHeightMm);
  camera.left = -h * aspect;
  camera.right = h * aspect;
  camera.top = h;
  camera.bottom = -h;
  camera.updateProjectionMatrix();
}

/**
 * The clear-area framing distance for a bounding sphere. `fill` is the fraction of the clear
 * area the sphere should occupy; the sine of the half-angle accounts for sphere curvature.
 */
export function fitDistance(
  radiusMm: number,
  halfAngleSin: number,
  fill: number,
): number {
  return radiusMm / Math.max(0.02, fill * Math.max(0.02, halfAngleSin));
}
