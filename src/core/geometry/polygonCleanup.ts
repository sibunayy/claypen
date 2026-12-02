// Robust cleanup of arbitrary 2D closed contours into a VALID simple CCW polygon so the
// polygon SDF never breaks or produces inverted insides.
// Zero imports from three, react, or DOM APIs.
//
// Pipeline:
//   1. drop non-finite points, merge near-coincident vertices
//   2. remove zero-width spikes and collinear vertices
//   3. decompose self-intersections: split the ring at the FIRST crossing (lowest edge index
//      pair, so the result is deterministic) into two smaller loops and recurse
//   4. keep the largest-|area| simple loop (ties: longer perimeter, then earlier loop)
//   5. normalise to CCW, cap vertex count, verify simplicity
//   6. fallbacks (convex hull → stadium around the stroke) guarantee a valid polygon always

import {
  convexHull,
  perimeter,
  segmentIntersection,
  signedArea,
} from './polygonMath';
import { simplifyClosedRing } from './spline';
import type { Vec2 } from './transforms';

export interface CleanupOptions {
  /** Consecutive vertices closer than this (mm) are merged. */
  mergeDistance?: number;
  /** Vertices within this distance (mm) of the line through their neighbours are removed. */
  collinearTolerance?: number;
  /** Interior angles sharper than this (degrees) count as zero-width spikes. */
  spikeAngleDeg?: number;
  /** Loops smaller than this (mm²) are discarded as noise. */
  minArea?: number;
  /** Soft cap on the output vertex count (simplified with Douglas-Peucker). */
  maxVertices?: number;
  /** Half-width (mm) of the fallback stadium used for degenerate (line / dot) strokes. */
  minHalfWidth?: number;
}

export type CleanupFallback = 'none' | 'convexHull' | 'stadium';

export interface CleanupResult {
  /** Valid simple CCW polygon (≥ 3 non-collinear vertices). Always usable. */
  contour: Vec2[];
  /** Signed area (mm², always > 0 for the returned CCW contour). */
  area: number;
  /** Number of self-intersection splits that were resolved. */
  splits: number;
  /** Number of discarded loops (smaller crossing lobes, noise). */
  discardedLoops: number;
  /** Whether the input had to be altered at all. */
  changed: boolean;
  fallback: CleanupFallback;
}

const DEFAULTS = {
  mergeDistance: 0.12,
  collinearTolerance: 0.03,
  spikeAngleDeg: 4,
  minArea: 1.0,
  maxVertices: 160,
  minHalfWidth: 1.5,
} as const;

type Resolved = { -readonly [K in keyof typeof DEFAULTS]: number };

function resolve(options: CleanupOptions | undefined): Resolved {
  return {
    mergeDistance: options?.mergeDistance ?? DEFAULTS.mergeDistance,
    collinearTolerance: options?.collinearTolerance ?? DEFAULTS.collinearTolerance,
    spikeAngleDeg: options?.spikeAngleDeg ?? DEFAULTS.spikeAngleDeg,
    minArea: options?.minArea ?? DEFAULTS.minArea,
    maxVertices: options?.maxVertices ?? DEFAULTS.maxVertices,
    minHalfWidth: options?.minHalfWidth ?? DEFAULTS.minHalfWidth,
  };
}

function isFinitePoint(p: Vec2): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

/** Merges consecutive (cyclic) near-coincident vertices. */
function dedupe(pts: readonly Vec2[], minDist: number): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDist) out.push(p);
  }
  while (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (first && last && Math.hypot(first[0] - last[0], first[1] - last[1]) < minDist) out.pop();
    else break;
  }
  return out;
}

