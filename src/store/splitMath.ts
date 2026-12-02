export const MIN_PANE_PX = 220;
export const COMPACT_BREAKPOINT_PX = 700;
export const SPLIT_DETENTS = [1 / 3, 0.5, 2 / 3] as const;
export const DEFAULT_SPLIT_RATIO = 0.5;

export type Orientation = 'landscape' | 'portrait';
export type ViewMode = '2d' | 'split' | '3d';
export type InspectorTab = 'inspector' | 'layers';
export type ThemePreference = 'system' | 'light' | 'dark';
export type BottomSheetSnap = 'closed' | 'half' | 'full';

export interface LayoutInfo {
  orientation: Orientation;
  compact: boolean;
}

export function resolveLayoutMode(width: number, height: number): LayoutInfo {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1024;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 768;
  return {
    orientation: safeHeight > safeWidth ? 'portrait' : 'landscape',
    compact: safeWidth < COMPACT_BREAKPOINT_PX,
  };
}

export function getValidRatioBounds(
  containerSizePx: number,
  minPanePx: number = MIN_PANE_PX,
): { min: number; max: number } {
  if (!Number.isFinite(containerSizePx) || containerSizePx <= minPanePx * 2) {
    return { min: 0.5, max: 0.5 };
  }
  const min = minPanePx / containerSizePx;
  return { min, max: 1 - min };
}

export function clampSplitRatio(
  ratio: number,
  containerSizePx: number,
  minPanePx: number = MIN_PANE_PX,
): number {
  const safeRatio = Number.isFinite(ratio) ? ratio : DEFAULT_SPLIT_RATIO;
  const { min, max } = getValidRatioBounds(containerSizePx, minPanePx);
  if (safeRatio < min) return min;
  if (safeRatio > max) return max;
  return safeRatio;
}

export interface MagneticDragResult {
  ratio: number;
  activeDetent: number | null;
}

const MAGNETIC_ZONE = 0.065;
const MAGNETIC_LOCK_THRESHOLD = 0.018;

/**
 * Applies magnetic pull toward 33% / 50% / 67% during an active drag,
 * clamping to the 220px minimum pane size before evaluating detents.
 */
export function applyMagneticDetent(
  rawRatio: number,
  containerSizePx: number,
  minPanePx: number = MIN_PANE_PX,
): MagneticDragResult {
  const clamped = clampSplitRatio(rawRatio, containerSizePx, minPanePx);
  const { min, max } = getValidRatioBounds(containerSizePx, minPanePx);

  let closestDetent: number | null = null;
  let closestDist = Infinity;

  for (const detent of SPLIT_DETENTS) {
    if (detent < min - 1e-6 || detent > max + 1e-6) continue;
    const dist = Math.abs(clamped - detent);
    if (dist < closestDist) {
      closestDist = dist;
      closestDetent = detent;
    }
  }

  if (closestDetent === null) {
    return { ratio: clamped, activeDetent: null };
  }

  if (closestDist <= MAGNETIC_LOCK_THRESHOLD) {
    return { ratio: closestDetent, activeDetent: closestDetent };
  }

  if (closestDist < MAGNETIC_ZONE) {
    // Continuous, monotonic quadratic pull: converges to detent at MAGNETIC_LOCK_THRESHOLD
    // and converges exactly to clamped at MAGNETIC_ZONE with zero discontinuity.
    const t = (closestDist - MAGNETIC_LOCK_THRESHOLD) / (MAGNETIC_ZONE - MAGNETIC_LOCK_THRESHOLD);
    const pulled = closestDetent + Math.sign(clamped - closestDetent) * (t * t) * MAGNETIC_ZONE;
    return {
      ratio: clampSplitRatio(pulled, containerSizePx, minPanePx),
      activeDetent: closestDetent,
    };
  }

  return { ratio: clamped, activeDetent: null };
}

/**
 * Settles a dragged ratio into the nearest valid detent (33% / 50% / 67%) on release,
 * clamping to minimum pane size before applying detents.
 */
export function settleSplitRatio(
  rawRatio: number,
  containerSizePx: number,
  minPanePx: number = MIN_PANE_PX,
): number {
  const clamped = clampSplitRatio(rawRatio, containerSizePx, minPanePx);
  const { min, max } = getValidRatioBounds(containerSizePx, minPanePx);

  let bestDetent: number | null = null;
  let bestDist = Infinity;

  for (const detent of SPLIT_DETENTS) {
    if (detent < min - 1e-6 || detent > max + 1e-6) continue;
    const dist = Math.abs(clamped - detent);
    if (dist < bestDist) {
      bestDist = dist;
      bestDetent = detent;
    }
  }

  return bestDetent !== null ? bestDetent : clamped;
}
