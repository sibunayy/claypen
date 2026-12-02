// Smooth vertex reshaping for freehand contours: organic neighbour falloff, edge-midpoint
// insertion and vertex removal. Pure; zero imports from three, react, or DOM APIs.

import type { Vec2 } from './transforms';

export const MIN_CONTOUR_VERTICES = 4;

/** Largest falloff (points each side) that cannot wrap onto itself for a ring of `n` points. */
export function clampFalloff(falloff: number, n: number): number {
  const k = Math.max(0, Math.round(falloff));
  return Math.min(k, Math.max(0, Math.floor((n - 1) / 2)));
}

/** Smooth cosine weight for a neighbour `d` steps away with falloff radius `k` (1 at 0, 0 at k+1). */
export function falloffWeight(d: number, k: number): number {
  if (d <= 0) return 1;
  if (d > k) return 0;
  return 0.5 * (1 + Math.cos((Math.PI * d) / (k + 1)));
}

/**
 * Moves vertex `index` to `target`; its `falloff` neighbours on each side follow by a smooth
 * cosine share of the same displacement, so pulling one handle bends the outline like soft
 * clay wire rather than creating a spike.
 */
export function moveVertexWithFalloff(
  contour: readonly Vec2[],
  index: number,
  target: Vec2,
  falloff: number,
): Vec2[] {
  const n = contour.length;
  const base = contour[index];
  if (!base || n === 0) return contour.slice();
  const dx = target[0] - base[0];
  const dy = target[1] - base[1];
  const k = clampFalloff(falloff, n);
  const out = contour.slice();
  out[index] = [target[0], target[1]];
  for (let d = 1; d <= k; d++) {
    const w = falloffWeight(d, k);
    for (const j of [(index + d) % n, (index - d + n) % n]) {
      const p = contour[j];
      if (p) out[j] = [p[0] + dx * w, p[1] + dy * w];
    }
  }
  return out;
}

/** Midpoint of every edge `i → i+1` (cyclic); used for "tap to add a point" handles. */
export function edgeMidpoints(contour: readonly Vec2[]): Vec2[] {
  const n = contour.length;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % n];
    if (a && b) out.push([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]);
  }
  return out;
}

/** Inserts a vertex on edge `edgeIndex → edgeIndex+1` (default: its midpoint). Returns the new index. */
export function insertVertex(
  contour: readonly Vec2[],
  edgeIndex: number,
  point?: Vec2,
): { contour: Vec2[]; index: number } {
  const n = contour.length;
  const a = contour[edgeIndex];
  const b = contour[(edgeIndex + 1) % n];
  if (!a || !b) return { contour: contour.slice(), index: Math.max(0, edgeIndex) };
  const p: Vec2 = point ?? [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  const out = contour.slice(0, edgeIndex + 1).concat([p], contour.slice(edgeIndex + 1));
  return { contour: out, index: edgeIndex + 1 };
}

/** Removes a vertex; returns `null` when that would leave fewer than `MIN_CONTOUR_VERTICES`. */
export function removeVertex(contour: readonly Vec2[], index: number): Vec2[] | null {
  if (contour.length <= MIN_CONTOUR_VERTICES || index < 0 || index >= contour.length) return null;
  return contour.slice(0, index).concat(contour.slice(index + 1));
}

/** Index of the vertex nearest to `p` within `radius`, or -1. */
export function nearestVertex(contour: readonly Vec2[], p: Vec2, radius: number): number {
  let best = -1;
  let bestD = radius;
  for (let i = 0; i < contour.length; i++) {
    const v = contour[i];
    if (!v) continue;
    const d = Math.hypot(v[0] - p[0], v[1] - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Translates a contour so its bounding-box centre sits on the origin; returns the shift removed. */
export function recentreContour(contour: readonly Vec2[]): { contour: Vec2[]; centre: Vec2 } {
  if (contour.length === 0) return { contour: [], centre: [0, 0] };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of contour) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  return { contour: contour.map((p): Vec2 => [p[0] - cx, p[1] - cy]), centre: [cx, cy] };
}
