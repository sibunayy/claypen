import { describe, expect, it } from 'vitest';
import { earclip2D } from './earclip2d';
import { contourInscribedRadius, inflateContourToMesh, profileGamma } from './inflate2d';
import { analyzeTopology, signedVolume } from './topology';

function circle(r: number, n = 96): [number, number][] {
  return Array.from({ length: n }, (_, i): [number, number] => {
    const a = (i / n) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

describe('earclip2D', () => {
  it('triangulates a concave polygon with full area coverage', () => {
    const ring: [number, number][] = [[0, 0], [4, 0], [4, 4], [2, 1], [0, 4]];
    const idx = earclip2D(ring);
    expect(idx.length).toBe((ring.length - 2) * 3);
    let area = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = ring[idx[t]!]!;
      const b = ring[idx[t + 1]!]!;
      const c = ring[idx[t + 2]!]!;
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      expect(cr).toBeGreaterThan(0);
      area += cr / 2;
    }
    // Shoelace area of the polygon.
    let ref = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      ref += p[0] * q[1] - q[0] * p[1];
    }
    expect(area).toBeCloseTo(Math.abs(ref) / 2, 9);
  });

  it('accepts clockwise input and keeps collinear vertices', () => {
    const ring: [number, number][] = [[0, 0], [0, 2], [2, 2], [2, 0], [1, 0]];
    const idx = earclip2D(ring);
    expect(new Set(idx).size).toBe(5);
  });

  it('triangulates a square with a square hole through a bridge edge', () => {
    const outer: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const hole: [number, number][] = [[3, 3], [7, 3], [7, 7], [3, 7]];
    const idx = earclip2D(outer, [hole]);
    const all = [...outer, ...hole];
    let area = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = all[idx[t]!]!;
      const b = all[idx[t + 1]!]!;
      const c = all[idx[t + 2]!]!;
      area += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    expect(area).toBeCloseTo(100 - 16, 6);
  });

  it('returns nothing for degenerate input', () => {
    expect(earclip2D([[0, 0], [1, 1]]).length).toBe(0);
  });
});

describe('inflateContourToMesh', () => {
  const R = 10;
  const mesh = inflateContourToMesh(circle(R), { colorHex: '#c86738' });

  it('turns a circle into a true sphere: z ≈ ±√(R² − r²)', () => {
    let checked = 0;
    let worst = 0;
    for (let v = 0; v < mesh.positions.length; v += 3) {
      const x = mesh.positions[v]!;
      const y = mesh.positions[v + 1]!;
      const z = mesh.positions[v + 2]!;
      const r = Math.hypot(x, y);
      const expected = Math.sqrt(Math.max(0, R * R - r * r));
      worst = Math.max(worst, Math.abs(Math.abs(z) - expected));
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
    expect(worst).toBeLessThan(0.06 * R);
    // Domes reach the poles of the sphere.
    expect(mesh.bounds.max[2]).toBeGreaterThan(R * 0.95);
    expect(mesh.bounds.min[2]).toBeLessThan(-R * 0.95);
  });

  it('is watertight with consistent winding and positive volume', () => {
    const topo = analyzeTopology(mesh.positions, mesh.indices);
    expect(topo.openEdges).toBe(0);
    expect(topo.nonManifoldEdges).toBe(0);
    expect(topo.inconsistentEdges).toBe(0);
    const sphereVolume = (4 / 3) * Math.PI * R ** 3;
    expect(signedVolume(mesh.positions, mesh.indices)).toBeGreaterThan(sphereVolume * 0.9);
    expect(signedVolume(mesh.positions, mesh.indices)).toBeLessThan(sphereVolume * 1.05);
  });

  it('has finite, unit, outward-facing normals', () => {
    let outward = 0;
    const n = mesh.positions.length / 3;
    for (let v = 0; v < n; v++) {
      const nx = mesh.normals[v * 3]!;
      const ny = mesh.normals[v * 3 + 1]!;
      const nz = mesh.normals[v * 3 + 2]!;
      expect(Number.isFinite(nx + ny + nz)).toBe(true);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      const dot =
        nx * mesh.positions[v * 3]! + ny * mesh.positions[v * 3 + 1]! + nz * mesh.positions[v * 3 + 2]!;
      if (dot > 0) outward++;
    }
    expect(outward / n).toBeGreaterThan(0.98);
  });

  it('fills uniform vertex colours', () => {
    const n = mesh.positions.length / 3;
    expect(mesh.colors.length).toBe(n * 3);
    expect(mesh.colors[0]).toBeCloseTo(0xc8 / 255, 5);
  });

  it('inflates concave shapes (heart-like) watertight too', () => {
    const star: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = i % 2 === 0 ? 14 : 6;
      star.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const m = inflateContourToMesh(star, { colorHex: '#ffffff' });
    const topo = analyzeTopology(m.positions, m.indices);
    expect(topo.openEdges).toBe(0);
    expect(topo.nonManifoldEdges).toBe(0);
    expect(topo.inconsistentEdges).toBe(0);
    expect(signedVolume(m.positions, m.indices)).toBeGreaterThan(0);
  });

  it('maps roundness to gamma in [0.22, 0.65] with 0.5 = sphere', () => {
    expect(profileGamma(0.5)).toBeCloseTo(0.5, 12);
    expect(profileGamma(0)).toBeCloseTo(0.22, 12);
    expect(profileGamma(1)).toBeCloseTo(0.65, 12);
  });

  it('reports the inscribed radius of a contour', () => {
    expect(contourInscribedRadius(circle(8))).toBeCloseTo(8, 1);
  });
});
