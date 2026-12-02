// Freehand stroke smoothing: Douglas-Peucker, centripetal Catmull-Rom, uniform arc-length
// resampling, quadratic Bezier sampling and friendly auto-close checks.
// Zero imports from three, react, or DOM APIs.

import type { Vec2, Vec3 } from './transforms';

type PointND = readonly number[];

function coord(p: PointND, i: number): number {
  return p[i] ?? 0;
}

function distND(a: PointND, b: PointND): number {
  let s = 0;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = coord(a, i) - coord(b, i);
    s += d * d;
  }
  return Math.sqrt(s);
}

/** Distance from `p` to the infinite line through `a`–`b` (or to `a` if they coincide). */
function pointLineDistND(p: PointND, a: PointND, b: PointND): number {
  const n = Math.max(p.length, a.length, b.length);
  let ab2 = 0;
  let apab = 0;
  for (let i = 0; i < n; i++) {
    const ab = coord(b, i) - coord(a, i);
    ab2 += ab * ab;
    apab += (coord(p, i) - coord(a, i)) * ab;
  }
  if (ab2 < 1e-18) return distND(p, a);
  const t = apab / ab2;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = coord(a, i) + (coord(b, i) - coord(a, i)) * t;
    const d = coord(p, i) - q;
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Douglas-Peucker simplification of an OPEN polyline (endpoints are always kept).
 * Iterative (no recursion) so multi-thousand-point raw strokes are safe.
 */
export function simplifyDouglasPeucker<T extends PointND>(
  points: readonly T[],
  tolerance: number,
): T[] {
  const n = points.length;
  if (n <= 2 || tolerance <= 0) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const range = stack.pop();
    if (!range) break;
    const [lo, hi] = range;
    const a = points[lo];
    const b = points[hi];
    if (!a || !b) continue;
    let maxD = -1;
    let idx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i];
      if (!p) continue;
      const d = pointLineDistND(p, a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([lo, idx], [idx, hi]);
    }
  }
  const out: T[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (keep[i] === 1 && p) out.push(p);
  }
  return out;
}

/** Douglas-Peucker for a CLOSED ring (anchors the split at the vertex farthest from vertex 0). */
export function simplifyClosedRing<T extends PointND>(points: readonly T[], tolerance: number): T[] {
  const n = points.length;
  if (n <= 3 || tolerance <= 0) return points.slice();
  const first = points[0];
  if (!first) return points.slice();
  let far = 0;
  let farD = -1;
  for (let i = 1; i < n; i++) {
    const p = points[i];
    if (!p) continue;
    const d = distND(p, first);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const half1 = simplifyDouglasPeucker(points.slice(0, far + 1), tolerance);
  const tail = points.slice(far);
  tail.push(first);
  const half2 = simplifyDouglasPeucker(tail, tolerance);
  // half1 ends with points[far]; half2 starts with points[far] and ends with points[0].
  return half1.concat(half2.slice(1, -1));
}

function lerpND(a: PointND, b: PointND, t: number, dim: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < dim; i++) out.push(coord(a, i) + (coord(b, i) - coord(a, i)) * t);
  return out;
}

function catmullSegment(
  p0: PointND,
  p1: PointND,
  p2: PointND,
  p3: PointND,
  t: number,
  dim: number,
  alpha: number,
): number[] {
  const knot = (a: PointND, b: PointND): number => Math.max(Math.pow(distND(a, b), alpha), 1e-6);
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const a1 = lerpND(p0, p1, (tt - t0) / (t1 - t0), dim);
  const a2 = lerpND(p1, p2, (tt - t1) / (t2 - t1), dim);
  const a3 = lerpND(p2, p3, (tt - t2) / (t3 - t2), dim);
  const b1 = lerpND(a1, a2, (tt - t0) / (t2 - t0), dim);
  const b2 = lerpND(a2, a3, (tt - t1) / (t3 - t1), dim);
  return lerpND(b1, b2, (tt - t1) / (t2 - t1), dim);
}

function reflect(a: PointND, b: PointND, dim: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < dim; i++) out.push(2 * coord(a, i) - coord(b, i));
  return out;
}

/**
 * Centripetal (alpha = 0.5) Catmull-Rom spline through `points`. Passes through every input
 * point and never cusps / overshoots on unevenly spaced samples. `closed` wraps the ring
 * (the output then does NOT repeat the first point).
 */
function catmullRomND(
  points: readonly PointND[],
  dim: number,
  samplesPerSegment: number,
  closed: boolean,
): number[][] {
  const n = points.length;
  if (n < 2) return points.map((p) => lerpND(p, p, 0, dim));
  const samples = Math.max(1, Math.floor(samplesPerSegment));
  const segCount = closed ? n : n - 1;
  const out: number[][] = [];
  const at = (i: number): PointND => {
    const p = points[((i % n) + n) % n];
    return p ?? [];
  };
  for (let s = 0; s < segCount; s++) {
    const p1 = at(s);
    const p2 = at(s + 1);
    const p0 = closed || s > 0 ? at(s - 1) : reflect(p1, p2, dim);
    const p3 = closed || s + 2 < n ? at(s + 2) : reflect(p2, p1, dim);
    for (let k = 0; k < samples; k++) {
      out.push(catmullSegment(p0, p1, p2, p3, k / samples, dim, 0.5));
    }
  }
  if (!closed) out.push(lerpND(at(n - 1), at(n - 1), 0, dim));
  return out;
}

