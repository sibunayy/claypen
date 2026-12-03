// 3D-accurate orthographic projection of parts onto the 2D Front (XY) and Side (ZY) views,
// with aligned transform-handle anchors and pure 2D hit testing.
// Zero imports from three, react, or DOM APIs.
//
// Views (mm):
//   front: u = +X (right), v = +Y (up); depth +Z points toward the viewer.
//   side : u = +Z (front of the clay to the RIGHT, back to the LEFT), v = +Y (up).
//
// The silhouette is NOT an AABB. Extruded shapes are sampled as front / mid / back contour
// rings (with taper + asymmetric thickness) pushed through the part's full 3D transform, plus
// the swept side quads between rings; round 3D kinds (eyes, limbs, smiles) use the exact
// elliptical projection of each (affinely transformed) sphere and convex hulls between
// neighbours. The union of all `pieces` is the exact filled silhouette.

import {
  rotationMatrixOf,
  transformDirection,
  transformPoint,
  type Mat3,
  type Vec2,
  type Vec3,
} from '../geometry/transforms';
import {
  boundsOfPoints,
  convexHull,
  distanceToPolyline,
  pointInPolygon,
  signedArea,
} from '../geometry/polygonMath';
import { computeLocalBox } from '../sdf/bounds';
import { sampleShapeContour } from '../sdf/contour';
import { resolveEyeGeometry } from '../sdf/eyes';
import { importedMeshLocalBox, isMeshAssetShape, type MeshGeometryRegistry } from '../sdf/importedMesh';
import { pipeAsLimbParams } from '../sdf/pipe';
import { limbPointRadii, limbRadii } from '../sdf/limb';
import { profileScaleAt, resolveSideProfile } from '../sdf/primitives';
import { sampleSmileArc, smileRadius } from '../sdf/smile';
import type { PartOperation, PartTransform, ScenePart } from '../sdf/types';
import {
  getEffectiveTransform,
  isEffectivelyMirrored,
  isEffectivelyVisible,
} from '../document/hierarchy';
import type { ClayDocument, DocumentPart, PartGroup } from '../document/types';

export type ProjectionView = 'front' | 'side';

/** Distance (mm, in view space) the rotation handle floats above the top edge. */
export const ROTATION_HANDLE_OFFSET_MM = 10;

const ELLIPSE_SEGMENTS = 28;

