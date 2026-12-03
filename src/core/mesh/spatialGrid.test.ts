import { describe, expect, it } from 'vitest';
import { buildMeshAdjacency, recomputeLocalNormals } from './adjacency';
import { computeMeshBounds, recomputeAllNormals } from './editableMesh';
import { unitIcosphere } from './icosphere';
import {
  buildSpatialGrid,
  querySphereVertices,
  raycastMesh,
  updateMovedVertices,
} from './spatialGrid';

type V3 = [number, number, number];

const RADIUS = 20;

function sphere(subdiv = 4): { positions: Float32Array; indices: Uint32Array } {
  const unit = unitIcosphere(subdiv);
  const positions = new Float32Array(unit.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = unit.positions[i]! * RADIUS;
  return { positions, indices: unit.indices.slice() };
}

/** Reference: brute-force Möller–Trumbore over every triangle (front faces only). */
function bruteForce(positions: Float32Array, indices: Uint32Array, o: V3, d: V3): { t: number; tri: number } | null {
  let best: { t: number; tri: number } | null = null;
  for (let t = 0; t < indices.length / 3; t++) {
    const a = indices[t * 3]! * 3;
    const b = indices[t * 3 + 1]! * 3;
    const c = indices[t * 3 + 2]! * 3;
    const e1: V3 = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const e2: V3 = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    const p: V3 = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (det < 1e-12) continue;
    const inv = 1 / det;
    const tv: V3 = [o[0] - positions[a]!, o[1] - positions[a + 1]!, o[2] - positions[a + 2]!];
    const u = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) * inv;
    if (u < 0 || u > 1) continue;
    const q: V3 = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
    if (v < 0 || u + v > 1) continue;
    const tt = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
    if (tt >= 0 && (!best || tt < best.t)) best = { t: tt, tri: t };
  }
  return best;
}

