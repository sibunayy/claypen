// Swept tapered tubular limb SDF: minimum over per-segment round cones (IQ `sdRoundCone`).
// Zero imports from three, react, or DOM APIs.

import type { ShapeParams } from './types';

const STRIDE = 17;
const MODE_CONE = 0;
const MODE_SPHERES = 1;

interface LimbCache {
  /** Per segment: ax,ay,az, bax,bay,baz, r1, r2, l2, rr, a2, il2, mode, then a bounding sphere cx,cy,cz,R. */
  seg: Float64Array;
  count: number;
  flatCaps: boolean;
  /** Start / end points and outward unit tangents for flat caps. */
  start: [number, number, number];
  end: [number, number, number];
  tStart: [number, number, number];
  tEnd: [number, number, number];
}

const cache = new WeakMap<ShapeParams, LimbCache | null>();

/** Tube radii at spine arc-length fractions: thickness values are DIAMETERS. */
export function limbRadii(params: ShapeParams): { r0: number; r1: number } {
  const d0 = params.startThickness ?? params.radius * 2;
  const d1 = params.endThickness ?? params.startThickness ?? params.radius * 2;
  return { r0: Math.max(0.05, d0 * 0.5), r1: Math.max(0.05, d1 * 0.5) };
}

/** Per-spine-point radii (linear in arc length). */
export function limbPointRadii(
  spine: readonly (readonly [number, number, number])[],
  r0: number,
  r1: number,
): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < spine.length; i++) {
    const a = spine[i - 1];
    const b = spine[i];
    cum.push((cum[i - 1] ?? 0) + (a && b ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) : 0));
  }
  const total = cum[cum.length - 1] ?? 0;
  return cum.map((c) => r0 + (r1 - r0) * (total > 1e-9 ? c / total : 0));
}

function build(params: ShapeParams): LimbCache | null {
  const spine = params.spine;
  if (!spine || spine.length === 0) return null;
  const { r0, r1 } = limbRadii(params);
  const radii = limbPointRadii(spine, r0, r1);
  const first = spine[0];
  const last = spine[spine.length - 1];
  if (!first || !last) return null;

  const segCount = Math.max(1, spine.length - 1);
  const seg = new Float64Array(segCount * STRIDE);
  for (let i = 0; i < segCount; i++) {
    const a = spine[i] ?? first;
    const b = spine[Math.min(i + 1, spine.length - 1)] ?? a;
    const ra = radii[i] ?? r0;
    const rb = radii[Math.min(i + 1, radii.length - 1)] ?? ra;
    const bax = b[0] - a[0];
    const bay = b[1] - a[1];
    const baz = b[2] - a[2];
    const l2 = bax * bax + bay * bay + baz * baz;
    const rr = ra - rb;
    const a2 = l2 - rr * rr;
    const o = i * STRIDE;
    seg[o] = a[0];
    seg[o + 1] = a[1];
    seg[o + 2] = a[2];
    seg[o + 3] = bax;
    seg[o + 4] = bay;
    seg[o + 5] = baz;
    seg[o + 6] = ra;
    seg[o + 7] = rb;
    seg[o + 8] = l2;
    seg[o + 9] = rr;
    seg[o + 10] = a2;
    seg[o + 11] = l2 > 1e-12 ? 1 / l2 : 0;
    // Degenerate (zero-length) or one sphere swallowing the other → union of two spheres.
    seg[o + 12] = l2 < 1e-9 || a2 <= 1e-6 ? MODE_SPHERES : MODE_CONE;
    // Bounding sphere of the segment: lets far-away queries skip the cone maths entirely.
    seg[o + 13] = a[0] + bax * 0.5;
    seg[o + 14] = a[1] + bay * 0.5;
    seg[o + 15] = a[2] + baz * 0.5;
    seg[o + 16] = Math.sqrt(l2) * 0.5 + Math.max(ra, rb);
  }

  const tangent = (
    from: readonly [number, number, number],
    to: readonly [number, number, number],
  ): [number, number, number] => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const dz = to[2] - from[2];
    const l = Math.hypot(dx, dy, dz);
    return l > 1e-9 ? [dx / l, dy / l, dz / l] : [1, 0, 0];
  };
  const second = spine[1] ?? first;
  const beforeLast = spine[spine.length - 2] ?? last;

  return {
    seg,
    count: segCount,
    flatCaps: params.roundCaps === false,
    start: [first[0], first[1], first[2]],
    end: [last[0], last[1], last[2]],
    tStart: tangent(second, first),
    tEnd: tangent(beforeLast, last),
  };
}

