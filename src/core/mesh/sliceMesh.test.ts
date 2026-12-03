import { describe, expect, it } from 'vitest';
import { computeMeshBounds, recomputeAllNormals, type EditableMesh } from './editableMesh';
import { unitIcosphere } from './icosphere';
import { sliceMeshByPlane } from './sliceMesh';

const colourAt = (x: number, y: number, z: number): [number, number, number] => [
  0.5 + 0.02 * x,
  0.5 + 0.015 * y,
  0.5 - 0.01 * z,
];

/** Icosphere of radius `r` whose vertex colours are a linear function of position. */
function sphere(r: number, subdiv = 3, cx = 0, cy = 0, cz = 0): EditableMesh {
  const unit = unitIcosphere(subdiv);
  const positions = new Float32Array(unit.positions.length);
  const colors = new Float32Array(unit.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = unit.positions[i]! * r + cx;
    const y = unit.positions[i + 1]! * r + cy;
    const z = unit.positions[i + 2]! * r + cz;
    positions[i] = x;
    positions[i + 1] = y;
    positions[i + 2] = z;
    const c = colourAt(x, y, z);
    colors[i] = c[0];
    colors[i + 1] = c[1];
    colors[i + 2] = c[2];
  }
  const indices = unit.indices.slice();
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors,
    indices,
    bounds: computeMeshBounds(positions),
  };
}

/** The same sphere turned inside out (a cavity surface). */
function inverted(m: EditableMesh): EditableMesh {
  const indices = m.indices.slice();
  for (let i = 0; i < indices.length; i += 3) {
    const t = indices[i + 1]!;
    indices[i + 1] = indices[i + 2]!;
    indices[i + 2] = t;
  }
  const normals = m.normals.map((n) => -n);
  return { ...m, indices, normals };
}

function merge(a: EditableMesh, b: EditableMesh): EditableMesh {
  const off = a.positions.length / 3;
  const positions = new Float32Array([...a.positions, ...b.positions]);
  return {
    positions,
    normals: new Float32Array([...a.normals, ...b.normals]),
    colors: new Float32Array([...a.colors, ...b.colors]),
    indices: new Uint32Array([...a.indices, ...Array.from(b.indices, (i) => i + off)]),
    bounds: computeMeshBounds(positions),
  };
}

interface Topology {
  open: number;
  nonManifold: number;
  /** Edges whose two uses run in the SAME direction (inconsistent winding). */
  inconsistent: number;
}

/** Edge audit with vertices welded by position (cap / side duplicates count as one vertex). */
function topology(m: EditableMesh): Topology {
  const ids = new Map<string, number>();
  const id = (v: number): number => {
    const key = [0, 1, 2].map((k) => Math.round(m.positions[v * 3 + k]! * 1e3)).join(',');
    let got = ids.get(key);
    if (got === undefined) {
      got = ids.size;
      ids.set(key, got);
    }
    return got;
  };
  const uses = new Map<string, { n: number; fwd: number }>();
  for (let t = 0; t < m.indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = id(m.indices[t + k]!);
      const b = id(m.indices[t + ((k + 1) % 3)]!);
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const e = uses.get(key) ?? { n: 0, fwd: 0 };
      e.n++;
      if (a < b) e.fwd++;
      uses.set(key, e);
    }
  }
  let open = 0;
  let nonManifold = 0;
  let inconsistent = 0;
  for (const e of uses.values()) {
    if (e.n === 1) open++;
    else if (e.n > 2) nonManifold++;
    else if (e.fwd !== 1) inconsistent++;
  }
  return { open, nonManifold, inconsistent };
}

function volume(m: EditableMesh): number {
  let v = 0;
  const p = m.positions;
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = m.indices[t]! * 3;
    const b = m.indices[t + 1]! * 3;
    const c = m.indices[t + 2]! * 3;
    v +=
      (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) +
        p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) +
        p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) /
      6;
  }
  return v;
}

