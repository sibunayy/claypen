// High-level stroke → clay-ready geometry pipelines (freehand contour, limb spine).
// Zero imports from three, react, or DOM APIs.

import { cleanupContour, type CleanupOptions, type CleanupResult } from './polygonCleanup';
import {
  catmullRom2D,
  catmullRom3D,
  closeStroke,
  resampleBySpacing2D,
  resampleBySpacing3D,
  shouldAutoClose,
  simplifyDouglasPeucker,
} from './spline';
import type { Vec2, Vec3 } from './transforms';

export interface FreehandOptions {
  /** Auto-close when the pen lifts within this distance of the start (mm). Default 8. */
  closeThresholdMm?: number;
  /** Always close on release (even when the end is far from the start). Default true. */
  forceClose?: boolean;
  /** Douglas-Peucker tolerance for the raw stroke (mm). Default 0.4. */
  simplifyToleranceMm?: number;
  /** Output point spacing after smoothing (mm). Default 1.2. */
  spacingMm?: number;
  cleanup?: CleanupOptions;
}

export interface FreehandResult {
  /** Valid simple CCW polygon in mm. */
  contour: Vec2[];
  autoClosed: boolean;
  cleanup: CleanupResult;
}

/**
 * Raw pointer samples → smooth, valid, simple CCW contour:
 * Douglas-Peucker → centripetal Catmull-Rom ring → uniform arc-length resample → cleanup.
 */
export function buildFreehandContour(raw: readonly Vec2[], options: FreehandOptions = {}): FreehandResult {
  const forceClose = options.forceClose ?? true;
  const autoClosed = shouldAutoClose(raw, {
    thresholdMm: options.closeThresholdMm ?? 8,
    force: forceClose,
  });
  const simplified = simplifyDouglasPeucker(raw, options.simplifyToleranceMm ?? 0.4);
  const ring = closeStroke(simplified, 0.05);
  const smooth = ring.length >= 3 ? catmullRom2D(ring, 6, true) : ring;
  const spaced = smooth.length >= 3 ? resampleBySpacing2D(smooth, options.spacingMm ?? 1.2, true) : smooth;
  const cleanup = cleanupContour(spaced, options.cleanup);
  return { contour: cleanup.contour, autoClosed, cleanup };
}

export interface SpineOptions {
  /** Douglas-Peucker tolerance (mm). Default 0.6. */
  simplifyToleranceMm?: number;
  /** Output point spacing (mm). Default 2.5. */
  spacingMm?: number;
  /** Z depth assigned to 2D strokes (mm). Default 0. */
  z?: number;
}

/** Raw limb stroke → smooth, uniformly spaced 3D spine (open). */
export function buildLimbSpine(raw: readonly (Vec2 | Vec3)[], options: SpineOptions = {}): Vec3[] {
  const z = options.z ?? 0;
  const pts: Vec3[] = raw.map((p) => {
    const arr: readonly number[] = p;
    return [arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? z];
  });
  if (pts.length < 2) return pts;
  const simplified = simplifyDouglasPeucker(pts, options.simplifyToleranceMm ?? 0.6);
  const smooth = simplified.length >= 3 ? catmullRom3D(simplified, 8, false) : simplified;
  return resampleBySpacing3D(smooth, options.spacingMm ?? 2.5, false);
}
