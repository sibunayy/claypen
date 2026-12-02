// Shared scene builders for the M6A print / export / BVH test suites (test support only).

import { addPart, createEmptyDocument, documentPartFromScene } from '../document/document';
import type { ClayDocument } from '../document/types';
import type { ScenePart } from '../sdf/types';

export const CLAY: readonly [number, number, number] = [0.784, 0.404, 0.22];

/** A true sphere of radius `r` (a zero-radius circle with a full-radius bevel). */
export function ball(
  id: string,
  x: number,
  y: number,
  z: number,
  r: number,
  colour: readonly [number, number, number] = CLAY,
): ScenePart {
  return {
    id,
    shape: 'circle',
    params: { radius: 0.1, roundness: r, halfThickness: r },
    transform: { position: [x, y, z], rotation: [0, 0, 0], scale: [1, 1, 1] },
    meltRadius: 2,
    colour,
    operation: 'add',
  };
}

/** A softly bevelled box with half extents (hx, hy, hz). */
export function slab(
  id: string,
  x: number,
  y: number,
  z: number,
  hx: number,
  hy: number,
  hz: number,
  roundness: number = 0.3,
): ScenePart {
  return {
    id,
    shape: 'roundedBox',
    params: { radius: hx, height: hy, roundness, halfThickness: hz },
    transform: { position: [x, y, z], rotation: [0, 0, 0], scale: [1, 1, 1] },
    meltRadius: 1,
    colour: CLAY,
    operation: 'add',
  };
}

export function docOf(parts: readonly ScenePart[]): ClayDocument {
  let doc = createEmptyDocument('Test Toy');
  for (const p of parts) doc = addPart(doc, documentPartFromScene(p, p.id));
  return doc;
}
