// Silhouette contours of the 2D shape kinds (used for 2D→3D conversion and projection).
// Zero imports from three, react, or DOM APIs.

import { traceIsoContours } from '../geometry/isoContour';
import { cleanupContour } from '../geometry/polygonCleanup';
import { boundsOfPoints, signedArea } from '../geometry/polygonMath';
import { simplifyClosedRing } from '../geometry/spline';
import type { Vec2 } from '../geometry/transforms';
import { evaluateShape2D } from './primitives';
import type { ShapeKind, ShapeParams } from './types';

/** Marching-squares cells across a shape (accuracy vs cold-build speed: ~4 ms for a star). */
const TRACE_CELLS = 170;

const contourCache = new WeakMap<ShapeParams, Map<ShapeKind, Vec2[]>>();

/** Level of the 2D field that forms the 3D silhouette (matches `extrudeShape3D`). */
export function silhouetteLevel(shape: ShapeKind, params: ShapeParams): number {
  // roundedBox bakes its corner radius into the 2D field and insets by `roundness` before the
  // bevel is added back, so its silhouette is the zero level. The other 2D shapes inflate by
  // `roundness`; freehand contours ARE the silhouette.
  if (shape === 'roundedBox' || shape === 'freehand') return 0;
  return Math.max(0, params.roundness);
}

/**
 * Simple CCW silhouette contour (mm, local XY at the mid-plane) of a 2D-extruded shape.
 * Parametric shapes are traced from their SDF with marching squares and compressed with
 * Douglas-Peucker (keeps star tips / corners). Returns [] for the native 3D kinds.
 * Results are cached per immutable `params` object.
 */
export function sampleShapeContour(shape: ShapeKind, params: ShapeParams): Vec2[] {
  if (
    shape === 'limb' ||
    shape === 'pipe' ||
    shape === 'eyes' ||
    shape === 'smile' ||
    shape === 'importedMesh' ||
    shape === 'sculptedMesh'
  ) {
    return [];
  }
  let perShape = contourCache.get(params);
  const cached = perShape?.get(shape);
  if (cached) return cached;

  let contour: Vec2[];
  if (shape === 'freehand') {
    contour = cleanupContour(params.contour ?? []).contour;
  } else {
    contour = traceParametric(shape, params);
  }

  if (!perShape) {
    perShape = new Map();
    contourCache.set(params, perShape);
  }
  perShape.set(shape, contour);
  return contour;
}

function traceParametric(shape: ShapeKind, params: ShapeParams): Vec2[] {
  const level = silhouetteLevel(shape, params);
  const h = params.height ?? params.radius;
  const extent = (params.radius + h) * 1.25 + params.roundness + 3;
  const cell = Math.max(0.3, (2 * extent) / TRACE_CELLS);
  const loops = traceIsoContours(
    (x, y) => evaluateShape2D(shape, x, y, params),
    -extent,
    -extent,
    extent,
    extent,
    cell,
    level,
  );
  let best: Vec2[] = [];
  let bestArea = 0;
  for (const loop of loops) {
    const a = Math.abs(signedArea(loop));
    if (a > bestArea) {
      bestArea = a;
      best = loop;
    }
  }
  if (best.length < 3) {
    // Degenerate parameters: fall back to a circle so callers always get a polygon.
    const r = Math.max(params.radius, 1);
    return Array.from({ length: 32 }, (_, i): Vec2 => {
      const a = (i / 32) * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
  }
  const simplified = simplifyClosedRing(best, 0.06);
  const b = boundsOfPoints(simplified);
  const maxVertices = Math.max(96, Math.round((b.maxX - b.minX + b.maxY - b.minY) * 2.2));
  return cleanupContour(simplified, { maxVertices, mergeDistance: 0.05, collinearTolerance: 0.01 })
    .contour;
}
