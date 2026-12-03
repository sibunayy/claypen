// A `pipe` is a smooth tube through hand-placed knots. Its field is the exact swept round-cone
// chain of a limb, evaluated along the SAME centripetal Catmull-Rom curve the tube mesh is built
// from, so the live tube, Voxel Remesh, Print Check and every export all agree.
// Zero imports from three, react, or DOM APIs.

import { dedupe, sampleSpine } from '../mesh/tubeMesh';
import { sdLimb3D } from './limb';
import type { ShapeParams } from './types';

type V3 = readonly [number, number, number];

const cache = new WeakMap<ShapeParams, ShapeParams>();

/** Limb params for a resampled pipe: capsule chain with linearly (arc-length) tapering radius. */
function limbParamsFor(
  points: readonly V3[],
  r0In: number,
  r1In: number,
  closed: boolean,
  base: ShapeParams,
): ShapeParams {
  const r0 = Math.max(0.05, r0In);
  const r1 = Math.max(0.05, r1In);
  const control = dedupe(points, closed);
  const sampled = control.length >= 2 ? sampleSpine(control, closed, Math.max(r0, r1)) : control;
  const first = sampled[0];
  const spine = closed && first && sampled.length > 2 ? [...sampled, [first[0], first[1], first[2]] as V3] : sampled;
  return {
    ...base,
    spine,
    startThickness: r0 * 2,
    endThickness: r1 * 2,
    roundCaps: true,
  };
}

/**
 * Limb-shaped params equivalent to a pipe's, memoised per immutable `params` object so the limb
 * SDF cache (keyed by params identity) keeps working across evaluations.
 */
export function pipeAsLimbParams(params: ShapeParams): ShapeParams {
  const hit = cache.get(params);
  if (hit) return hit;
  const r0 = params.pipeRadius ?? params.radius;
  const derived = limbParamsFor(
    params.pipePoints ?? [],
    r0,
    params.pipeEndRadius ?? r0,
    params.pipeClosed === true,
    params,
  );
  cache.set(params, derived);
  return derived;
}

/** Signed distance (mm) to a pipe's swept tube in the pipe's local space. */
export function sdPipeShape(px: number, py: number, pz: number, params: ShapeParams): number {
  return sdLimb3D(px, py, pz, pipeAsLimbParams(params));
}

const pointCache = new WeakMap<readonly V3[], Map<string, ShapeParams>>();

/**
 * Signed distance from `p` to the smooth capsule chain along the Catmull-Rom curve through
 * `pipePoints`, with the radius interpolated linearly (by arc length) from `pipeRadius` to
 * `pipeEndRadius`. Negative inside. Memoised per `pipePoints` array identity.
 */
export function sdPipe3D(
  p: V3,
  pipePoints: readonly V3[],
  pipeRadius: number,
  pipeEndRadius: number = pipeRadius,
): number {
  const key = `${pipeRadius}|${pipeEndRadius}`;
  let perRadius = pointCache.get(pipePoints);
  if (!perRadius) {
    perRadius = new Map();
    pointCache.set(pipePoints, perRadius);
  }
  let params = perRadius.get(key);
  if (!params) {
    params = limbParamsFor(pipePoints, pipeRadius, pipeEndRadius, false, {
      radius: Math.max(pipeRadius, pipeEndRadius),
      roundness: 0,
      halfThickness: Math.max(pipeRadius, pipeEndRadius),
    });
    perRadius.set(key, params);
  }
  return sdLimb3D(p[0], p[1], p[2], params);
}