/** Deterministic pseudo-random in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('spatial grid raycast', () => {
  const { positions, indices } = sphere();
  const bounds = computeMeshBounds(positions);
  const grid = buildSpatialGrid(positions, indices, bounds);
  const normals = recomputeAllNormals(positions, indices);

  it('matches brute-force Möller–Trumbore on an icosphere (including misses)', () => {
    const rand = rng(7);
    let hits = 0;
    for (let i = 0; i < 400; i++) {
      // Random origin on a shell outside the sphere, aimed near the centre (hits) or off to the side (misses).
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      const o: V3 = [
        60 * Math.sin(phi) * Math.cos(theta),
        60 * Math.sin(phi) * Math.sin(theta),
        60 * Math.cos(phi),
      ];
      const aim: V3 = [(rand() - 0.5) * 50, (rand() - 0.5) * 50, (rand() - 0.5) * 50];
      const d: V3 = [aim[0] - o[0], aim[1] - o[1], aim[2] - o[2]];
      const len = Math.hypot(...d);
      const dir: V3 = [d[0] / len, d[1] / len, d[2] / len];

      const expected = bruteForce(positions, indices, o, dir);
      const got = raycastMesh(grid, positions, indices, o, dir);
      if (!expected) {
        expect(got).toBeNull();
        continue;
      }
      hits++;
      expect(got).not.toBeNull();
      expect(got!.t).toBeCloseTo(expected.t, 4);
      expect(got!.triIndex).toBe(expected.tri);
    }
    expect(hits).toBeGreaterThan(100);
  });

  it('returns smooth outward normals on the sphere', () => {
    const hit = raycastMesh(grid, positions, indices, [0, 0, 60], [0, 0, -1], normals);
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(60 - RADIUS, 1);
    expect(hit!.point[2]).toBeCloseTo(RADIUS, 1);
    expect(hit!.normal[2]).toBeGreaterThan(0.99);
  });

  it('ignores back faces (a ray leaving the clay never hits it)', () => {
    expect(raycastMesh(grid, positions, indices, [0, 0, 0], [0, 0, 1])).toBeNull();
  });

  it('raycasts in under 0.15 ms on average (5k triangles)', () => {
    const rand = rng(11);
    const rays: Array<{ o: V3; d: V3 }> = [];
    for (let i = 0; i < 2000; i++) {
      const o: V3 = [(rand() - 0.5) * 30, (rand() - 0.5) * 30, 60];
      rays.push({ o, d: [0, 0, -1] });
    }
    for (let i = 0; i < 300; i++) raycastMesh(grid, positions, indices, rays[i]!.o, rays[i]!.d); // warm up
    const t0 = performance.now();
    for (const r of rays) raycastMesh(grid, positions, indices, r.o, r.d);
    const per = (performance.now() - t0) / rays.length;
    console.info(`raycastMesh: ${(per * 1000).toFixed(1)} µs / ray (${indices.length / 3} tris)`);
    expect(per).toBeLessThan(0.15);
  });
});

describe('sphere vertex query', () => {
  const { positions, indices } = sphere();
  const grid = buildSpatialGrid(positions, indices, computeMeshBounds(positions));

  it('returns exactly the vertices within the radius', () => {
    const rand = rng(3);
    for (let k = 0; k < 40; k++) {
      const c: V3 = [(rand() - 0.5) * 40, (rand() - 0.5) * 40, (rand() - 0.5) * 40];
      const r = 2 + rand() * 12;
      const got = new Set(querySphereVertices(grid, positions, c, r));
      const want = new Set<number>();
      for (let v = 0; v < positions.length / 3; v++) {
        const d = Math.hypot(positions[v * 3]! - c[0], positions[v * 3 + 1]! - c[1], positions[v * 3 + 2]! - c[2]);
        if (d <= r) want.add(v);
      }
      expect(got).toEqual(want);
    }
  });

  it('queries in under 0.1 ms', () => {
    for (let i = 0; i < 200; i++) querySphereVertices(grid, positions, [0, 0, RADIUS], 5);
    const t0 = performance.now();
    const n = 2000;
    for (let i = 0; i < n; i++) querySphereVertices(grid, positions, [0, 0, RADIUS], 5);
    const per = (performance.now() - t0) / n;
    console.info(`querySphereVertices: ${(per * 1000).toFixed(1)} µs / query`);
    expect(per).toBeLessThan(0.1);
  });
});

describe('incremental re-bucketing', () => {
  it('keeps raycasts and queries exact after vertices move', () => {
    const { positions, indices } = sphere();
    const grid = buildSpatialGrid(positions, indices, computeMeshBounds(positions));
    const adjacency = buildMeshAdjacency(positions.length / 3, indices);
    const normals = recomputeAllNormals(positions, indices);

    // Pull every vertex near +Z outward by 8 mm (a bump a brush would make).
    const moved: number[] = [];
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2]! > RADIUS * 0.8) {
        positions[v * 3 + 2] = positions[v * 3 + 2]! + 8;
        moved.push(v);
      }
    }
    expect(moved.length).toBeGreaterThan(20);
    updateMovedVertices(grid, positions, indices, adjacency, moved);
    const touched = recomputeLocalNormals(positions, indices, normals, adjacency, moved);
    expect(touched).toBeGreaterThanOrEqual(moved.length);

    // Local normals equal a full recompute.
    const reference = recomputeAllNormals(positions, indices);
    for (let i = 0; i < normals.length; i++) expect(normals[i]!).toBeCloseTo(reference[i]!, 5);

    // Raycasts see the new, taller surface exactly like brute force.
    const rand = rng(5);
    for (let i = 0; i < 200; i++) {
      const o: V3 = [(rand() - 0.5) * 20, (rand() - 0.5) * 20, 70];
      const dir: V3 = [0, 0, -1];
      const expected = bruteForce(positions, indices, o, dir);
      const got = raycastMesh(grid, positions, indices, o, dir);
      if (!expected) expect(got).toBeNull();
      else expect(got!.t).toBeCloseTo(expected.t, 4);
    }
    const top = raycastMesh(grid, positions, indices, [0, 0, 70], [0, 0, -1]);
    expect(top!.point[2]).toBeGreaterThan(RADIUS + 6);

    // Vertex queries find the moved vertices at their NEW positions.
    const got = new Set(querySphereVertices(grid, positions, [0, 0, RADIUS + 8], 6));
    const want = new Set<number>();
    for (let v = 0; v < positions.length / 3; v++) {
      const d = Math.hypot(positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]! - (RADIUS + 8));
      if (d <= 6) want.add(v);
    }
    expect(got).toEqual(want);
    expect(want.size).toBeGreaterThan(0);
  });
});