function isRemovable(
  prev: Vec2,
  cur: Vec2,
  next: Vec2,
  collinearTol: number,
  cosSpike: number,
): boolean {
  const ax = prev[0] - cur[0];
  const ay = prev[1] - cur[1];
  const bx = next[0] - cur[0];
  const by = next[1] - cur[1];
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-12 || lb < 1e-12) return true;
  // Sharp spike (interior angle ~0°): edges fold back onto each other.
  const cos = (ax * bx + ay * by) / (la * lb);
  if (cos > cosSpike) return true;
  // Collinear (or reversed-collinear) vertex: distance to the line prev–next.
  const cx = next[0] - prev[0];
  const cy = next[1] - prev[1];
  const lc = Math.hypot(cx, cy);
  const lineDist =
    lc < 1e-12 ? la : Math.abs(cx * (cur[1] - prev[1]) - cy * (cur[0] - prev[0])) / lc;
  return lineDist <= collinearTol;
}

/** Removes spikes and collinear vertices until stable. */
function removeSpikesAndCollinear(pts: Vec2[], opt: Resolved): Vec2[] {
  const cosSpike = Math.cos((opt.spikeAngleDeg * Math.PI) / 180);
  let work = pts;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    let i = 0;
    while (i < work.length && work.length >= 3) {
      const n = work.length;
      const prev = work[(i - 1 + n) % n];
      const cur = work[i];
      const next = work[(i + 1) % n];
      if (prev && cur && next && isRemovable(prev, cur, next, opt.collinearTolerance, cosSpike)) {
        work = work.slice(0, i).concat(work.slice(i + 1));
        changed = true;
        i = Math.max(0, i - 1);
      } else {
        i++;
      }
    }
    const merged = dedupe(work, opt.mergeDistance);
    if (merged.length !== work.length) changed = true;
    work = merged;
    if (!changed) break;
  }
  return work;
}

interface Crossing {
  i: number;
  j: number;
  x: number;
  y: number;
}

/** First (lowest i, then lowest j) crossing between non-adjacent edges, or null. */
function findFirstCrossing(pts: readonly Vec2[], eps: number): Crossing | null {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (!a || !b) continue;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent through the closing edge
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (!c || !d) continue;
      const hit = segmentIntersection(a, b, c, d, eps);
      if (hit) return { i, j, x: hit.x, y: hit.y };
    }
  }
  return null;
}

/** True when the ring has no crossings between non-adjacent edges. */
export function isSimplePolygon(pts: readonly Vec2[]): boolean {
  return pts.length >= 3 && findFirstCrossing(pts, 1e-9) === null;
}

/** A polygon the polygon-SDF can safely consume. */
export function isValidContour(pts: readonly Vec2[], minArea: number = DEFAULTS.minArea): boolean {
  if (pts.length < 3) return false;
  if (!pts.every(isFinitePoint)) return false;
  if (Math.abs(signedArea(pts)) < minArea) return false;
  return isSimplePolygon(pts);
}

/** Reverses the ring when it is clockwise so the result is CCW (positive area). */
export function ensureCounterClockwise(pts: readonly Vec2[]): Vec2[] {
  return signedArea(pts) < 0 ? pts.slice().reverse() : pts.slice();
}

function buildStadium(points: readonly Vec2[], halfWidth: number): Vec2[] {
  const finite = points.filter(isFinitePoint);
  let a: Vec2 = finite[0] ?? [0, 0];
  let b: Vec2 = a;
  let best = -1;
  for (const p of finite) {
    for (const q of finite) {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d > best) {
        best = d;
        a = p;
        b = q;
      }
    }
  }
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dx = len > 1e-9 ? (b[0] - a[0]) / len : 1;
  const dy = len > 1e-9 ? (b[1] - a[1]) / len : 0;
  const base = Math.atan2(dy, dx);
  const out: Vec2[] = [];
  const arcSteps = 8;
  // Cap around b (from -90° to +90° relative to the axis), then cap around a.
  for (let k = 0; k <= arcSteps; k++) {
    const ang = base - Math.PI / 2 + (Math.PI * k) / arcSteps;
    out.push([b[0] + Math.cos(ang) * halfWidth, b[1] + Math.sin(ang) * halfWidth]);
  }
  for (let k = 0; k <= arcSteps; k++) {
    const ang = base + Math.PI / 2 + (Math.PI * k) / arcSteps;
    out.push([a[0] + Math.cos(ang) * halfWidth, a[1] + Math.sin(ang) * halfWidth]);
  }
  return dedupe(out, 1e-6);
}

