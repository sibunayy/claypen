// Plain-English view model for the Print Check popover (pure, unit-testable).
// Voice: no CAD words — "Solid & sealed", "Wall thickness", "floating pieces".

import type { MeasuredBounds } from '../core/print/autoFixes';
import type { PrintReport } from '../core/print/printChecker';
import { THIN_WALL_MM } from '../core/print/thinWalls';

export type CheckId = 'fit' | 'solid' | 'walls' | 'floating';

export interface CheckRow {
  readonly id: CheckId;
  readonly title: string;
  readonly ok: boolean;
  /** Numbers shown in tabular figures (e.g. `42.0 × 30.5 × 18.2 mm`), set off from detail by a dot. */
  readonly values?: string;
  /** A count that opens the sentence in tabular figures (`2` + `pieces are not attached`). */
  readonly lead?: string;
  /** One quiet sentence. */
  readonly detail: string;
}

export function formatMm(n: number): string {
  return n.toFixed(1);
}

export function formatSize(size: readonly [number, number, number]): string {
  return `${formatMm(size[0])} × ${formatMm(size[1])} × ${formatMm(size[2])} mm`;
}

export function buildCheckRows(report: PrintReport): CheckRow[] {
  const fit = report.plateFit;
  const plate = formatSize(fit.plateSizeMm);
  const walls = report.thinWalls;
  const floating = report.islands.floatingIslandCount;
  return [
    {
      id: 'fit',
      title: 'Fits build plate',
      ok: fit.ok,
      values: formatSize(fit.dimensionsMm),
      detail: fit.ok ? `Plate is ${plate}` : `Bigger than the ${plate} plate`,
    },
    {
      id: 'solid',
      title: 'Solid & sealed',
      ok: report.watertight.ok,
      detail: report.watertight.ok
        ? 'No gaps in the surface'
        : 'There are small gaps in the surface',
    },
    {
      id: 'walls',
      title: 'Wall thickness',
      ok: walls.ok,
      ...(!walls.ok && walls.minThicknessMm !== null ? { values: `${formatMm(walls.minThicknessMm)} mm` } : {}),
      detail: walls.ok
        ? `Every wall is ${formatMm(THIN_WALL_MM)} mm or thicker`
        : `Thinnest wall — aim for ${formatMm(THIN_WALL_MM)} mm or more`,
    },
    {
      id: 'floating',
      title: 'No floating pieces',
      ok: report.islands.ok,
      ...(!report.islands.ok ? { lead: `${floating}` } : {}),
      detail: report.islands.ok
        ? 'Everything is connected'
        : floating === 1
          ? 'piece is not attached to the rest'
          : 'pieces are not attached to the rest',
    },
  ];
}

/** How many of the four checks need attention. */
export function countIssues(rows: readonly CheckRow[]): number {
  return rows.filter((r) => !r.ok).length;
}

/**
 * World-space bounds of the checked model. The report is in print space (print = world + offset,
 * X/Z centred, floor at Y = 0), so the world box is the dimensions around the offset.
 */
export function reportWorldBounds(report: PrintReport): MeasuredBounds {
  const [w, h, d] = report.plateFit.dimensionsMm;
  const [ox, oy, oz] = report.offsetMm;
  return {
    min: [-w / 2 - ox, -oy, -d / 2 - oz],
    max: [w / 2 - ox, h - oy, d / 2 - oz],
  };
}

/** Longest side the "Scale to Fit" fix aims for: 96 % of the smallest plate side (96 mm on 100). */
export function scaleToFitTarget(plateSizeMm: readonly [number, number, number]): number {
  return Math.min(plateSizeMm[0], plateSizeMm[1], plateSizeMm[2]) * 0.96;
}
