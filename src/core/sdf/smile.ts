// Curved smile: a quadratic Bezier arc swept as a constant-radius tube of capsule segments.
// `ribbon` (raised) and `crease` (carved) share the same SDF; the document compiler flips the
// part operation between 'add' and 'subtract'.
// Zero imports from three, react, or DOM APIs.

import { sampleQuadraticBezier3D } from '../geometry/spline';
import type { Vec3 } from '../geometry/transforms';
import type { ShapeParams } from './types';

export const SMILE_SEGMENTS = 14;
export const DEFAULT_SMILE_START: Vec3 = [-9, -2, 0];
export const DEFAULT_SMILE_CONTROL: Vec3 = [0, -9, 0];
export const DEFAULT_SMILE_END: Vec3 = [9, -2, 0];
export const DEFAULT_SMILE_THICKNESS = 2.6;

interface SmileCache {
  /** [ax,ay,az,bx,by,bz] per segment. */
  seg: Float64Array;
  count: number;
  radius: number;
  points: Vec3[];
}

const cache = new WeakMap<ShapeParams, SmileCache>();

export function smileRadius(params: ShapeParams): number {
  return Math.max(0.15, (params.smileThickness ?? DEFAULT_SMILE_THICKNESS) * 0.5);
}

/** Smile arc sampled into `SMILE_SEGMENTS + 1` local-space points. */
export function sampleSmileArc(params: ShapeParams, segments: number = SMILE_SEGMENTS): Vec3[] {
  return sampleQuadraticBezier3D(
    params.smileStart ?? DEFAULT_SMILE_START,
    params.smileControl ?? DEFAULT_SMILE_CONTROL,
    params.smileEnd ?? DEFAULT_SMILE_END,
    segments,
  );
}

function getCache(params: ShapeParams): SmileCache {
  const hit = cache.get(params);
  if (hit) return hit;
  const points = sampleSmileArc(params);
  const count = points.length - 1;
  const seg = new Float64Array(count * 6);
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    seg.set([a[0], a[1], a[2], b[0], b[1], b[2]], i * 6);
  }
  const built: SmileCache = { seg, count, radius: smileRadius(params), points };
  cache.set(params, built);
  return built;
}

/** Exact distance to the swept smile tube. */
export function sdSmile3D(px: number, py: number, pz: number, params: ShapeParams): number {
  const c = getCache(params);
  const seg = c.seg;
  let best = 1e6;
  for (let i = 0; i < c.count; i++) {
    const o = i * 6;
    const ax = seg[o] ?? 0;
    const ay = seg[o + 1] ?? 0;
    const az = seg[o + 2] ?? 0;
    const bax = (seg[o + 3] ?? 0) - ax;
    const bay = (seg[o + 4] ?? 0) - ay;
    const baz = (seg[o + 5] ?? 0) - az;
    const pax = px - ax;
    const pay = py - ay;
    const paz = pz - az;
    const l2 = bax * bax + bay * bay + baz * baz;
    let h = l2 > 1e-12 ? (pax * bax + pay * bay + paz * baz) / l2 : 0;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    const d = Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h);
    if (d < best) best = d;
  }
  return best - c.radius;
}
