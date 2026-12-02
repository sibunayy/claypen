import { computeGradient } from '../sdf/evaluate';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { ScenePart } from '../sdf/types';

const _grad: [number, number, number] = [0, 0, 0];

/**
 * Computes unit surface normal from the normalized SDF gradient at (wx, wy, wz).
 * Falls back to [0, 1, 0] if gradient magnitude is near zero.
 */
export function writeNormalAt(
  parts: readonly ScenePart[],
  wx: number,
  wy: number,
  wz: number,
  outNormals: Float32Array,
  offset: number,
  sculptField?: SculptFieldData,
): void {
  computeGradient(parts, wx, wy, wz, _grad, undefined, sculptField);
  const gx = _grad[0];
  const gy = _grad[1];
  const gz = _grad[2];
  const len = Math.hypot(gx, gy, gz);
  if (len > 1e-6) {
    const inv = 1 / len;
    outNormals[offset] = gx * inv;
    outNormals[offset + 1] = gy * inv;
    outNormals[offset + 2] = gz * inv;
  } else {
    outNormals[offset] = 0;
    outNormals[offset + 1] = 1;
    outNormals[offset + 2] = 0;
  }
}
