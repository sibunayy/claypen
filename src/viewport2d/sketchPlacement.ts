// Builds new parts from sketch gestures (tap / drag / stroke). Pure: no DOM, no stores.

import {
  nextPartId,
  nextPartName,
  hugSmileToSurface,
  computeEyePairZ,
} from '../core/document/document';
import {
  createEyesPart,
  createFreehandPart,
  createLimbPart,
  createShapePart,
  createSmilePart,
  SHAPE_LABELS,
} from '../core/document/factories';
import type { ClayDocument, DocumentPart } from '../core/document/types';
import { buildFreehandContour, buildLimbSpine } from '../core/geometry/freehand';
import { polylineLength } from '../core/geometry/polygonMath';
import { recentreContour } from '../core/geometry/reshape';
import type { Vec2, Vec3 } from '../core/geometry/transforms';
import type { ScenePart } from '../core/sdf/types';
import type { ToolOptions } from '../store/documentStore';

/** Default radius (mm) for a tapped shape. */
export const DEFAULT_SHAPE_SIZE_MM = 14;
/** Strokes shorter than this (mm) are treated as taps and ignored by draw / limb. */
export const MIN_STROKE_MM = 6;
/** Auto-close ring radius around the stroke start (mm). */
export const AUTO_CLOSE_MM = 8;
const SYMMETRY_SNAP_MM = 3;

export function snapToSymmetry(x: number): number {
  return Math.abs(x) <= SYMMETRY_SNAP_MM ? 0 : x;
}

/** Shape sized by dragging from its centre; a tap uses the default size. */
export function placeShape(
  doc: ClayDocument,
  centre: Vec2,
  dragTo: Vec2 | null,
  options: ToolOptions,
): DocumentPart {
  const kind = options.shapeKind;
  const size =
    dragTo === null
      ? DEFAULT_SHAPE_SIZE_MM
      : Math.min(48, Math.max(4, Math.hypot(dragTo[0] - centre[0], dragTo[1] - centre[1])));
  return createShapePart(
    kind,
    {
      id: nextPartId(doc, kind),
      name: nextPartName(doc, SHAPE_LABELS[kind]),
      position: [centre[0], centre[1], 0],
      colour: options.activeColour,
    },
    { size, starPoints: options.starPoints, starInnerRatio: options.starInnerRatio },
  );
}

/** Paired eyes that hug the body's front surface (tap = default spacing; drag sets spacing). */
export function placeEyes(
  doc: ClayDocument,
  scene: readonly ScenePart[],
  centre: Vec2,
  dragTo: Vec2 | null,
  options: ToolOptions,
): DocumentPart {
  const x = snapToSymmetry(centre[0]);
  const spacing =
    dragTo === null
      ? options.eyeSpacing
      : Math.min(44, Math.max(8, Math.abs(dragTo[0] - centre[0]) * 2));
  const z = computeEyePairZ(scene, x, centre[1], spacing) ?? 0;
  return createEyesPart({
    id: nextPartId(doc, 'eyes'),
    name: nextPartName(doc, 'Eyes'),
    position: [x, centre[1], z],
    eyeSpacing: spacing,
    eyeRadius: options.eyeRadius,
    eyeInset: options.eyeInset,
    pupilColour: options.pupilColour,
  });
}

/** Curved smile: tap = default width centred on the tap; drag defines start → end with a gentle bend. */
export function placeSmile(
  doc: ClayDocument,
  scene: readonly ScenePart[],
  from: Vec2,
  dragTo: Vec2 | null,
  options: ToolOptions,
): DocumentPart {
  let start: Vec3;
  let end: Vec3;
  let control: Vec3;
  const len = dragTo ? Math.hypot(dragTo[0] - from[0], dragTo[1] - from[1]) : 0;
  if (dragTo && len >= 6) {
    const dx = dragTo[0] - from[0];
    const dy = dragTo[1] - from[1];
    let nx = -dy / len;
    let ny = dx / len;
    if (ny > 0) {
      nx = -nx;
      ny = -ny; // always bow downward so it reads as a smile
    }
    start = [from[0], from[1], 0];
    end = [dragTo[0], dragTo[1], 0];
    control = [(from[0] + dragTo[0]) / 2 + nx * len * 0.42, (from[1] + dragTo[1]) / 2 + ny * len * 0.42, 0];
  } else {
    const x = snapToSymmetry(from[0]);
    start = [x - 9, from[1] + 2.5, 0];
    end = [x + 9, from[1] + 2.5, 0];
    control = [x, from[1] - 6.5, 0];
  }
  const fit = hugSmileToSurface(scene, start, control, end);
  return createSmilePart({
    id: nextPartId(doc, 'smile'),
    name: nextPartName(doc, 'Smile'),
    smileStart: fit.start,
    smileControl: fit.control,
    smileEnd: fit.end,
    smileMode: options.smileMode,
    colour: options.activeColour,
  });
}

/** Raw freehand stroke → smooth, auto-closed, cleaned `freehand` part centred on its own origin. */
export function freehandFromStroke(
  doc: ClayDocument,
  raw: readonly Vec2[],
  options: ToolOptions,
): DocumentPart | null {
  if (raw.length < 3 || polylineLength(raw) < MIN_STROKE_MM) return null;
  const built = buildFreehandContour(raw, { closeThresholdMm: AUTO_CLOSE_MM, forceClose: true });
  const { contour, centre } = recentreContour(built.contour);
  return createFreehandPart(contour, {
    id: nextPartId(doc, 'freehand'),
    name: nextPartName(doc, 'Freehand'),
    position: [centre[0], centre[1], 0],
    colour: options.activeColour,
  });
}

/** Raw spine stroke → smooth tapered `limb` centred on its own origin. */
export function limbFromStroke(
  doc: ClayDocument,
  raw: readonly Vec2[],
  options: ToolOptions,
): DocumentPart | null {
  if (raw.length < 2 || polylineLength(raw) < MIN_STROKE_MM * 1.5) return null;
  const spine = buildLimbSpine(raw, { z: 0 });
  if (spine.length < 2) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of spine) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const centred = spine.map((p): Vec3 => [p[0] - cx, p[1] - cy, p[2]]);
  return createLimbPart(centred, {
    id: nextPartId(doc, 'limb'),
    name: nextPartName(doc, 'Limb'),
    position: [cx, cy, 0],
    startThickness: options.limbStartThickness,
    endThickness: options.limbEndThickness,
    roundCaps: options.limbRoundCaps,
    colour: options.activeColour,
  });
}
