import { describe, expect, it } from 'vitest';
import { analyzePrintability, type PrintReport } from '../core/print/printChecker';
import { buildPrintMesh, createPrintSpaceSdf } from '../core/print/printMesh';
import { ball, slab } from '../core/print/printTestScenes';
import { buildCheckRows, countIssues, formatSize, reportWorldBounds, scaleToFitTarget } from './printCheckView';

function check(parts: Parameters<typeof buildPrintMesh>[0]['parts'], plate: [number, number, number] = [100, 100, 100]): PrintReport {
  const input = { parts, voxelSizeMm: 1 };
  const mesh = buildPrintMesh(input);
  return analyzePrintability(mesh, createPrintSpaceSdf(input, mesh), plate);
}

describe('print check view model', () => {
  it('describes a healthy model with the four plain-English checks', () => {
    const rows = buildCheckRows(check([ball('a', 0, 12, 0, 12)]));
    expect(rows.map((r) => r.title)).toEqual([
      'Fits build plate',
      'Solid & sealed',
      'Wall thickness',
      'No floating pieces',
    ]);
    expect(rows.every((r) => r.ok)).toBe(true);
    expect(countIssues(rows)).toBe(0);
    expect(rows[0]?.values).toMatch(/^\d+\.\d × \d+\.\d × \d+\.\d mm$/);
    expect(rows[0]?.detail).toBe('Plate is 100.0 × 100.0 × 100.0 mm');
  });

  it('flags a model that is too big and floating pieces, without any CAD words', () => {
    const rows = buildCheckRows(check([ball('a', 0, 12, 0, 12), ball('b', 60, 40, 0, 5)], [40, 40, 40]));
    const fit = rows.find((r) => r.id === 'fit');
    const floating = rows.find((r) => r.id === 'floating');
    expect(fit?.ok).toBe(false);
    expect(fit?.detail).toMatch(/^Bigger than the 40\.0 × 40\.0 × 40\.0 mm plate$/);
    expect(floating?.ok).toBe(false);
    expect(floating?.lead).toBe('1');
    const copy = rows.map((r) => `${r.title} ${r.values ?? ''} ${r.detail}`).join(' ');
    expect(copy).not.toMatch(/manifold|boolean|csg|sdf|bvh|mesh|vertex|edge/i);
  });

  it('shows the thinnest wall for a thin slab', () => {
    const rows = buildCheckRows(check([slab('s', 0, 10, 0, 14, 10, 0.7)]));
    const walls = rows.find((r) => r.id === 'walls');
    expect(walls?.ok).toBe(false);
    expect(walls?.values).toMatch(/^\d+\.\d mm$/);
  });

  it('derives world bounds from the print-space report (grounded, X/Z centred)', () => {
    const report = check([ball('a', 10, 25, -6, 10)]);
    const b = reportWorldBounds(report);
    expect(b.max[0] - b.min[0]).toBeCloseTo(report.plateFit.dimensionsMm[0], 6);
    expect(b.max[1] - b.min[1]).toBeCloseTo(report.plateFit.dimensionsMm[1], 6);
    // The ball is centred at x = 10, z = -6 in the world, and sits above the floor.
    expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(10, 0);
    expect((b.min[2] + b.max[2]) / 2).toBeCloseTo(-6, 0);
    expect(b.min[1]).toBeCloseTo(15, 0);
  });

  it('aims for 96 % of the smallest plate side', () => {
    expect(scaleToFitTarget([100, 100, 100])).toBe(96);
    expect(scaleToFitTarget([200, 50, 120])).toBe(48);
    expect(formatSize([1, 2.25, 3])).toBe('1.0 × 2.3 × 3.0 mm');
  });
});