function getCache(params: ShapeParams): LimbCache | null {
  if (cache.has(params)) return cache.get(params) ?? null;
  const built = build(params);
  cache.set(params, built);
  return built;
}

/**
 * Exact (outside) signed distance to a tapered, swept limb. Each spine segment is a
 * round cone between two spheres; the limb is their union. `roundCaps === false` trims
 * both ends flat with planes through the spine end points.
 */
export function sdLimb3D(px: number, py: number, pz: number, params: ShapeParams): number {
  const c = getCache(params);
  if (!c) return 1e6;
  const seg = c.seg;
  let best = 1e6;
  for (let i = 0; i < c.count; i++) {
    const o = i * STRIDE;
    // d >= |p - centre| - R for every point, so a segment that cannot beat `best` is skipped.
    if (
      Math.hypot(px - (seg[o + 13] ?? 0), py - (seg[o + 14] ?? 0), pz - (seg[o + 15] ?? 0)) -
        (seg[o + 16] ?? 0) >=
      best
    ) {
      continue;
    }
    const pax = px - (seg[o] ?? 0);
    const pay = py - (seg[o + 1] ?? 0);
    const paz = pz - (seg[o + 2] ?? 0);
    const bax = seg[o + 3] ?? 0;
    const bay = seg[o + 4] ?? 0;
    const baz = seg[o + 5] ?? 0;
    const r1 = seg[o + 6] ?? 0;
    const r2 = seg[o + 7] ?? 0;
    const mode = seg[o + 12];
    let d: number;
    if (mode === MODE_SPHERES) {
      const da = Math.hypot(pax, pay, paz) - r1;
      const db = Math.hypot(pax - bax, pay - bay, paz - baz) - r2;
      d = da < db ? da : db;
    } else {
      const l2 = seg[o + 8] ?? 0;
      const rr = seg[o + 9] ?? 0;
      const a2 = seg[o + 10] ?? 0;
      const il2 = seg[o + 11] ?? 0;
      const y = pax * bax + pay * bay + paz * baz;
      const z = y - l2;
      const qx = pax * l2 - bax * y;
      const qy = pay * l2 - bay * y;
      const qz = paz * l2 - baz * y;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = y * y * l2;
      const z2 = z * z * l2;
      const k = Math.sign(rr) * rr * rr * x2;
      if (Math.sign(z) * a2 * z2 > k) {
        d = Math.sqrt(x2 + z2) * il2 - r2;
      } else if (Math.sign(y) * a2 * y2 < k) {
        d = Math.sqrt(x2 + y2) * il2 - r1;
      } else {
        d = (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
      }
    }
    if (d < best) best = d;
  }

  if (c.flatCaps) {
    const sdx = px - c.start[0];
    const sdy = py - c.start[1];
    const sdz = pz - c.start[2];
    const capS = sdx * c.tStart[0] + sdy * c.tStart[1] + sdz * c.tStart[2];
    if (capS > best) best = capS;
    const edx = px - c.end[0];
    const edy = py - c.end[1];
    const edz = pz - c.end[2];
    const capE = edx * c.tEnd[0] + edy * c.tEnd[1] + edz * c.tEnd[2];
    if (capE > best) best = capE;
  }
  return best;
}