export interface Bounds2D {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

export interface ProjectedHandles {
  center: Vec2;
  /** Oriented-box corners: lower-left, lower-right, upper-right, upper-left (in the part's own axes). */
  corners: readonly [Vec2, Vec2, Vec2, Vec2];
  rotation: Vec2;
  /** Unit view-space direction of the part's local horizontal axis (X in Front, Z in Side). */
  axisU: Vec2;
  /** Unit view-space direction of the part's local +Y axis. */
  axisV: Vec2;
  // Side view only (null in Front view):
  frontThickness: Vec2 | null;
  backThickness: Vec2 | null;
  zOffset: Vec2 | null;
  /** Null for the native 3D kinds that have no taper (limb / eyes / smile). */
  frontTaper: Vec2 | null;
  backTaper: Vec2 | null;
}

export interface ProjectedBody {
  /** Ordered CCW outline: exact ring when view-aligned, convex hull otherwise. */
  outline: Vec2[];
  /** Projected front / mid / back contour rings (extruded kinds) or ellipses (eyes). */
  rings: Vec2[][];
  /** Convex or simple polygons whose union is the exact filled silhouette (CCW). */
  pieces: Vec2[][];
  /** Projected centreline for limbs / smiles (null for filled shapes). */
  spine: Vec2[] | null;
  /** Projected tube radius (mm) at each spine point. */
  spineRadii: number[];
}

export interface ProjectedPart {
  partId: string;
  view: ProjectionView;
  operation: PartOperation;
  /** 1 body, or 2 when the part is mirrored across X = 0 (Front view only). */
  bodies: ProjectedBody[];
  /** Tight 2D bounds over every body. */
  bounds: Bounds2D;
  /** Handle anchors for the primary (non-mirrored) body. */
  handles: ProjectedHandles;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function projectWorld(view: ProjectionView, p: Vec3, mirror: boolean): Vec2 {
  const x = mirror ? -p[0] : p[0];
  return view === 'front' ? [x, p[1]] : [p[2], p[1]];
}

function toCcw(poly: Vec2[]): Vec2[] {
  return signedArea(poly) < 0 ? poly.slice().reverse() : poly;
}

function polyKey(poly: readonly Vec2[]): string {
  return poly.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');
}

/**
 * Exact outline of the unit sphere pushed through the linear map `m` and projected to the view:
 * an ellipse with shape matrix A·Aᵀ where A = [rowU; rowV]. Returns `ELLIPSE_SEGMENTS` points.
 */
function ellipseOutline(
  centre: Vec2,
  m: Mat3,
  view: ProjectionView,
  mirror: boolean,
): Vec2[] {
  const sgn = mirror && view === 'front' ? -1 : 1;
  const ru: Vec3 = view === 'front' ? [m[0] * sgn, m[1] * sgn, m[2] * sgn] : [m[6], m[7], m[8]];
  const rv: Vec3 = [m[3], m[4], m[5]];
  const a = ru[0] * ru[0] + ru[1] * ru[1] + ru[2] * ru[2];
  const b = ru[0] * rv[0] + ru[1] * rv[1] + ru[2] * rv[2];
  const c = rv[0] * rv[0] + rv[1] * rv[1] + rv[2] * rv[2];
  const mid = (a + c) * 0.5;
  const rad = Math.sqrt(((a - c) * 0.5) ** 2 + b * b);
  const l1 = Math.sqrt(Math.max(mid + rad, 0));
  const l2 = Math.sqrt(Math.max(mid - rad, 0));
  const theta = 0.5 * Math.atan2(2 * b, a - c);
  const e1x = Math.cos(theta);
  const e1y = Math.sin(theta);
  const out: Vec2[] = [];
  for (let i = 0; i < ELLIPSE_SEGMENTS; i++) {
    const phi = (i / ELLIPSE_SEGMENTS) * Math.PI * 2;
    const cp = Math.cos(phi) * l1;
    const sp = Math.sin(phi) * l2;
    out.push([centre[0] + cp * e1x - sp * e1y, centre[1] + cp * e1y + sp * e1x]);
  }
  return out;
}

/** Linear part of `T·R·S·diag(rx, ry, rz)` (local-unit-sphere → world). */
function sphereMap(rot: Mat3, scale: Vec3, rx: number, ry: number, rz: number): Mat3 {
  const sx = scale[0] * rx;
  const sy = scale[1] * ry;
  const sz = scale[2] * rz;
  return [
    rot[0] * sx, rot[1] * sy, rot[2] * sz,
    rot[3] * sx, rot[4] * sy, rot[5] * sz,
    rot[6] * sx, rot[7] * sy, rot[8] * sz,
  ];
}

function polygonsBounds(polys: readonly (readonly Vec2[])[]): Bounds2D {
  const all: Vec2[] = [];
  for (const poly of polys) for (const p of poly) all.push(p);
  if (all.length === 0) return { minU: 0, maxU: 0, minV: 0, maxV: 0 };
  const b = boundsOfPoints(all);
  return { minU: b.minX, maxU: b.maxX, minV: b.minY, maxV: b.maxY };
}

function mergeBounds(list: readonly Bounds2D[]): Bounds2D {
  const out: Bounds2D = { minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity };
  for (const b of list) {
    out.minU = Math.min(out.minU, b.minU);
    out.maxU = Math.max(out.maxU, b.maxU);
    out.minV = Math.min(out.minV, b.minV);
    out.maxV = Math.max(out.maxV, b.maxV);
  }
  return Number.isFinite(out.minU) ? out : { minU: 0, maxU: 0, minV: 0, maxV: 0 };
}

// ---------------------------------------------------------------------------
// body builders
// ---------------------------------------------------------------------------

function buildExtrudedBody(part: ScenePart, view: ProjectionView, mirror: boolean, rot: Mat3): ProjectedBody {
  const contour = sampleShapeContour(part.shape, part.params);
  const profile = resolveSideProfile(part.params);
  const levels: Array<{ z: number; s: number }> = [
    { z: profile.front, s: profileScaleAt(profile, profile.front) },
    { z: 0, s: 1 },
    { z: -profile.back, s: profileScaleAt(profile, -profile.back) },
  ];

  const ringsWorld = levels.map((lv) =>
    contour.map((p) => transformPoint(part.transform, [p[0] * lv.s, p[1] * lv.s, lv.z], rot)),
  );
  const rings = ringsWorld.map((ring) => ring.map((p) => projectWorld(view, p, mirror)));

  const pieces: Vec2[][] = [];
  const seen = new Set<string>();
  const addPiece = (poly: Vec2[]): void => {
    const area = Math.abs(signedArea(poly));
    if (poly.length < 3 || area < 1e-7) return;
    const ccw = toCcw(poly);
    const key = polyKey(ccw);
    if (seen.has(key)) return;
    seen.add(key);
    pieces.push(ccw);
  };
  for (const ring of rings) addPiece(ring);

  let sweptArea = 0;
  const n = contour.length;
  for (let r = 0; r < 2; r++) {
    const a = rings[r];
    const b = rings[r + 1];
    if (!a || !b) continue;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a0 = a[i];
      const a1 = a[j];
      const b0 = b[i];
      const b1 = b[j];
      if (!a0 || !a1 || !b0 || !b1) continue;
      const quad: Vec2[] = [a0, a1, b1, b0];
      const area = Math.abs(signedArea(quad));
      sweptArea += area;
      // A quad is a plane polygon in 3D → its projection is convex-or-bowtie-free enough for
      // even-odd tests; skip degenerate slivers.
      if (area > 1e-6) addPiece(quad);
    }
  }

