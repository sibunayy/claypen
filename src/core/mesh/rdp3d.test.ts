import { describe, expect, it } from 'vitest';
import { simplifyPolyline3D, simplifyToKnotBudget, type Point3 } from './rdp3d';

describe('simplifyPolyline3D', () => {
  it('collapses a collinear 3D path to its two end points', () => {
    const pts: Point3[] = Array.from({ length: 40 }, (_, i) => [i, i * 2, 0 - i * 0.5]);
    const out = simplifyPolyline3D(pts, 0.01);
    expect(out).toEqual([
      [0, 0, 0],
      [39, 78, -19.5],
    ]);
  });

  it('removes sub-epsilon jitter but keeps the end points exactly', () => {
    const pts: Point3[] = Array.from({ length: 60 }, (_, i) => [
      i,
      Math.sin(i * 12.9898) * 0.04,
      Math.cos(i * 78.233) * 0.04,
    ]);
    const out = simplifyPolyline3D(pts, 0.5);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual([...pts[0]!]);
    expect(out[1]).toEqual([...pts[59]!]);
  });

  it('keeps real corners of an L-shaped (and a 3D) path', () => {
    const lShape: Point3[] = [];
    for (let i = 0; i <= 10; i++) lShape.push([i, 0, 0]);
    for (let i = 1; i <= 10; i++) lShape.push([10, i, 0]);
    for (let i = 1; i <= 10; i++) lShape.push([10, 10, i]);
    const out = simplifyPolyline3D(lShape, 0.1);
    expect(out).toEqual([
      [0, 0, 0],
      [10, 0, 0],
      [10, 10, 0],
      [10, 10, 10],
    ]);
  });

  it('noisy curve: stays within epsilon of the input and is far shorter', () => {
    const noisy: Point3[] = [];
    for (let i = 0; i <= 200; i++) {
      const a = (i / 200) * Math.PI;
      noisy.push([
        30 * Math.cos(a) + Math.sin(i * 91.7) * 0.05,
        30 * Math.sin(a) + Math.cos(i * 37.3) * 0.05,
        i * 0.05,
      ]);
    }
    const eps = 0.6;
    const out = simplifyPolyline3D(noisy, eps);
    expect(out.length).toBeGreaterThanOrEqual(5);
    expect(out.length).toBeLessThanOrEqual(16);
    // Every original point lies within eps of the simplified polyline.
    for (const p of noisy) {
      let best = Infinity;
      for (let k = 0; k + 1 < out.length; k++) {
        const a = out[k]!;
        const b = out[k + 1]!;
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
        const t = Math.max(0, Math.min(1, (ap[0]! * ab[0]! + ap[1]! * ab[1]! + ap[2]! * ab[2]!) / (ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2)));
        best = Math.min(best, Math.hypot(ap[0]! - ab[0]! * t, ap[1]! - ab[1]! * t, ap[2]! - ab[2]! * t));
      }
      expect(best).toBeLessThanOrEqual(eps + 1e-9);
    }
    expect(out[0]).toEqual([...noisy[0]!]);
    expect(out[out.length - 1]).toEqual([...noisy[200]!]);
  });

  it('handles tiny inputs without mutating them', () => {
    const one: Point3[] = [[1, 2, 3]];
    const two: Point3[] = [
      [0, 0, 0],
      [1, 1, 1],
    ];
    expect(simplifyPolyline3D([], 1)).toEqual([]);
    expect(simplifyPolyline3D(one, 1)).toEqual([[1, 2, 3]]);
    const out = simplifyPolyline3D(two, 1);
    expect(out).toEqual(two);
    expect(out[0]).not.toBe(two[0]);
  });

  it('simplifyToKnotBudget never exceeds the knot budget', () => {
    const wiggly: Point3[] = Array.from({ length: 400 }, (_, i) => [i * 0.3, Math.sin(i * 0.4) * 8, Math.cos(i * 0.25) * 6]);
    const out = simplifyToKnotBudget(wiggly, 0.1, 16);
    expect(out.length).toBeLessThanOrEqual(16);
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out[0]).toEqual([...wiggly[0]!]);
  });
});
