// 3D Ramer–Douglas–Peucker polyline simplification: turns a jittery freehand Pencil stroke into a
// handful of clean spline knots. Zero imports from three, react, or DOM APIs.

export type Point3 = readonly [number, number, number];

/** Squared distance from `p` to the segment `a`–`b`. */
function segmentDistSq(p: Point3, a: Point3, b: Point3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const apz = p[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 1e-18 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2)) : 0;
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Simplifies an open 3D polyline: keeps the end points and every point that sticks out more than
 * `epsilon` from the straight chord between its neighbours (iterative, so long strokes never blow
 * the call stack). Input is never mutated; the result is a fresh array of fresh triples.
 */
export function simplifyPolyline3D(points: readonly Point3[], epsilon: number): [number, number, number][] {
  const n = points.length;
  const copy = (p: Point3): [number, number, number] => [p[0], p[1], p[2]];
  if (n <= 2) return points.map(copy);

  const eps2 = Math.max(0, epsilon) * Math.max(0, epsilon);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: number[] = [0, n - 1];
  while (stack.length > 0) {
    const hi = stack.pop() ?? 0;
    const lo = stack.pop() ?? 0;
    if (hi - lo < 2) continue;
    const a = points[lo]!;
    const b = points[hi]!;
    let worst = -1;
    let worstD = eps2;
    for (let i = lo + 1; i < hi; i++) {
      const d = segmentDistSq(points[i]!, a, b);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push(lo, worst, worst, hi);
    }
  }

  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(copy(points[i]!));
  return out;
}

/**
 * Simplifies a stroke to at most `maxKnots` knots by growing the tolerance from `epsilon` until it
 * fits (used so a long Pencil line stays an easy-to-edit 5–16 knot spline).
 */
export function simplifyToKnotBudget(
  points: readonly Point3[],
  epsilon: number,
  maxKnots: number,
): [number, number, number][] {
  let eps = Math.max(1e-3, epsilon);
  let out = simplifyPolyline3D(points, eps);
  let guard = 0;
  while (out.length > maxKnots && guard++ < 24) {
    eps *= 1.35;
    out = simplifyPolyline3D(points, eps);
  }
  return out;
}