function resampleND(
  points: readonly PointND[],
  dim: number,
  count: number,
  closed: boolean,
): number[][] {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [lerpND(points[0] ?? [], points[0] ?? [], 0, dim)];
  const total = closed ? n : n - 1;
  const cum: number[] = [0];
  for (let i = 0; i < total; i++) {
    const a = points[i] ?? [];
    const b = points[(i + 1) % n] ?? [];
    cum.push((cum[i] ?? 0) + distND(a, b));
  }
  const length = cum[total] ?? 0;
  if (length < 1e-12) return [lerpND(points[0] ?? [], points[0] ?? [], 0, dim)];
  const outCount = Math.max(closed ? 3 : 2, Math.floor(count));
  const steps = closed ? outCount : outCount - 1;
  const out: number[][] = [];
  let seg = 0;
  for (let k = 0; k < outCount; k++) {
    const target = (length * k) / steps;
    while (seg < total - 1 && (cum[seg + 1] ?? 0) < target) seg++;
    const c0 = cum[seg] ?? 0;
    const c1 = cum[seg + 1] ?? c0;
    const span = c1 - c0;
    const u = span > 1e-12 ? Math.min(1, Math.max(0, (target - c0) / span)) : 0;
    out.push(lerpND(points[seg] ?? [], points[(seg + 1) % n] ?? [], u, dim));
  }
  return out;
}

function to2(p: readonly number[]): Vec2 {
  return [p[0] ?? 0, p[1] ?? 0];
}
function to3(p: readonly number[]): Vec3 {
  return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
}

export function catmullRom2D(
  points: readonly Vec2[],
  samplesPerSegment: number = 8,
  closed: boolean = false,
): Vec2[] {
  return catmullRomND(points, 2, samplesPerSegment, closed).map(to2);
}

export function catmullRom3D(
  points: readonly Vec3[],
  samplesPerSegment: number = 8,
  closed: boolean = false,
): Vec3[] {
  return catmullRomND(points, 3, samplesPerSegment, closed).map(to3);
}

/** Uniform arc-length resampling to exactly `count` points (closed rings do not repeat the start). */
export function resampleUniform2D(points: readonly Vec2[], count: number, closed: boolean = false): Vec2[] {
  return resampleND(points, 2, count, closed).map(to2);
}

export function resampleUniform3D(points: readonly Vec3[], count: number, closed: boolean = false): Vec3[] {
  return resampleND(points, 3, count, closed).map(to3);
}

/** Uniform arc-length resampling to a target point `spacing` in mm. */
export function resampleBySpacing2D(
  points: readonly Vec2[],
  spacing: number,
  closed: boolean = false,
): Vec2[] {
  const len = pathLength(points, closed);
  const count = Math.max(closed ? 3 : 2, Math.round(len / Math.max(spacing, 1e-3)) + (closed ? 0 : 1));
  return resampleUniform2D(points, count, closed);
}

export function resampleBySpacing3D(
  points: readonly Vec3[],
  spacing: number,
  closed: boolean = false,
): Vec3[] {
  const len = pathLength(points, closed);
  const count = Math.max(closed ? 3 : 2, Math.round(len / Math.max(spacing, 1e-3)) + (closed ? 0 : 1));
  return resampleUniform3D(points, count, closed);
}

export function pathLength(points: readonly PointND[], closed: boolean = false): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) {
    l += distND(points[i - 1] ?? [], points[i] ?? []);
  }
  if (closed && points.length > 2) l += distND(points[points.length - 1] ?? [], points[0] ?? []);
  return l;
}

/** Samples a quadratic Bezier (start, control, end) into `segments + 1` points. */
export function sampleQuadraticBezier3D(
  start: Vec3,
  control: Vec3,
  end: Vec3,
  segments: number,
): Vec3[] {
  const n = Math.max(1, Math.floor(segments));
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const w0 = u * u;
    const w1 = 2 * u * t;
    const w2 = t * t;
    out.push([
      w0 * start[0] + w1 * control[0] + w2 * end[0],
      w0 * start[1] + w1 * control[1] + w2 * end[1],
      w0 * start[2] + w1 * control[2] + w2 * end[2],
    ]);
  }
  return out;
}

export interface AutoCloseOptions {
  /** Close when the pen lifts within this distance (mm) of the start point. */
  thresholdMm: number;
  /** Close regardless of distance (automatic closure on release). */
  force?: boolean;
  /** Strokes shorter than this (mm) are never auto-closed unless forced. */
  minLengthMm?: number;
}

/**
 * Friendly auto-close check: true when the stroke ends within `thresholdMm` of where it began
 * (and is long enough to be a deliberate shape), or when closure is forced on release.
 */
export function shouldAutoClose(points: readonly Vec2[], options: AutoCloseOptions): boolean {
  if (points.length < 3) return false;
  if (options.force) return true;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return false;
  const minLen = options.minLengthMm ?? options.thresholdMm * 2;
  if (pathLength(points) < minLen) return false;
  return distND(first, last) <= options.thresholdMm;
}

/** Drops a trailing point that (nearly) duplicates the first so the ring is implicit. */
export function closeStroke(points: readonly Vec2[], epsilon: number = 1e-6): Vec2[] {
  const out = points.slice();
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && distND(first, last) <= epsilon) out.pop();
  return out;
}
