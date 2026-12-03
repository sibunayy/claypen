// On-canvas handles for the selected part: where they are, what grabbing them does.
// Pure maths (no DOM) so every gesture is unit-testable. Units: mm in view space (u, v).

import type { PartPatch } from '../core/document/types';
import { moveVertexWithFalloff, edgeMidpoints } from '../core/geometry/reshape';
import { boundsOfPoints } from '../core/geometry/polygonMath';
import { inverseTransformPoint, transformPoint, type Vec2, type Vec3 } from '../core/geometry/transforms';
import {
  projectPointToView,
  type ProjectedPart,
  type ProjectionView,
} from '../core/projection/project2d';
import { sampleShapeContour } from '../core/sdf/contour';
import { MAX_TAPER, profileScaleAt, resolveSideProfile } from '../core/sdf/primitives';
import type { ScenePart } from '../core/sdf/types';
import type { Tool2DId } from '../store/uiStore';

export type HandleKind =
  | 'corner'
  | 'rotate'
  | 'frontThickness'
  | 'backThickness'
  | 'zOffset'
  | 'frontTaper'
  | 'backTaper'
  | 'vertex'
  | 'edgeMid'
  | 'smileStart'
  | 'smileControl'
  | 'smileEnd';

export interface HandleDesc {
  kind: HandleKind;
  /** Corner 0..3, vertex index, or edge index. */
  index: number;
  u: number;
  v: number;
  /** Visual radius in CSS px (also the base hit radius). */
  radiusPx: number;
}

/** Smallest drawn radius of a Reshape point (the touch hit reach adds the pointer slop on top). */
export const MIN_VERTEX_RADIUS_PX = 7;

const MIN_SCALE = 0.05;
const MAX_FACTOR = 30;
const THICKNESS_MIN = 0.5;
const THICKNESS_MAX = 80;
const ROTATE_SNAP_DEG = 15;
const ROTATE_SNAP_WINDOW_DEG = 2.5;

export function isNativeRound(part: ScenePart): boolean {
  return part.shape === 'limb' || part.shape === 'pipe' || part.shape === 'eyes' || part.shape === 'smile';
}

/** Handles available for `part` in the current view / tool, ordered by hit priority. */
export function buildHandles(
  part: ScenePart,
  projected: ProjectedPart,
  view: ProjectionView,
  tool: Tool2DId,
  zoom: number = 6,
): HandleDesc[] {
  const out: HandleDesc[] = [];
  const h = projected.handles;

  if (tool === 'reshape') {
    if (part.shape === 'freehand' && view === 'front' && part.params.contour) {
      const contour = part.params.contour;
      const t = part.transform;
      const world = contour.map((p) => transformPoint(t, [p[0], p[1], 0]));
      // Dense contours get smaller handles, and midpoints only appear when there is room.
      let spacing = Infinity;
      for (let i = 0; i < world.length; i++) {
        const a = world[i];
        const b = world[(i + 1) % world.length];
        if (a && b) spacing = Math.min(spacing, Math.hypot(b[0] - a[0], b[1] - a[1]) * zoom);
      }
      // Never smaller than 7 px: a fingertip must be able to find and grab a point on iPad.
      const vertexRadius = Math.max(MIN_VERTEX_RADIUS_PX, Math.min(9, spacing * 0.42));
      for (let i = 0; i < world.length; i++) {
        const w = world[i];
        if (!w) continue;
        const [u, v] = projectPointToView(view, w);
        out.push({ kind: 'vertex', index: i, u, v, radiusPx: vertexRadius });
      }
      if (spacing < 15) return out;
      const mids = edgeMidpoints(contour);
      for (let i = 0; i < mids.length; i++) {
        const m = mids[i];
        if (!m) continue;
        const [u, v] = projectPointToView(view, transformPoint(t, [m[0], m[1], 0]));
        out.push({ kind: 'edgeMid', index: i, u, v, radiusPx: 5 });
      }
    }
    return out;
  }

  if (part.shape === 'smile') {
    if (view === 'front') {
      const p = part.params;
      const pts: Array<[HandleKind, readonly [number, number, number] | undefined]> = [
        ['smileStart', p.smileStart],
        ['smileControl', p.smileControl],
        ['smileEnd', p.smileEnd],
      ];
      for (const [kind, local] of pts) {
        if (!local) continue;
        const [u, v] = projectPointToView(view, transformPoint(part.transform, local));
        out.push({ kind, index: 0, u, v, radiusPx: 9 });
      }
    }
    return out;
  }

  out.push({ kind: 'rotate', index: 0, u: h.rotation[0], v: h.rotation[1], radiusPx: 9 });

  if (view === 'side') {
    const add = (kind: HandleKind, p: Vec2 | null): void => {
      if (p) out.push({ kind, index: 0, u: p[0], v: p[1], radiusPx: 8 });
    };
    add('frontThickness', h.frontThickness);
    add('backThickness', h.backThickness);
    add('frontTaper', h.frontTaper);
    add('backTaper', h.backTaper);
    add('zOffset', h.zOffset);
  }

  h.corners.forEach((c, i) => out.push({ kind: 'corner', index: i, u: c[0], v: c[1], radiusPx: 8 }));
  return out;
}