/** Triangles lying fully on the plane: summed area and whether every face normal is `expected`. */
function capStats(
  m: EditableMesh,
  n: readonly [number, number, number],
  offset: number,
  expected: readonly [number, number, number],
): { area: number; triangles: number; allFacing: boolean; normalsExact: boolean } {
  let area = 0;
  let triangles = 0;
  let allFacing = true;
  let normalsExact = true;
  const p = m.positions;
  const onPlane = (v: number): boolean =>
    Math.abs(p[v * 3]! * n[0] + p[v * 3 + 1]! * n[1] + p[v * 3 + 2]! * n[2] - offset) < 1e-3;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t]!, m.indices[t + 1]!, m.indices[t + 2]!];
    if (!onPlane(a) || !onPlane(b) || !onPlane(c)) continue;
    const e1 = [p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!];
    const e2 = [p[c * 3]! - p[a * 3]!, p[c * 3 + 1]! - p[a * 3 + 1]!, p[c * 3 + 2]! - p[a * 3 + 2]!];
    const cx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const cy = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const cz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-9) continue;
    triangles++;
    area += len / 2;
    if ((cx * expected[0] + cy * expected[1] + cz * expected[2]) / len < 0.999) allFacing = false;
    for (const v of [a, b, c]) {
      const dx = m.normals[v * 3]! - expected[0];
      const dy = m.normals[v * 3 + 1]! - expected[1];
      const dz = m.normals[v * 3 + 2]! - expected[2];
      if (Math.hypot(dx, dy, dz) > 1e-6) normalsExact = false;
    }
  }
  return { area, triangles, allFacing, normalsExact };
}

