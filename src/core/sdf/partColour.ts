// Per-part surface colour at a local point (pupil/iris regions on eyes).
// Zero imports from three, react, or DOM APIs.

import { pupilWeight } from './eyes';
import type { ScenePart } from './types';

/**
 * Writes the part's colour at local point (lx, ly, lz) into `out`. Plain parts return their
 * flat colour untouched (bit-identical to M2); eyes with a `pupilColour` blend it in on the
 * front surface.
 */
export function resolvePartColour(
  part: ScenePart,
  lx: number,
  ly: number,
  lz: number,
  out: [number, number, number],
): void {
  const c = part.colour;
  // Painted sculpted / imported meshes: the colour is the vertex paint of the closest surface point.
  const bvh = part.bvh;
  if (bvh !== undefined && bvh.hasColours && bvh.queryColour(lx, ly, lz, out)) return;
  const pupil = part.params.pupilColour;
  if (part.shape === 'eyes' && pupil) {
    const w = pupilWeight(part.params, lx, ly, lz);
    out[0] = c[0] + (pupil[0] - c[0]) * w;
    out[1] = c[1] + (pupil[1] - c[1]) * w;
    out[2] = c[2] + (pupil[2] - c[2]) * w;
    return;
  }
  out[0] = c[0];
  out[1] = c[1];
  out[2] = c[2];
}