/** Nearest handle whose hit radius (visual + `slopPx`) contains the pointer. */
export function hitTestHandles(
  handles: readonly HandleDesc[],
  u: number,
  v: number,
  zoom: number,
  slopPx: number,
): HandleDesc | null {
  let best: HandleDesc | null = null;
  let bestScore = Infinity;
  for (const hd of handles) {
    const dPx = Math.hypot(hd.u - u, hd.v - v) * zoom;
    const reach = hd.radiusPx + slopPx;
    if (dPx <= reach && dPx < bestScore) {
      bestScore = dPx;
      best = hd;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Drags
// ---------------------------------------------------------------------------

export interface DragContext {
  handle: HandleDesc;
  /** Part as it was when the drag began. */
  part: ScenePart;
  projected: ProjectedPart;
  view: ProjectionView;
  /** Pointer in view space at drag start / now. */
  start: Vec2;
  pointer: Vec2;
  /** Soft-wire falloff (points each side) for contour reshaping. */
  falloff: number;
  /** Front surface lookup (smile handles hug the clay). */
  surfaceZ?: (x: number, y: number) => number | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapPi(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Magnetic 15° snapping: pulls within 2.5° of a multiple of 15°. */
export function snapAngle(rad: number): number {
  const step = (ROTATE_SNAP_DEG * Math.PI) / 180;
  const nearest = Math.round(rad / step) * step;
  return Math.abs(rad - nearest) <= (ROTATE_SNAP_WINDOW_DEG * Math.PI) / 180 ? nearest : rad;
}

/** Move the whole part by the pointer delta (mirror twin drags flip X in Front view). */
export function movePatch(
  part: ScenePart,
  view: ProjectionView,
  start: Vec2,
  pointer: Vec2,
  bodyIndex: number,
): PartPatch {
  const du = pointer[0] - start[0];
  const dv = pointer[1] - start[1];
  const p = part.transform.position;
  const position: [number, number, number] =
    view === 'front'
      ? [p[0] + (bodyIndex === 1 ? -du : du), p[1] + dv, p[2]]
      : [p[0], p[1] + dv, p[2] + du];
  return { transform: { ...part.transform, position } };
}

function cornerPatch(ctx: DragContext): PartPatch | null {
  const { part, projected, view, handle, pointer } = ctx;
  const corners = projected.handles.corners;
  const c = corners[handle.index];
  const a = corners[(handle.index + 2) % 4];
  if (!c || !a) return null;
  const dx = c[0] - a[0];
  const dy = c[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return null;
  const f = clamp(((pointer[0] - a[0]) * dx + (pointer[1] - a[1]) * dy) / len2, MIN_SCALE, MAX_FACTOR);

  const s = part.transform.scale;
  const p = part.transform.position;
  const floor = (n: number): number => Math.max(MIN_SCALE, n);
  if (view === 'front') {
    return {
      transform: {
        ...part.transform,
        scale: [floor(s[0] * f), floor(s[1] * f), s[2]],
        position: [a[0] + (p[0] - a[0]) * f, a[1] + (p[1] - a[1]) * f, p[2]],
      },
    };
  }
  return {
    transform: {
      ...part.transform,
      scale: [s[0], floor(s[1] * f), floor(s[2] * f)],
      position: [p[0], a[1] + (p[1] - a[1]) * f, a[0] + (p[2] - a[0]) * f],
    },
  };
}

function rotatePatch(ctx: DragContext): PartPatch {
  const { part, view, start, pointer } = ctx;
  const p = part.transform.position;
  const pivot: Vec2 = view === 'front' ? [p[0], p[1]] : [p[2], p[1]];
  const a0 = Math.atan2(start[1] - pivot[1], start[0] - pivot[0]);
  const a1 = Math.atan2(pointer[1] - pivot[1], pointer[0] - pivot[0]);
  const delta = wrapPi(a1 - a0);
  const r = part.transform.rotation;
  if (view === 'front') {
    return { transform: { ...part.transform, rotation: [r[0], r[1], snapAngle(r[2] + delta)] } };
  }
  // Rotating about +X turns clockwise in the (Z, Y) side view.
  return { transform: { ...part.transform, rotation: [snapAngle(r[0] - delta), r[1], r[2]] } };
}

function topOfSilhouette(part: ScenePart): number {
  const contour = sampleShapeContour(part.shape, part.params);
  return contour.length > 0 ? boundsOfPoints(contour).maxY : 0;
}

function withParams(part: ScenePart, patch: Partial<ScenePart['params']>): PartPatch {
  return { params: { ...part.params, ...patch } };
}

function thicknessPatch(ctx: DragContext, side: 'front' | 'back'): PartPatch | null {
  const { part, projected, start, pointer } = ctx;
  const axisU = projected.handles.axisU;
  const sz = Math.max(MIN_SCALE, part.transform.scale[2]);
  // Pointer movement along the part's own Z axis, in local millimetres.
  const along = ((pointer[0] - start[0]) * axisU[0] + (pointer[1] - start[1]) * axisU[1]) / sz;
  const profile = resolveSideProfile(part.params);
  if (side === 'front') {
    return withParams(part, {
      frontThickness: clamp(profile.front + along, THICKNESS_MIN, THICKNESS_MAX),
    });
  }
  return withParams(part, {
    backThickness: clamp(profile.back - along, THICKNESS_MIN, THICKNESS_MAX),
  });
}

function taperPatch(ctx: DragContext, side: 'front' | 'back'): PartPatch | null {
  const { part, pointer } = ctx;
  const topY = topOfSilhouette(part);
  if (topY < 1e-3) return null;
  const profile = resolveSideProfile(part.params);
  const zLocal = side === 'front' ? profile.front : -profile.back;
  // World X of the handle stays put; solve the local Y the pointer is asking for.
  const handleWorld = transformPoint(part.transform, [0, topY, zLocal]);
  const local = inverseTransformPoint(part.transform, [handleWorld[0], pointer[1], pointer[0]]);
  const scale = clamp(local[1] / topY, 1 - MAX_TAPER, 1 + MAX_TAPER);
  const taper = clamp(1 - scale, -MAX_TAPER, MAX_TAPER);
  return withParams(part, side === 'front' ? { frontTaper: taper } : { backTaper: taper });
}

function vertexPatch(ctx: DragContext): PartPatch | null {
  const { part, handle, pointer, falloff } = ctx;
  const contour = part.params.contour;
  const base = contour?.[handle.index];
  if (!contour || !base) return null;
  const zWorld = transformPoint(part.transform, [base[0], base[1], 0])[2];
  const local = inverseTransformPoint(part.transform, [pointer[0], pointer[1], zWorld]);
  const next = moveVertexWithFalloff(
    contour.map((c): Vec2 => [c[0], c[1]]),
    handle.index,
    [local[0], local[1]],
    falloff,
  );
  return withParams(part, { contour: next.map((c): [number, number] => [c[0], c[1]]) });
}

function smilePatch(ctx: DragContext): PartPatch | null {
  const { part, handle, pointer, surfaceZ } = ctx;
  const key =
    handle.kind === 'smileStart'
      ? 'smileStart'
      : handle.kind === 'smileControl'
        ? 'smileControl'
        : 'smileEnd';
  const current = part.params[key];
  if (!current) return null;
  const world0 = transformPoint(part.transform, current);
  const z = surfaceZ ? surfaceZ(pointer[0], pointer[1]) : null;
  const world: Vec3 = [pointer[0], pointer[1], z ?? world0[2]];
  const local = inverseTransformPoint(part.transform, world);
  return withParams(part, { [key]: [local[0], local[1], local[2]] });
}

/** Turns a handle drag into a part patch (always computed from the drag-start snapshot). */
export function applyHandleDrag(ctx: DragContext): PartPatch | null {
  switch (ctx.handle.kind) {
    case 'corner':
      return cornerPatch(ctx);
    case 'rotate':
      return rotatePatch(ctx);
    case 'frontThickness':
      return thicknessPatch(ctx, 'front');
    case 'backThickness':
      return thicknessPatch(ctx, 'back');
    case 'zOffset': {
      const p = ctx.part.transform.position;
      return {
        transform: {
          ...ctx.part.transform,
          position: [p[0], p[1], p[2] + (ctx.pointer[0] - ctx.start[0])],
        },
      };
    }
    case 'frontTaper':
      return taperPatch(ctx, 'front');
    case 'backTaper':
      return taperPatch(ctx, 'back');
    case 'vertex':
      return vertexPatch(ctx);
    case 'smileStart':
    case 'smileControl':
    case 'smileEnd':
      return smilePatch(ctx);
    case 'edgeMid':
      return null;
  }
}

/** Undo-history label for a drag of this handle. */
export function handleLabel(kind: HandleKind, partName: string): string {
  switch (kind) {
    case 'corner':
      return `Resize ${partName}`;
    case 'rotate':
      return `Rotate ${partName}`;
    case 'frontThickness':
    case 'backThickness':
      return `Thickness ${partName}`;
    case 'zOffset':
      return `Move ${partName}`;
    case 'frontTaper':
    case 'backTaper':
      return `Taper ${partName}`;
    case 'vertex':
    case 'edgeMid':
      return `Reshape ${partName}`;
    case 'smileStart':
    case 'smileControl':
    case 'smileEnd':
      return `Bend ${partName}`;
  }
}

/** Handy for rendering the taper guide: silhouette scale at a face. */
export function faceScale(part: ScenePart, side: 'front' | 'back'): number {
  const profile = resolveSideProfile(part.params);
  return profileScaleAt(profile, side === 'front' ? profile.front : -profile.back);
}
