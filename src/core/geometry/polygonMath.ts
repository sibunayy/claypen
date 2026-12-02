// Low-level 2D polygon / segment math. Zero DOM / three / react imports.

import type { Vec2 } from './transforms';

export interface Rect2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Shoelace signed area; positive for counter-clockwise (Y-up) winding. */
export function signedArea(pts: readonly Vec2[]): number {
  const n = pts.length;
  let a = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    if (!p || !q) continue;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

export function perimeter(pts: readonly Vec2[]): number {
  const n = pts.length;
  let l = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    if (!p || !q) continue;
    l += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return l;
}

export function polylineLength(pts: readonly Vec2[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    if (!p || !q) continue;
    l += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return l;
}

export function boundsOfPoints(pts: readonly Vec2[]): Rect2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return { minX, minY, maxX, maxY };
}

/** Unsigned distance from point to the finite segment AB. */
export function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 1e-18 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
}

/** Unsigned distance from point to an open polyline. */
export function distanceToPolyline(px: number, py: number, pts: readonly Vec2[]): number {
  if (pts.length === 0) return Infinity;
  const first = pts[0];
  if (pts.length === 1 && first) return Math.hypot(px - first[0], py - first[1]);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    const d = pointSegmentDistance(px, py, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

/** Even-odd point-in-polygon test (valid for simple or convex polygons). */
export function pointInPolygon(px: number, py: number, pts: readonly Vec2[]): boolean {
  const n = pts.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (!a || !b) continue;
    if (a[1] > py !== b[1] > py) {
      const x = ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0];
      if (px < x) inside = !inside;
    }
  }
  return inside;
}

/** Andrew monotone-chain convex hull, CCW, collinear points dropped. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const pts = points
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice()
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  if (pts.length < 3) return pts.slice();

  const cross = (o: Vec2, a: Vec2, b: Vec2): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (a && b && cross(a, b, p) <= 1e-12) lower.pop();
      else break;
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (!p) continue;
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (a && b && cross(a, b, p) <= 1e-12) upper.pop();
      else break;
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export interface SegmentHit {
  /** Parameter along AB in [0, 1]. */
  t: number;
  /** Parameter along CD in [0, 1]. */
  u: number;
  x: number;
  y: number;
}

/**
 * Segment AB × CD intersection with a small closed-interval tolerance `eps` on the
 * parameters. Returns `null` for parallel / collinear segments.
 */
export function segmentIntersection(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
  eps: number = 1e-9,
): SegmentHit | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const denom = rx * sy - ry * sx;
  const scale = Math.hypot(rx, ry) * Math.hypot(sx, sy);
  if (Math.abs(denom) <= 1e-12 * Math.max(scale, 1e-12)) return null;
  const qpx = c[0] - a[0];
  const qpy = c[1] - a[1];
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  const tc = t < 0 ? 0 : t > 1 ? 1 : t;
  const uc = u < 0 ? 0 : u > 1 ? 1 : u;
  return { t: tc, u: uc, x: a[0] + rx * tc, y: a[1] + ry * tc };
}
