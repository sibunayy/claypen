// Non-destructive volumetric colour strokes, sampled in 3D at meshing time.
// Zero imports from three, react, or DOM APIs.
//
// A stroke is a tube (polyline + radius) of colour in WORLD space, not a texture. Because the
// colour is looked up from each vertex position when the mesh is built, paint automatically
// survives Melt, Thickness, Roundness and Sculpt edits: the surface may move, the paint stays put.

import type { Vec3 } from '../geometry/transforms';
import {
  aabbContains,
  aabbOfPoints,
  distanceToPolyline,
  mirrorUnionAABB,
  unionAABB,
  type AABB,
} from './aabb';

export type Rgb = readonly [number, number, number];

export interface PaintStroke {
  readonly id: string;
  readonly points: readonly Vec3[];
  /** Brush radius in mm. */
  readonly radius: number;
  /** 0 = crisp edge, 1 = fully feathered gradient from centre to edge. */
  readonly softness: number;
  /** Linear-ish RGB in [0, 1]. */
  readonly colour: Rgb;
  /** 0..1 peak opacity. */
  readonly opacity: number;
  readonly mirrorX: boolean;
  /** Tight AABB (includes the mirrored half when `mirrorX`). Recomputed by `addOrUpdatePaintStroke`. */
  readonly bounds: AABB;
}

export interface PaintFieldData {
  /** Paint order: later strokes layer over earlier ones. */
  readonly strokes: readonly PaintStroke[];
}

export interface PaintEditResult {
  readonly field: PaintFieldData;
  readonly dirtyBounds: AABB;
}

/** Plain structured-clone form posted to the geometry worker. */
export interface SerializedPaintField {
  readonly strokes: readonly PaintStroke[];
}

export const EMPTY_PAINT_FIELD: PaintFieldData = { strokes: [] };

export function isPaintFieldEmpty(field: PaintFieldData | undefined): boolean {
  return field === undefined || field.strokes.length === 0;
}

export function computePaintStrokeBounds(points: readonly Vec3[], radius: number, mirrorX: boolean): AABB {
  const box = aabbOfPoints(points, radius);
  return mirrorX ? mirrorUnionAABB(box) : box;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Coverage 0..1 of one stroke at a point (before opacity), honouring `mirrorX`. */
function strokeCoverage(stroke: PaintStroke, x: number, y: number, z: number): number {
  let d = distanceToPolyline(x, y, z, stroke.points);
  if (stroke.mirrorX) {
    const dm = distanceToPolyline(-x, y, z, stroke.points);
    if (dm < d) d = dm;
  }
  if (d >= stroke.radius) return 0;
  const softness = Math.min(1, Math.max(0, stroke.softness));
  const inner = stroke.radius * (1 - softness);
  // Full strength inside `inner`, smoothly fading to 0 at `radius`. softness 0 => crisp edge.
  return 1 - smoothstep(inner, stroke.radius, d);
}

/**
 * Zero-allocation sampler: blends every covering stroke over `base` (paint order) into `out`.
 * `out` may alias `base`.
 */
export function samplePaintFieldInto(
  field: PaintFieldData,
  x: number,
  y: number,
  z: number,
  base: Rgb,
  out: [number, number, number],
): void {
  let r = base[0];
  let g = base[1];
  let b = base[2];
  const strokes = field.strokes;
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (!s || !aabbContains(s.bounds, x, y, z)) continue;
    const alpha = strokeCoverage(s, x, y, z) * s.opacity;
    if (alpha <= 0) continue;
    r += (s.colour[0] - r) * alpha;
    g += (s.colour[1] - g) * alpha;
    b += (s.colour[2] - b) * alpha;
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
}

/** Colour at a world point: `baseRgb` alpha-blended with each covering stroke in paint order. */
export function samplePaintField(
  field: PaintFieldData,
  x: number,
  y: number,
  z: number,
  baseRgb: Rgb,
): [number, number, number] {
  if (field.strokes.length === 0) return [baseRgb[0], baseRgb[1], baseRgb[2]];
  const out: [number, number, number] = [0, 0, 0];
  samplePaintFieldInto(field, x, y, z, baseRgb, out);
  return out;
}

/**
 * Inserts a stroke, or replaces the one with the same `id` IN PLACE (live stroke previews keep
 * their paint-order slot). `dirtyBounds` unions the previous and new footprint.
 */
export function addOrUpdatePaintStroke(field: PaintFieldData, stroke: PaintStroke): PaintEditResult {
  const bounds = computePaintStrokeBounds(stroke.points, stroke.radius, stroke.mirrorX);
  const next: PaintStroke = { ...stroke, bounds };
  const index = field.strokes.findIndex((s) => s.id === stroke.id);
  const previous = index >= 0 ? field.strokes[index] : undefined;
  const strokes = field.strokes.slice();
  if (index >= 0) strokes[index] = next;
  else strokes.push(next);
  return {
    field: { strokes },
    dirtyBounds: previous ? unionAABB(previous.bounds, bounds) : bounds,
  };
}

export function serializePaintField(field: PaintFieldData): SerializedPaintField {
  return { strokes: field.strokes };
}

export function deserializePaintField(serialized: SerializedPaintField): PaintFieldData {
  return { strokes: serialized.strokes };
}