  const ringCcw = rings.map((r) => toCcw(r.slice()));
  const largestRing = ringCcw.reduce<Vec2[]>(
    (best, r) => (Math.abs(signedArea(r)) > Math.abs(signedArea(best)) ? r : best),
    ringCcw[1] ?? [],
  );
  const aligned = sweptArea < 1e-4 * Math.max(1, Math.abs(signedArea(largestRing)));
  const allPoints: Vec2[] = [];
  for (const r of rings) for (const p of r) allPoints.push(p);
  const outline = aligned && largestRing.length >= 3 ? largestRing : convexHull(allPoints);

  return { outline, rings: ringCcw, pieces, spine: null, spineRadii: [] };
}

/** Sphere-swept tube: hull of neighbouring projected spheres → exact projection of the sweep. */
function buildTubeBody(
  part: ScenePart,
  view: ProjectionView,
  mirror: boolean,
  rot: Mat3,
  spine: readonly Vec3[],
  radii: readonly number[],
): ProjectedBody {
  const scale = part.transform.scale;
  const ellipses: Vec2[][] = [];
  const centres: Vec2[] = [];
  const projRadii: number[] = [];
  for (let i = 0; i < spine.length; i++) {
    const p = spine[i];
    const r = radii[i] ?? radii[radii.length - 1] ?? 1;
    if (!p) continue;
    const centre = projectWorld(view, transformPoint(part.transform, p, rot), mirror);
    const m = sphereMap(rot, scale, r, r, r);
    const poly = ellipseOutline(centre, m, view, mirror);
    ellipses.push(poly);
    centres.push(centre);
    let rMax = 0;
    for (const q of poly) rMax = Math.max(rMax, Math.hypot(q[0] - centre[0], q[1] - centre[1]));
    projRadii.push(rMax);
  }

  const pieces: Vec2[][] = [];
  if (ellipses.length === 1) {
    const only = ellipses[0];
    if (only) pieces.push(toCcw(only.slice()));
  }
  for (let i = 0; i + 1 < ellipses.length; i++) {
    const a = ellipses[i];
    const b = ellipses[i + 1];
    if (!a || !b) continue;
    const hull = convexHull(a.concat(b));
    if (hull.length >= 3) pieces.push(hull);
  }
  const all: Vec2[] = [];
  for (const e of ellipses) for (const p of e) all.push(p);
  return { outline: convexHull(all), rings: [], pieces, spine: centres, spineRadii: projRadii };
}

function buildEyesBody(part: ScenePart, view: ProjectionView, mirror: boolean, rot: Mat3): ProjectedBody {
  const g = resolveEyeGeometry(part.params);
  const m = sphereMap(rot, part.transform.scale, g.radius, g.radius, g.depth);
  const rings: Vec2[][] = [];
  for (const side of [-1, 1]) {
    const centre = projectWorld(
      view,
      transformPoint(part.transform, [side * g.spacing * 0.5, 0, g.centreZ], rot),
      mirror,
    );
    rings.push(toCcw(ellipseOutline(centre, m, view, mirror)));
  }
  const all: Vec2[] = [];
  for (const r of rings) for (const p of r) all.push(p);
  return { outline: convexHull(all), rings, pieces: rings.map((r) => r.slice()), spine: null, spineRadii: [] };
}

/** Max mesh vertices sampled into the 2D hull (keeps projection O(1) for multi-MB meshes). */
const MAX_HULL_SAMPLES = 3000;

/**
 * Imported mesh silhouette: convex hull of the (sub-sampled) mesh vertices pushed through the
 * part transform, or of the local bounding-box corners until the asset geometry is available.
 */
function buildImportedBody(
  part: ScenePart,
  view: ProjectionView,
  mirror: boolean,
  rot: Mat3,
  geometry: MeshGeometryRegistry | undefined,
): ProjectedBody {
  const points: Vec2[] = [];
  const assetId = part.params.assetId;
  const positions = assetId === undefined ? undefined : geometry?.get(assetId)?.positions;
  if (positions && positions.length >= 3) {
    const count = Math.floor(positions.length / 3);
    const stride = Math.max(1, Math.ceil(count / MAX_HULL_SAMPLES));
    for (let i = 0; i < count; i += stride) {
      const local: Vec3 = [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0];
      points.push(projectWorld(view, transformPoint(part.transform, local, rot), mirror));
    }
  } else {
    const box = importedMeshLocalBox(part.params);
    for (const x of [box.min[0], box.max[0]]) {
      for (const y of [box.min[1], box.max[1]]) {
        for (const z of [box.min[2], box.max[2]]) {
          points.push(projectWorld(view, transformPoint(part.transform, [x, y, z], rot), mirror));
        }
      }
    }
  }
  const hull = convexHull(points);
  return { outline: hull, rings: [], pieces: hull.length >= 3 ? [hull] : [], spine: null, spineRadii: [] };
}

function buildBody(
  part: ScenePart,
  view: ProjectionView,
  mirror: boolean,
  geometry?: MeshGeometryRegistry,
): ProjectedBody {
  const rot = rotationMatrixOf(part.transform);
  switch (part.shape) {
    case 'importedMesh':
    case 'sculptedMesh':
      return buildImportedBody(part, view, mirror, rot, geometry);
    case 'limb':
    case 'pipe': {
      const params = part.shape === 'pipe' ? pipeAsLimbParams(part.params) : part.params;
      const spine = (params.spine ?? []).map((p): Vec3 => [p[0], p[1], p[2]]);
      const { r0, r1 } = limbRadii(params);
      return buildTubeBody(part, view, mirror, rot, spine, limbPointRadii(spine, r0, r1));
    }
    case 'smile': {
      const arc = sampleSmileArc(part.params);
      const r = smileRadius(part.params);
      return buildTubeBody(part, view, mirror, rot, arc, arc.map(() => r));
    }
    case 'eyes':
      return buildEyesBody(part, view, mirror, rot);
    default:
      return buildExtrudedBody(part, view, mirror, rot);
  }
}

// ---------------------------------------------------------------------------
// handles
// ---------------------------------------------------------------------------

/**
 * Tight local box for handle placement: extruded kinds hug their silhouette contour (the SDF
 * bounds add conservative bevel padding); round 3D kinds already have exact boxes.
 */
function tightLocalBox(part: ScenePart): ReturnType<typeof computeLocalBox> {
  if (
    part.shape === 'limb' ||
    part.shape === 'pipe' ||
    part.shape === 'eyes' ||
    part.shape === 'smile' ||
    part.shape === 'importedMesh' ||
    part.shape === 'sculptedMesh'
  ) {
    return computeLocalBox(part);
  }
  const contour = sampleShapeContour(part.shape, part.params);
  if (contour.length === 0) return computeLocalBox(part);
  const b = boundsOfPoints(contour);
  const profile = resolveSideProfile(part.params);
  const flare = Math.max(
    1,
    profileScaleAt(profile, profile.front),
    profileScaleAt(profile, -profile.back),
  );
  return {
    min: [Math.min(b.minX, b.minX * flare), Math.min(b.minY, b.minY * flare), -profile.back],
    max: [Math.max(b.maxX, b.maxX * flare), Math.max(b.maxY, b.maxY * flare), profile.front],
  };
}

function buildHandles(part: ScenePart, view: ProjectionView): ProjectedHandles {
  const t = part.transform;
  const rot = rotationMatrixOf(t);
  const box = tightLocalBox(part);
  const cx = (box.min[0] + box.max[0]) * 0.5;
  const cy = (box.min[1] + box.max[1]) * 0.5;
  const cz = (box.min[2] + box.max[2]) * 0.5;
  const proj = (local: Vec3): Vec2 => projectWorld(view, transformPoint(t, local, rot), false);

  const localAt = (h: number, v: number): Vec3 => (view === 'front' ? [h, v, cz] : [cx, v, h]);
  const hMin = view === 'front' ? box.min[0] : box.min[2];
  const hMax = view === 'front' ? box.max[0] : box.max[2];
  const ll = proj(localAt(hMin, box.min[1]));
  const lr = proj(localAt(hMax, box.min[1]));
  const ur = proj(localAt(hMax, box.max[1]));
  const ul = proj(localAt(hMin, box.max[1]));

  const dirOf = (local: Vec3): Vec2 => {
    const w = transformDirection(t, local, rot);
    const p = projectWorld(view, w, false);
    const l = Math.hypot(p[0], p[1]);
    return l > 1e-9 ? [p[0] / l, p[1] / l] : [0, 0];
  };
  const axisU = dirOf(view === 'front' ? [1, 0, 0] : [0, 0, 1]);
  const axisV = dirOf([0, 1, 0]);

  const topMid: Vec2 = [(ul[0] + ur[0]) * 0.5, (ul[1] + ur[1]) * 0.5];
  const up: Vec2 = axisV[0] === 0 && axisV[1] === 0 ? [0, 1] : axisV;
  const rotation: Vec2 = [
    topMid[0] + up[0] * ROTATION_HANDLE_OFFSET_MM,
    topMid[1] + up[1] * ROTATION_HANDLE_OFFSET_MM,
  ];

  const center = proj([cx, cy, cz]);
  const base: ProjectedHandles = {
    center,
    corners: [ll, lr, ur, ul],
    rotation,
    axisU,
    axisV,
    frontThickness: null,
    backThickness: null,
    zOffset: null,
    frontTaper: null,
    backTaper: null,
  };
  if (view === 'front') return base;

  const extruded =
    part.shape !== 'limb' &&
    part.shape !== 'pipe' &&
    part.shape !== 'eyes' &&
    part.shape !== 'smile' &&
    part.shape !== 'importedMesh' &&
    part.shape !== 'sculptedMesh';
  let frontTaper: Vec2 | null = null;
  let backTaper: Vec2 | null = null;
  if (extruded) {
    const profile = resolveSideProfile(part.params);
    const sF = profileScaleAt(profile, profile.front);
    const sB = profileScaleAt(profile, -profile.back);
    // Taper handles ride the top edge of the silhouette at each face (mid-plane top × scale).
    const contour = sampleShapeContour(part.shape, part.params);
    const topY = contour.length > 0 ? boundsOfPoints(contour).maxY : box.max[1];
    frontTaper = proj([cx, topY * sF, box.max[2]]);
    backTaper = proj([cx, topY * sB, box.min[2]]);
  }
  return {
    ...base,
    frontThickness: proj([cx, cy, box.max[2]]),
    backThickness: proj([cx, cy, box.min[2]]),
    zOffset: proj([cx, box.min[1], cz]),
    frontTaper,
    backTaper,
  };
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

const projectionCache = new WeakMap<ScenePart, Map<ProjectionView, ProjectedPart>>();

/**
 * Projects one part onto the Front or Side view. Results are memoised per immutable
 * `ScenePart` object (the document compiler keeps that identity stable for untouched parts).
 */
export function projectPart(
  part: ScenePart,
  view: ProjectionView,
  geometry?: MeshGeometryRegistry,
): ProjectedPart {
  // An imported mesh without its asset yet falls back to a box hull; never memoise that, so the
  // real silhouette appears the moment the asset registers.
  const assetReady =
    !isMeshAssetShape(part.shape) ||
    (part.params.assetId !== undefined && geometry?.has(part.params.assetId) === true);
  let perView = projectionCache.get(part);
  const cached = assetReady ? perView?.get(view) : undefined;
  if (cached) return cached;

  const bodies: ProjectedBody[] = [buildBody(part, view, false, geometry)];
  // Mirroring flips world X, which is invisible in the Side (ZY) projection.
  if (part.mirrorX && view === 'front') bodies.push(buildBody(part, view, true, geometry));

  const bounds = mergeBounds(bodies.map((b) => polygonsBounds(b.pieces.length > 0 ? b.pieces : [b.outline])));
  const projected: ProjectedPart = {
    partId: part.id,
    view,
    operation: part.operation,
    bodies,
    bounds,
    handles: buildHandles(part, view),
  };
  if (assetReady) {
    if (!perView) {
      perView = new Map();
      projectionCache.set(part, perView);
    }
    perView.set(view, projected);
  }
  return projected;
}

/** Spec-named alias of projectPart. */
export const projectPartTo2D = projectPart;

export function projectParts(
  parts: readonly ScenePart[],
  view: ProjectionView,
  geometry?: MeshGeometryRegistry,
): ProjectedPart[] {
  return parts.map((p) => projectPart(p, view, geometry));
}

/**
 * Pure 2D hit test in view space (mm). Inside any silhouette piece → hit. With `slopMm > 0`,
 * also hits within that distance of the outline (filled shapes) or of the centreline
 * (limbs / smiles), so thin strokes stay easy to tap.
 */
export function hitTestProjectedPart(
  part: ProjectedPart,
  u: number,
  v: number,
  slopMm: number = 0,
): boolean {
  const b = part.bounds;
  if (u < b.minU - slopMm || u > b.maxU + slopMm || v < b.minV - slopMm || v > b.maxV + slopMm) {
    return false;
  }
  for (const body of part.bodies) {
    for (const piece of body.pieces) {
      if (pointInPolygon(u, v, piece)) return true;
    }
  }
  if (slopMm > 0) {
    for (const body of part.bodies) {
      if (body.spine && distanceToPolyline(u, v, body.spine) <= slopMm) return true;
      for (const piece of body.pieces) {
        if (piece.length < 2) continue;
        if (distanceToPolyline(u, v, piece.concat(piece.slice(0, 1))) <= slopMm) return true;
      }
    }
  }
  return false;
}

/**
 * Index of the projected body (0 = primary, 1 = mirror twin) containing (u, v), or -1.
 * Lets editors know which twin the user grabbed so mirrored drags flip correctly.
 */
export function hitTestProjectedBody(
  part: ProjectedPart,
  u: number,
  v: number,
  slopMm: number = 0,
): number {
  for (let i = 0; i < part.bodies.length; i++) {
    const body = part.bodies[i];
    if (!body) continue;
    for (const piece of body.pieces) {
      if (pointInPolygon(u, v, piece)) return i;
    }
  }
  if (slopMm > 0) {
    for (let i = 0; i < part.bodies.length; i++) {
      const body = part.bodies[i];
      if (!body) continue;
      if (body.spine && distanceToPolyline(u, v, body.spine) <= slopMm) return i;
      for (const piece of body.pieces) {
        if (piece.length < 2) continue;
        if (distanceToPolyline(u, v, piece.concat(piece.slice(0, 1))) <= slopMm) return i;
      }
    }
  }
  return -1;
}

/**
 * Topmost hit among projected parts (later parts draw on top). Exact interior hits win over
 * slop-only hits. Returns the immutable `partId`, or `null`.
 */
export function hitTestProjectedParts(
  parts: readonly ProjectedPart[],
  u: number,
  v: number,
  slopMm: number = 0,
): string | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p && hitTestProjectedPart(p, u, v, 0)) return p.partId;
  }
  if (slopMm > 0) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p && hitTestProjectedPart(p, u, v, slopMm)) return p.partId;
    }
  }
  return null;
}

