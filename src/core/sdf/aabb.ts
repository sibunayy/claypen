// Tiny axis-aligned bounding box helpers shared by the sculpt / paint fields and the dirty-chunk
// mesher. Zero imports from three, react, or DOM APIs.

import type { Vec3 } from '../geometry/transforms';

export interface AABB {
  readonly min: Vec3;
  readonly max: Vec3;
}

export function aabbOfPoints(points: readonly Vec3[], pad: number = 0): AABB {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  }
  if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [minX - pad, minY - pad, minZ - pad], max: [maxX + pad, maxY + pad, maxZ + pad] };
}

export function aabbFromCentre(centre: Vec3, halfExtent: number): AABB {
  return {
    min: [centre[0] - halfExtent, centre[1] - halfExtent, centre[2] - halfExtent],
    max: [centre[0] + halfExtent, centre[1] + halfExtent, centre[2] + halfExtent],
  };
}

export function unionAABB(a: AABB, b: AABB): AABB {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

export function expandAABB(box: AABB, pad: number): AABB {
  return {
    min: [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad],
    max: [box.max[0] + pad, box.max[1] + pad, box.max[2] + pad],
  };
}

/** Union of `box` and its reflection across the X = 0 plane. */
export function mirrorUnionAABB(box: AABB): AABB {
  return {
    min: [Math.min(box.min[0], -box.max[0]), box.min[1], box.min[2]],
    max: [Math.max(box.max[0], -box.min[0]), box.max[1], box.max[2]],
  };
}

export function aabbContains(box: AABB, x: number, y: number, z: number): boolean {
  return (
    x >= box.min[0] && x <= box.max[0] &&
    y >= box.min[1] && y <= box.max[1] &&
    z >= box.min[2] && z <= box.max[2]
  );
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return (
    a.min[0] <= b.max[0] && a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] && a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] && a.max[2] >= b.min[2]
  );
}

/**
 * Squared distance from (x, y, z) to the segment a→b. Pure arithmetic, zero allocations.
 */
export function distSqPointSegment(
  x: number, y: number, z: number,
  a: Vec3, b: Vec3,
): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const apx = x - a[0];
  const apy = y - a[1];
  const apz = z - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = lenSq > 1e-12 ? (apx * abx + apy * aby + apz * abz) / lenSq : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/** Minimum distance from (x, y, z) to a 3D polyline (a single point is a degenerate polyline). */
export function distanceToPolyline(x: number, y: number, z: number, points: readonly Vec3[]): number {
  const n = points.length;
  if (n === 0) return Infinity;
  const first = points[0];
  if (!first) return Infinity;
  if (n === 1) {
    return Math.hypot(x - first[0], y - first[1], z - first[2]);
  }
  let best = Infinity;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const d2 = distSqPointSegment(x, y, z, a, b);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}