describe('sliceMeshByPlane', () => {
  const ball = sphere(10);
  const ballVolume = volume(ball);

  it('sphere fixture is a closed, outward-wound solid', () => {
    expect(topology(ball)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
    expect(ballVolume).toBeGreaterThan(3500);
  });

  it('Trim: keeps the +N half as a closed solid with an exact flat cap facing -N', () => {
    const { kept, discarded } = sliceMeshByPlane(ball, [0, 0, 1], 0, 'trim');
    expect(discarded).toBeNull();
    expect(kept).not.toBeNull();
    const m = kept!;
    expect(topology(m)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
    expect(m.bounds.min[2]).toBeCloseTo(0, 4);
    expect(m.bounds.max[2]).toBeCloseTo(10, 1);
    expect(volume(m)).toBeGreaterThan(0);
    expect(volume(m)).toBeCloseTo(ballVolume / 2, -1);
    const cap = capStats(m, [0, 0, 1], 0, [0, 0, -1]);
    expect(cap.triangles).toBeGreaterThan(10);
    expect(cap.allFacing).toBe(true);
    expect(cap.normalsExact).toBe(true);
    expect(cap.area).toBeCloseTo(Math.PI * 100, -1);
  });

  it('Split: both pieces are closed, volumes add up, caps face away from each other', () => {
    const n: [number, number, number] = [0.3, 0.5, 0.81];
    const len = Math.hypot(...n);
    const unit: [number, number, number] = [n[0] / len, n[1] / len, n[2] / len];
    const offset = 1.5;
    const { kept, discarded } = sliceMeshByPlane(ball, n, offset * len, 'split');
    expect(kept && discarded).toBeTruthy();
    for (const piece of [kept!, discarded!]) {
      expect(topology(piece)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
      expect(volume(piece)).toBeGreaterThan(0);
    }
    expect(volume(kept!) + volume(discarded!)).toBeCloseTo(ballVolume, 1);
    expect(capStats(kept!, unit, offset, [-unit[0], -unit[1], -unit[2]])).toMatchObject({
      allFacing: true,
      normalsExact: true,
    });
    expect(capStats(discarded!, unit, offset, unit)).toMatchObject({ allFacing: true, normalsExact: true });
    expect(capStats(kept!, unit, offset, unit).triangles).toBeGreaterThan(0);
    // Everything kept is on the +N side, everything discarded on the -N side.
    for (let i = 0; i < kept!.positions.length; i += 3) {
      const s = kept!.positions[i]! * unit[0] + kept!.positions[i + 1]! * unit[1] + kept!.positions[i + 2]! * unit[2] - offset;
      expect(s).toBeGreaterThan(-1e-3);
    }
    for (let i = 0; i < discarded!.positions.length; i += 3) {
      const s =
        discarded!.positions[i]! * unit[0] + discarded!.positions[i + 1]! * unit[1] + discarded!.positions[i + 2]! * unit[2] - offset;
      expect(s).toBeLessThan(1e-3);
    }
  });

  it('interpolates vertex colours exactly along the cut (cap included)', () => {
    const { kept, discarded } = sliceMeshByPlane(ball, [0.6, 0, 0.8], 2, 'split');
    for (const m of [kept!, discarded!]) {
      for (let v = 0; v < m.positions.length / 3; v++) {
        const want = colourAt(m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!);
        expect(m.colors[v * 3]!).toBeCloseTo(want[0], 4);
        expect(m.colors[v * 3 + 1]!).toBeCloseTo(want[1], 4);
        expect(m.colors[v * 3 + 2]!).toBeCloseTo(want[2], 4);
      }
    }
  });

  it('accepts a non-unit normal', () => {
    const a = sliceMeshByPlane(ball, [0, 0, 1], 3, 'trim').kept!;
    const b = sliceMeshByPlane(ball, [0, 0, 5], 15, 'trim').kept!;
    expect(volume(b)).toBeCloseTo(volume(a), 3);
  });

  it('a plane that misses the mesh leaves it untouched', () => {
    const above = sliceMeshByPlane(ball, [0, 0, 1], -50, 'split');
    expect(above.kept).toBe(ball);
    expect(above.discarded).toBeNull();
    const below = sliceMeshByPlane(ball, [0, 0, 1], 50, 'split');
    expect(below.kept).toBeNull();
    expect(below.discarded).toBe(ball);
    expect(sliceMeshByPlane(ball, [0, 0, 1], 50, 'trim')).toEqual({ kept: null, discarded: null });
    expect(sliceMeshByPlane(ball, [0, 0, 0], 0, 'trim').kept).toBe(ball);
  });

  it('a plane through existing vertices makes no sliver triangles and stays closed', () => {
    const vertexZ = ball.positions[2]!;
    const { kept, discarded } = sliceMeshByPlane(ball, [0, 0, 1], vertexZ, 'split');
    for (const m of [kept!, discarded!]) {
      expect(topology(m)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t]! * 3, m.indices[t + 1]! * 3, m.indices[t + 2]! * 3];
        const ux = m.positions[b]! - m.positions[a]!;
        const uy = m.positions[b + 1]! - m.positions[a + 1]!;
        const uz = m.positions[b + 2]! - m.positions[a + 2]!;
        const vx = m.positions[c]! - m.positions[a]!;
        const vy = m.positions[c + 1]! - m.positions[a + 1]!;
        const vz = m.positions[c + 2]! - m.positions[a + 2]!;
        const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
        expect(area).toBeGreaterThan(1e-9);
      }
    }
  });

  it('caps a hollow shell as a ring (outer loop + hole loop) and stays closed', () => {
    const shell = merge(sphere(10), inverted(sphere(6)));
    const { kept, discarded } = sliceMeshByPlane(shell, [0, 1, 0], 0, 'split');
    for (const m of [kept!, discarded!]) {
      expect(topology(m)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
      expect(volume(m)).toBeGreaterThan(0);
    }
    const ring = capStats(kept!, [0, 1, 0], 0, [0, -1, 0]);
    // A 10 mm sphere with a 6 mm cavity: cap area is the annulus, not the full disc.
    expect(ring.allFacing).toBe(true);
    expect(ring.area).toBeGreaterThan(Math.PI * (100 - 36) * 0.95);
    expect(ring.area).toBeLessThan(Math.PI * (100 - 36) * 1.02);
  });

  it('slicing twice (a cut result, then a second cut) keeps everything closed', () => {
    const first = sliceMeshByPlane(ball, [0, 0, 1], -2, 'trim').kept!;
    const second = sliceMeshByPlane(first, [1, 0, 0], 1, 'split');
    for (const m of [second.kept!, second.discarded!]) {
      expect(topology(m)).toEqual({ open: 0, nonManifold: 0, inconsistent: 0 });
      expect(volume(m)).toBeGreaterThan(0);
    }
    expect(volume(second.kept!) + volume(second.discarded!)).toBeCloseTo(volume(first), 1);
  });
});