/** World point → view coordinates (handy for UI code placing guides). */
export function projectPointToView(view: ProjectionView, world: Vec3): Vec2 {
  return projectWorld(view, world, false);
}

// ---------------------------------------------------------------------------
// Document-aware projection (inherited group transforms / visibility / mirroring)
// ---------------------------------------------------------------------------

interface DocumentProjectionCache {
  readonly groups: readonly PartGroup[];
  readonly transform: PartTransform;
  readonly mirrored: boolean;
  readonly views: Map<ProjectionView, ProjectedPart>;
}

const documentProjectionCache = new WeakMap<DocumentPart, DocumentProjectionCache>();

function projectDocumentPartCached(
  doc: ClayDocument,
  part: DocumentPart,
  transform: PartTransform,
  mirrored: boolean,
  view: ProjectionView,
  geometry?: MeshGeometryRegistry,
): ProjectedPart {
  // Imported meshes whose asset is still loading are never memoised (see `projectPart`).
  if (
    isMeshAssetShape(part.shape) &&
    !(part.params.assetId !== undefined && geometry?.has(part.params.assetId) === true)
  ) {
    return projectPart({ ...part, transform, mirrorX: mirrored }, view, geometry);
  }
  const cached = documentProjectionCache.get(part);
  if (
    cached &&
    cached.groups === doc.groups &&
    cached.transform === transform &&
    cached.mirrored === mirrored
  ) {
    const hit = cached.views.get(view);
    if (hit) return hit;
  }

  const scene: ScenePart = { ...part, transform, mirrorX: mirrored };
  const projected = projectPart(scene, view, geometry);
  if (
    cached &&
    cached.groups === doc.groups &&
    cached.transform === transform &&
    cached.mirrored === mirrored
  ) {
    cached.views.set(view, projected);
  } else {
    documentProjectionCache.set(part, {
      groups: doc.groups,
      transform,
      mirrored,
      views: new Map([[view, projected]]),
    });
  }
  return projected;
}

