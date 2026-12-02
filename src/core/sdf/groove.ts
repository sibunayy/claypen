// Analytical groove / crease carves: compact polyline records evaluated per-sample, never baked.
// Zero imports from three, react, or DOM APIs.
//
// Grooves ADD a positive delta to the SDF (carve inward). See the sign convention in sculptTypes.

import type { Vec3 } from '../geometry/transforms';
import {
  aabbContains,
  aabbOfPoints,
  distanceToPolyline,
  mirrorUnionAABB,
  unionAABB,
  type AABB,
} from './aabb';
import type { GrooveStroke, SculptEditResult, SculptFieldData } from './sculptTypes';

/** Tight AABB of a groove polyline: points padded by the half-width, plus the X mirror. */
export function computeGrooveBounds(points: readonly Vec3[], width: number, mirrorX: boolean): AABB {
  const box = aabbOfPoints(points, width * 0.5);
  return mirrorX ? mirrorUnionAABB(box) : box;
}

function profileDelta(stroke: GrooveStroke, distance: number): number {
  const halfWidth = stroke.width * 0.5;
  if (halfWidth <= 0 || distance >= halfWidth) return 0;
  const t = distance / halfWidth;
  if (stroke.profile === 'v') {
    return stroke.depth * Math.max(0, 1 - t);
  }
  return stroke.depth * Math.max(0, 0.5 * (1 + Math.cos(Math.PI * t)));
}

/** Carve depth contributed by one groove at (x, y, z), honouring `mirrorX`. */
export function grooveDelta(stroke: GrooveStroke, x: number, y: number, z: number): number {
  let d = distanceToPolyline(x, y, z, stroke.points);
  if (stroke.mirrorX) {
    const dm = distanceToPolyline(-x, y, z, stroke.points);
    if (dm < d) d = dm;
  }
  return profileDelta(stroke, d);
}

/**
 * Combined carve of every groove at the point. Overlaps combine with `max` so a self-overlapping
 * stroke or two crossing grooves never double-carve.
 */
export function sampleGrooves(grooves: readonly GrooveStroke[], x: number, y: number, z: number): number {
  let best = 0;
  for (let i = 0; i < grooves.length; i++) {
    const g = grooves[i];
    if (!g || !aabbContains(g.bounds, x, y, z)) continue;
    const delta = grooveDelta(g, x, y, z);
    if (delta > best) best = delta;
  }
  return best;
}

/**
 * Inserts a groove or replaces the one with the same `id` (live stroke preview updates the same
 * record on every move). The brick map is shared by reference; only the small groove array is new.
 * `dirtyBounds` covers both the previous and new footprint so a shrinking stroke re-meshes cleanly.
 */
export function addOrUpdateGroove(field: SculptFieldData, stroke: GrooveStroke): SculptEditResult {
  const bounds = computeGrooveBounds(stroke.points, stroke.width, stroke.mirrorX);
  const next: GrooveStroke = { ...stroke, bounds };
  const index = field.grooves.findIndex((g) => g.id === stroke.id);
  const previous = index >= 0 ? field.grooves[index] : undefined;
  const grooves = field.grooves.slice();
  if (index >= 0) grooves[index] = next;
  else grooves.push(next);
  return {
    field: { voxelSize: field.voxelSize, bricks: field.bricks, grooves },
    dirtyBounds: previous ? unionAABB(previous.bounds, bounds) : bounds,
  };
}
