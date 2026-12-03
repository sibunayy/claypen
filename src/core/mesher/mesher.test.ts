import { describe, expect, it } from 'vitest';
import { computeGradient } from '../sdf/evaluate';
import { DEFAULT_SCENE, type ScenePart } from '../sdf/types';
import { buildSceneChunks } from './chunkManager';
import { DRAFT_VOXEL_SIZE } from './surfaceNets';

function assertWatertightAndValid(chunks: ReturnType<typeof buildSceneChunks>['chunks']): void {
  // Map quantized world-position key -> global vertex index so boundary vertices
  // shared across chunks weld cleanly in the topological watertightness check.
  const posKeyToGlobal = new Map<string, number>();
  let nextGlobal = 0;

  const getGlobalVert = (x: number, y: number, z: number): number => {
    const k = `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    const existing = posKeyToGlobal.get(k);
    if (existing !== undefined) return existing;
    const id = nextGlobal++;
    posKeyToGlobal.set(k, id);
    return id;
  };

  const edgeCounts = new Map<string, number>();

  for (const chunk of chunks) {
    const vertCount = chunk.positions.length / 3;
    expect(vertCount).toBeGreaterThan(0);

    // Every normal must be unit length
    for (let i = 0; i < vertCount; i++) {
      const nx = chunk.normals[i * 3] ?? 0;
      const ny = chunk.normals[i * 3 + 1] ?? 0;
      const nz = chunk.normals[i * 3 + 2] ?? 0;
      const len = Math.hypot(nx, ny, nz);
      expect(len).toBeCloseTo(1, 3);
    }

    const triCount = chunk.indices.length / 3;
    for (let t = 0; t < triCount; t++) {
      const i0 = chunk.indices[t * 3] ?? 0;
      const i1 = chunk.indices[t * 3 + 1] ?? 0;
      const i2 = chunk.indices[t * 3 + 2] ?? 0;

      const x0 = chunk.positions[i0 * 3] ?? 0;
      const y0 = chunk.positions[i0 * 3 + 1] ?? 0;
      const z0 = chunk.positions[i0 * 3 + 2] ?? 0;
      const x1 = chunk.positions[i1 * 3] ?? 0;
      const y1 = chunk.positions[i1 * 3 + 1] ?? 0;
      const z1 = chunk.positions[i1 * 3 + 2] ?? 0;
      const x2 = chunk.positions[i2 * 3] ?? 0;
      const y2 = chunk.positions[i2 * 3 + 1] ?? 0;
      const z2 = chunk.positions[i2 * 3 + 2] ?? 0;

      // Non-degenerate triangle area
      const ux = x1 - x0;
      const uy = y1 - y0;
      const uz = z1 - z0;
      const vx = x2 - x0;
      const vy = y2 - y0;
      const vz = z2 - z0;
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const area2 = Math.hypot(cx, cy, cz);
      expect(area2).toBeGreaterThan(1e-6);

      const g0 = getGlobalVert(x0, y0, z0);
      const g1 = getGlobalVert(x1, y1, z1);
      const g2 = getGlobalVert(x2, y2, z2);

      const pairs: Array<[number, number]> = [
        [g0, g1],
        [g1, g2],
        [g2, g0],
      ];
      for (const [a, b] of pairs) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = `${lo}-${hi}`;
        edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      }
    }
  }

  expect(edgeCounts.size).toBeGreaterThan(0);
  for (const [, count] of edgeCounts) {
    expect(count).toBe(2);
  }
}

/**
 * DEFAULT_SCENE parts are separate pieces (meltRadius 0). The mesher suite exercises the fused
 * (melted) parcel, which is what Voxel Remesh and exports mesh.
 */
const PARCEL_MELT_MM = [5.5, 2.2, 2.6, 2.4] as const;
const MELTED_PARCEL: readonly ScenePart[] = DEFAULT_SCENE.map((p, i) => ({
  ...p,
  meltRadius: PARCEL_MELT_MM[i] ?? 2.4,
}));

describe('Surface Nets chunked mesher', () => {
  it('produces a watertight mesh with unit normals on a multi-chunk sphere', () => {
    const sphere: ScenePart[] = [
      {
        id: 'sphere-1',
        shape: 'circle',
        params: { radius: 18, roundness: 18, halfThickness: 18 },
        // Centred near chunk boundary (0,0,0) so multiple chunks are active
        transform: { position: [2, 2, 2], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 2,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
    ];

    const res = buildSceneChunks(sphere, 2.0);
    expect(res.chunks.length).toBeGreaterThan(1);
    assertWatertightAndValid(res.chunks);

    // Seam test: verify boundary vertices appear in >1 chunk with exact matching coordinates
    const coordToChunks = new Map<string, number>();
    for (const c of res.chunks) {
      const seenInChunk = new Set<string>();
      for (let i = 0; i < c.positions.length; i += 3) {
        const k = `${c.positions[i]},${c.positions[i + 1]},${c.positions[i + 2]}`;
        if (!seenInChunk.has(k)) {
          seenInChunk.add(k);
          coordToChunks.set(k, (coordToChunks.get(k) ?? 0) + 1);
        }
      }
    }
    const sharedCount = Array.from(coordToChunks.values()).filter((n) => n > 1).length;
    expect(sharedCount).toBeGreaterThan(0);
  });

  it('has outward-facing triangle winding on a sphere and a subtract scene', () => {
    const sphereCenter: [number, number, number] = [0, 18, 0];
    const sphere: ScenePart[] = [
      {
        id: 'sphere-wind',
        shape: 'circle',
        params: { radius: 14, roundness: 14, halfThickness: 14 },
        transform: { position: sphereCenter, rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 2,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
    ];

    const res = buildSceneChunks(sphere, 1.8);
    expect(res.chunks.length).toBeGreaterThan(0);

    let positive = 0;
    let negative = 0;
    for (const c of res.chunks) {
      for (let t = 0; t < c.indices.length; t += 3) {
        const i0 = (c.indices[t] ?? 0) * 3;
        const i1 = (c.indices[t + 1] ?? 0) * 3;
        const i2 = (c.indices[t + 2] ?? 0) * 3;

        const ax = c.positions[i0] ?? 0;
        const ay = c.positions[i0 + 1] ?? 0;
        const az = c.positions[i0 + 2] ?? 0;
        const bx = c.positions[i1] ?? 0;
        const by = c.positions[i1 + 1] ?? 0;
        const bz = c.positions[i1 + 2] ?? 0;
        const cx = c.positions[i2] ?? 0;
        const cy = c.positions[i2 + 1] ?? 0;
        const cz = c.positions[i2 + 2] ?? 0;

        const centX = (ax + bx + cx) / 3 - sphereCenter[0];
        const centY = (ay + by + cy) / 3 - sphereCenter[1];
        const centZ = (az + bz + cz) / 3 - sphereCenter[2];

        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const acx = cx - ax;
        const acy = cy - ay;
        const acz = cz - az;

        const nx = aby * acz - abz * acy;
        const ny = abz * acx - abx * acz;
        const nz = abx * acy - aby * acx;

        const dot = centX * nx + centY * ny + centZ * nz;
        if (dot > 0) positive++;
        else negative++;
      }
    }
    expect(negative).toBe(0);
    expect(positive).toBeGreaterThan(0);
  });

  it('has outward-facing winding on a subtract cavity', () => {
    const outerCenter: [number, number, number] = [0, 18, 0];
    const cutCenter: [number, number, number] = [0, 18, 12];
    const parts: ScenePart[] = [
      {
        id: 'outer',
        shape: 'circle',
        params: { radius: 14, roundness: 2, halfThickness: 14 },
        transform: { position: outerCenter, rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 2,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
      {
        id: 'cutout',
        shape: 'circle',
        params: { radius: 7, roundness: 1.5, halfThickness: 7 },
        transform: { position: cutCenter, rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 1.5,
        colour: [0.78, 0.4, 0.22],
        operation: 'subtract',
      },
    ];

    const res = buildSceneChunks(parts, 1.8);
    assertWatertightAndValid(res.chunks);

    const grad: [number, number, number] = [0, 0, 0];
    let outward = 0;
    let inward = 0;
    for (const c of res.chunks) {
      for (let t = 0; t < c.indices.length; t += 3) {
        const i0 = (c.indices[t] ?? 0) * 3;
        const i1 = (c.indices[t + 1] ?? 0) * 3;
        const i2 = (c.indices[t + 2] ?? 0) * 3;
        const ax = c.positions[i0] ?? 0;
        const ay = c.positions[i0 + 1] ?? 0;
        const az = c.positions[i0 + 2] ?? 0;
        const bx = c.positions[i1] ?? 0;
        const by = c.positions[i1 + 1] ?? 0;
        const bz = c.positions[i1 + 2] ?? 0;
        const cx = c.positions[i2] ?? 0;
        const cy = c.positions[i2 + 1] ?? 0;
        const cz = c.positions[i2 + 2] ?? 0;

        const mx = (ax + bx + cx) / 3;
        const my = (ay + by + cy) / 3;
        const mz = (az + bz + cz) / 3;

        const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

        computeGradient(parts, mx, my, mz, grad);
        const dot = grad[0] * nx + grad[1] * ny + grad[2] * nz;
        if (dot > 0) outward++;
        else inward++;
      }
    }
    expect(inward).toBe(0);
    expect(outward).toBeGreaterThan(0);
  });

  it('is watertight when a surface crosses an 8-chunk corner', () => {
    // At voxelSize = 1.5, chunkWorldSize = 24 mm; centring at (24, 24, 24) crosses all 8 octants
    const cornerSphere: ScenePart[] = [
      {
        id: 'corner-sphere',
        shape: 'circle',
        params: { radius: 14, roundness: 14, halfThickness: 14 },
        transform: { position: [24, 24, 24], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 2,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
    ];
    const res = buildSceneChunks(cornerSphere, 1.5);
    expect(res.chunks.length).toBeGreaterThanOrEqual(8);
    assertWatertightAndValid(res.chunks);
  });

  it('produces a watertight mesh with sane vertex count on DEFAULT_SCENE', () => {
    const res = buildSceneChunks(MELTED_PARCEL, DRAFT_VOXEL_SIZE);
    expect(res.chunks.length).toBeGreaterThan(0);
    assertWatertightAndValid(res.chunks);

    const totalVerts = res.chunks.reduce((acc, c) => acc + c.positions.length / 3, 0);
    expect(totalVerts).toBeGreaterThan(200);
    expect(totalVerts).toBeLessThan(50000);
  });

  it('resolves front-facing raycast hit to stable partId and expected distance', () => {
    const sphere: ScenePart[] = [
      {
        id: 'sphere-pick',
        shape: 'circle',
        params: { radius: 14, roundness: 2, halfThickness: 14 },
        transform: { position: [0, 18, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 2,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
    ];
    const res = buildSceneChunks(sphere, 1.5);
    // Cast ray from (0, 18, 60) along -Z (0, 0, -1) against front-facing triangles
    const ox = 0;
    const oy = 18;
    const oz = 60;
    const dx = 0;
    const dy = 0;
    const dz = -1;

    let closestT = Infinity;
    let hitPartId: string | null = null;

    for (const c of res.chunks) {
      for (let t = 0; t < c.indices.length; t += 3) {
        const i0 = c.indices[t] ?? 0;
        const i1 = c.indices[t + 1] ?? 0;
        const i2 = c.indices[t + 2] ?? 0;

        const ax = c.positions[i0 * 3] ?? 0;
        const ay = c.positions[i0 * 3 + 1] ?? 0;
        const az = c.positions[i0 * 3 + 2] ?? 0;
        const bx = c.positions[i1 * 3] ?? 0;
        const by = c.positions[i1 * 3 + 1] ?? 0;
        const bz = c.positions[i1 * 3 + 2] ?? 0;
        const cx = c.positions[i2 * 3] ?? 0;
        const cy = c.positions[i2 * 3 + 1] ?? 0;
        const cz = c.positions[i2 * 3 + 2] ?? 0;

        // Möller–Trumbore front-face intersection (det > 0)
        const e1x = bx - ax;
        const e1y = by - ay;
        const e1z = bz - az;
        const e2x = cx - ax;
        const e2y = cy - ay;
        const e2z = cz - az;

        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det <= 1e-8) continue;

        const invDet = 1 / det;
        const tx = ox - ax;
        const ty = oy - ay;
        const tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;

        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;

        const hitT = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (hitT > 0 && hitT < closestT) {
          closestT = hitT;
          const partIdx = c.partIds[i0] ?? 0;
          hitPartId = res.partIdTable[partIdx] ?? null;
        }
      }
    }

    expect(hitPartId).toBe('sphere-pick');
    // Surface is at z = 14..16, so ray from z = 60 hits at distance ~44..46 mm
    expect(closestT).toBeGreaterThan(42);
    expect(closestT).toBeLessThan(48);
  });

  it('produces finite, noise-free cavity on a planar face and non-zero cavity in a groove', () => {
    const flatBox: ScenePart[] = [
      {
        id: 'flat-box',
        shape: 'roundedBox',
        params: { radius: 20, height: 20, roundness: 1, halfThickness: 10 },
        transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 0,
        colour: [0.78, 0.4, 0.22],
        operation: 'add',
      },
    ];
    const flatRes = buildSceneChunks(flatBox, 0.9);
    let flatSamples = 0;
    for (const c of flatRes.chunks) {
      for (let i = 0; i < c.cavity.length; i++) {
        const cav = c.cavity[i] ?? 0;
        expect(Number.isFinite(cav)).toBe(true);
        const nx = c.normals[i * 3] ?? 0;
        const ny = c.normals[i * 3 + 1] ?? 0;
        const nz = c.normals[i * 3 + 2] ?? 0;
        expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true);

        const x = c.positions[i * 3] ?? 0;
        const y = c.positions[i * 3 + 1] ?? 0;
        const z = c.positions[i * 3 + 2] ?? 0;
        if (Math.abs(x) < 10 && Math.abs(y) < 10 && z > 8) {
          expect(Math.abs(cav)).toBeLessThan(1e-3);
          flatSamples++;
        }
      }
    }
    expect(flatSamples).toBeGreaterThan(50);

    // Grooved box: subtract a cylinder/capsule across the front face
    const grooved: ScenePart[] = [
      ...flatBox,
      {
        id: 'groove',
        shape: 'capsule',
        params: { radius: 2.5, height: 12, roundness: 1.5, halfThickness: 2.5 },
        transform: { position: [0, 0, 10], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 1.0,
        colour: [0.78, 0.4, 0.22],
        operation: 'subtract',
      },
    ];
    const grooveRes = buildSceneChunks(grooved, 0.9);
    let minGrooveCavity = 0;
    for (const c of grooveRes.chunks) {
      for (let i = 0; i < c.cavity.length; i++) {
        const x = c.positions[i * 3] ?? 0;
        const y = c.positions[i * 3 + 1] ?? 0;
        const z = c.positions[i * 3 + 2] ?? 0;
        if (Math.abs(x) < 8 && Math.abs(y) < 3 && z > 6 && z < 9.5) {
          const cav = c.cavity[i] ?? 0;
          if (cav < minGrooveCavity) minGrooveCavity = cav;
        }
      }
    }
    expect(minGrooveCavity).toBeLessThan(-0.05);
  });

  it('keeps grounded DEFAULT_SCENE base at y >= -1e-4 with no degenerate triangles', () => {
    const res = buildSceneChunks(MELTED_PARCEL, 0.7);
    assertWatertightAndValid(res.chunks);

    for (const c of res.chunks) {
      for (let i = 0; i < c.positions.length; i += 3) {
        const y = c.positions[i + 1] ?? 0;
        expect(y).toBeGreaterThanOrEqual(-1e-4);
      }
    }
  }, 15_000);
});