/**
 * Cleans an arbitrary closed contour into a valid simple CCW polygon.
 *
 * The result ALWAYS satisfies `isValidContour`: when the input is hopelessly degenerate
 * (collinear stroke, single dot, all-NaN) a convex-hull or stadium fallback is returned.
 */
export function cleanupContour(
  input: readonly Vec2[],
  options?: CleanupOptions,
): CleanupResult {
  const opt = resolve(options);
  const finite = input.filter(isFinitePoint);
  const original = finite.slice();

  let splits = 0;
  let discarded = 0;

  const base = removeSpikesAndCollinear(dedupe(finite, opt.mergeDistance), opt);

  const finished: Vec2[][] = [];
  const stack: Vec2[][] = [base];
  let guard = 0;
  while (stack.length > 0 && guard < 400) {
    guard++;
    const raw = stack.pop();
    if (!raw) break;
    const loop = raw === base ? raw : removeSpikesAndCollinear(dedupe(raw, opt.mergeDistance), opt);
    if (loop.length < 3) {
      discarded++;
      continue;
    }
    const crossing = findFirstCrossing(loop, 1e-9);
    if (!crossing) {
      finished.push(loop);
      continue;
    }
    splits++;
    const x: Vec2 = [crossing.x, crossing.y];
    const loopA: Vec2[] = [x, ...loop.slice(crossing.i + 1, crossing.j + 1)];
    const loopB: Vec2[] = [...loop.slice(0, crossing.i + 1), x, ...loop.slice(crossing.j + 1)];
    // Pop order: A first, then B (deterministic).
    stack.push(loopB, loopA);
  }

  // Choose the largest-area simple loop.
  let best: Vec2[] | null = null;
  let bestArea = 0;
  let bestPerimeter = 0;
  for (const loop of finished) {
    const area = Math.abs(signedArea(loop));
    if (area < opt.minArea) continue;
    const per = perimeter(loop);
    const better =
      best === null ||
      area > bestArea + 1e-9 ||
      (Math.abs(area - bestArea) <= 1e-9 && per > bestPerimeter + 1e-9);
    if (better) {
      best = loop;
      bestArea = area;
      bestPerimeter = per;
    }
  }
  // Every simple loop except the kept one is a discarded lobe / noise loop.
  discarded += finished.length - (best ? 1 : 0);

  let contour: Vec2[] | null = best ? ensureCounterClockwise(best) : null;

  // Cap vertex count (re-checking simplicity so DP can never re-introduce a crossing).
  if (contour && contour.length > opt.maxVertices) {
    let tol = 0.05;
    let candidate = contour;
    for (let k = 0; k < 24 && candidate.length > opt.maxVertices; k++) {
      tol *= 1.5;
      const simplified = simplifyClosedRing(contour, tol);
      if (simplified.length < 3 || !isSimplePolygon(simplified)) break;
      candidate = simplified;
    }
    contour = candidate;
  }

  let fallback: CleanupFallback = 'none';
  if (!contour || !isValidContour(contour, opt.minArea)) {
    fallback = 'convexHull';
    const hull = removeSpikesAndCollinear(dedupe(convexHull(original), opt.mergeDistance), opt);
    contour = hull.length >= 3 && isValidContour(hull, opt.minArea) ? ensureCounterClockwise(hull) : null;
  }
  if (!contour) {
    fallback = 'stadium';
    contour = ensureCounterClockwise(buildStadium(original, opt.minHalfWidth));
  }

  const area = signedArea(contour);
  const unchanged =
    fallback === 'none' &&
    splits === 0 &&
    contour.length === original.length &&
    contour.every((p, i) => {
      const o = original[i];
      return o !== undefined && o[0] === p[0] && o[1] === p[1];
    });

  return {
    contour,
    area,
    splits,
    discardedLoops: discarded,
    changed: !unchanged,
    fallback,
  };
}
