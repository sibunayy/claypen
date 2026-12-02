// 2D sketch camera: world millimetres (Y up) ↔ screen CSS pixels (Y down).
// `pan` is the world point shown at the centre of the CLEAR area (the pane minus the chrome
// that floats over it, as measured by `measurePaneInsets`). Pure; no DOM access.

import type { Vec2 } from '../core/geometry/transforms';

export const PLATE_MM = 100;
export const MIN_ZOOM = 1.2;
export const MAX_ZOOM = 64;

/** World extent shown by `fitPlate`: plate width × build height, with a little floor headroom. */
const FIT_HALF_WIDTH = PLATE_MM / 2;
const FIT_MIN_V = -6;
const FIT_MAX_V = PLATE_MM + 6;
const FIT_MARGIN_PX = 28;

export interface ClearInsets {
  top: number;
  right: number;
  left: number;
  bottom: number;
}

export interface SketchCamera {
  /** Pixels per millimetre. */
  readonly zoom: number;
  /** World (u, v) in mm at the centre of the clear area. */
  readonly panU: number;
  readonly panV: number;
  /** Pane size in CSS px. */
  readonly width: number;
  readonly height: number;
  readonly insets: ClearInsets;
}

export function createCamera(): SketchCamera {
  return {
    zoom: 5,
    panU: 0,
    panV: PLATE_MM / 2,
    width: 800,
    height: 600,
    insets: { top: 0, right: 0, left: 0, bottom: 0 },
  };
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** Clear rectangle in CSS px. */
export function clearRect(cam: SketchCamera): { x: number; y: number; w: number; h: number } {
  const x = cam.insets.left;
  const y = cam.insets.top;
  const w = Math.max(40, cam.width - cam.insets.left - cam.insets.right);
  const h = Math.max(40, cam.height - cam.insets.top - cam.insets.bottom);
  return { x, y, w, h };
}

export function clearCentre(cam: SketchCamera): Vec2 {
  const r = clearRect(cam);
  return [r.x + r.w / 2, r.y + r.h / 2];
}

export function withViewport(
  cam: SketchCamera,
  width: number,
  height: number,
  insets: ClearInsets,
): SketchCamera {
  return { ...cam, width, height, insets };
}

/** Fits the 100 mm plate / build height inside the clear area and centres it there. */
export function fitPlate(cam: SketchCamera): SketchCamera {
  const r = clearRect(cam);
  const zx = (r.w - FIT_MARGIN_PX * 2) / (FIT_HALF_WIDTH * 2);
  const zy = (r.h - FIT_MARGIN_PX * 2) / (FIT_MAX_V - FIT_MIN_V);
  return {
    ...cam,
    zoom: clampZoom(Math.min(zx, zy)),
    panU: 0,
    panV: (FIT_MIN_V + FIT_MAX_V) / 2,
  };
}

export function worldToScreen(cam: SketchCamera, u: number, v: number): Vec2 {
  const [cx, cy] = clearCentre(cam);
  return [cx + (u - cam.panU) * cam.zoom, cy - (v - cam.panV) * cam.zoom];
}

export function screenToWorld(cam: SketchCamera, sx: number, sy: number): Vec2 {
  const [cx, cy] = clearCentre(cam);
  return [cam.panU + (sx - cx) / cam.zoom, cam.panV - (sy - cy) / cam.zoom];
}

/** Pans by a screen-space drag delta. */
export function panByScreen(cam: SketchCamera, dx: number, dy: number): SketchCamera {
  return { ...cam, panU: cam.panU - dx / cam.zoom, panV: cam.panV + dy / cam.zoom };
}

/** Zooms by `factor` keeping the world point under screen (sx, sy) fixed. */
export function zoomAbout(cam: SketchCamera, sx: number, sy: number, factor: number): SketchCamera {
  const zoom = clampZoom(cam.zoom * factor);
  if (zoom === cam.zoom) return cam;
  const [u, v] = screenToWorld(cam, sx, sy);
  const next: SketchCamera = { ...cam, zoom };
  const [cx, cy] = clearCentre(next);
  return { ...next, panU: u - (sx - cx) / zoom, panV: v + (sy - cy) / zoom };
}

/** Two-finger transform: pan by the centroid move and zoom by the pinch ratio, anchored at the centroid. */
export function pinchPan(
  cam: SketchCamera,
  prevCentre: Vec2,
  centre: Vec2,
  ratio: number,
): SketchCamera {
  const zoomed = zoomAbout(cam, prevCentre[0], prevCentre[1], ratio);
  return panByScreen(zoomed, centre[0] - prevCentre[0], centre[1] - prevCentre[1]);
}

/** A "nice" dot-grid step in mm so dots stay ≥ ~18 px apart at any zoom. */
export function gridStepMm(zoom: number): number {
  const steps = [1, 2, 5, 10, 20, 50];
  for (const s of steps) if (s * zoom >= 18) return s;
  return 100;
}