/**
 * Projects one document part with its inherited group transform / mirror baked in, and returns
 * `null` when an ancestor group (or the part itself) is hidden.
 */
export function projectDocumentPart(
  doc: ClayDocument,
  partId: string,
  view: ProjectionView,
  geometry?: MeshGeometryRegistry,
): ProjectedPart | null {
  const part = doc.parts.find((p) => p.id === partId);
  if (!part || !isEffectivelyVisible(doc, part.id)) return null;
  const transform = getEffectiveTransform(doc, part.id) ?? part.transform;
  return projectDocumentPartCached(
    doc,
    part,
    transform,
    isEffectivelyMirrored(doc, part.id),
    view,
    geometry,
  );
}

/** Every visible document part projected onto `view` in document order. */
export function projectDocumentParts(
  doc: ClayDocument,
  view: ProjectionView,
  geometry?: MeshGeometryRegistry,
): ProjectedPart[] {
  const out: ProjectedPart[] = [];
  for (const part of doc.parts) {
    if (!isEffectivelyVisible(doc, part.id)) continue;
    const transform = getEffectiveTransform(doc, part.id) ?? part.transform;
    out.push(
      projectDocumentPartCached(
        doc,
        part,
        transform,
        isEffectivelyMirrored(doc, part.id),
        view,
        geometry,
      ),
    );
  }
  return out;
}

