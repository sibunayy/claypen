import { describe, expect, it } from 'vitest';
import { hashArrayBuffer, parseStl } from '../io/stlParser';
import { checkWatertight, findFloatingIslands } from '../print/printChecker';
import { buildPrintMesh } from '../print/printMesh';
import { ball } from '../print/printTestScenes';
import { projectPart } from '../projection/project2d';
import { buildMeshBvh, closestPointOnTriangle } from './bvh';
import { computePartBounds } from './bounds';
import { evaluateDistance } from './evaluate';
import { resolveImportedMeshes, sdLocalBox } from './importedMesh';
import { sminPoly } from './ops';
import type { ScenePart } from './types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

interface RawMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

/** Closed, outward-CCW box mesh (8 verts / 12 tris) spanning [min, max]. */
function boxMesh(min: [number, number, number], max: [number, number, number]): RawMesh {
  const positions = new Float32Array(24);
  for (let i = 0; i < 8; i++) {
    positions[i * 3] = i & 1 ? max[0] : min[0];
    positions[i * 3 + 1] = i & 2 ? max[1] : min[1];
    positions[i * 3 + 2] = i & 4 ? max[2] : min[2];
  }
  const quads = [
    [0, 4, 6, 2], // -X
    [1, 3, 7, 5], // +X
    [0, 1, 5, 4], // -Y
    [2, 6, 7, 3], // +Y
    [0, 2, 3, 1], // -Z
    [4, 5, 7, 6], // +Z
  ] as const;
  const idx: number[] = [];
  for (const [a, b, c, d] of quads) idx.push(a, b, c, a, c, d);
  return { positions, indices: Uint32Array.from(idx) };
}

/** UV sphere mesh (closed, outward CCW). */
function sphereMesh(radius: number, rings: number, segs: number): RawMesh {
  const pos: number[] = [0, radius, 0];
  for (let r = 1; r < rings; r++) {
    const phi = (r / rings) * Math.PI;
    for (let s = 0; s < segs; s++) {
      const theta = (s / segs) * Math.PI * 2;
      pos.push(
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta),
      );
    }
  }
  pos.push(0, -radius, 0);
  const bottom = (pos.length / 3) - 1;
  const idx: number[] = [];
  const ring = (r: number, s: number): number => 1 + (r - 1) * segs + (s % segs);
  for (let s = 0; s < segs; s++) idx.push(0, ring(1, s + 1), ring(1, s));
  for (let r = 1; r < rings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = ring(r, s);
      const b = ring(r, s + 1);
      const c = ring(r + 1, s + 1);
      const d = ring(r + 1, s);
      idx.push(a, b, c, a, c, d);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(bottom, ring(rings - 1, s), ring(rings - 1, s + 1));
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

function writeBinaryStl(mesh: RawMesh, header: string = 'binary test'): ArrayBuffer {
  const tris = mesh.indices.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50);
  const view = new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode(header).subarray(0, 80), 0);
  view.setUint32(80, tris, true);
  for (let t = 0; t < tris; t++) {
    const o = 84 + t * 50;
    for (let v = 0; v < 3; v++) {
      const i = (mesh.indices[t * 3 + v] ?? 0) * 3;
      for (let k = 0; k < 3; k++) view.setFloat32(o + 12 + v * 12 + k * 4, mesh.positions[i + k] ?? 0, true);
    }
  }
  return buf;
}

function writeAsciiStl(mesh: RawMesh): ArrayBuffer {
  const lines = ['solid test'];
  for (let t = 0; t < mesh.indices.length / 3; t++) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (let v = 0; v < 3; v++) {
      const i = (mesh.indices[t * 3 + v] ?? 0) * 3;
      lines.push(
        `      vertex ${mesh.positions[i]?.toExponential(6)} ${mesh.positions[i + 1]?.toExponential(6)} ${mesh.positions[i + 2]?.toExponential(6)}`,
      );
    }
    lines.push('    endloop', '  endfacet');
  }
  lines.push('endsolid test');
  const bytes = new TextEncoder().encode(lines.join('\n'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Deterministic pseudo-random in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const BOX_MIN: [number, number, number] = [10, 20, 30];
const BOX_MAX: [number, number, number] = [20, 40, 70]; // 10 × 20 × 40 mm

// ---------------------------------------------------------------------------
// STL parsing
// ---------------------------------------------------------------------------

describe('STL parser', () => {
  const source = boxMesh(BOX_MIN, BOX_MAX);

  it.each([
    ['binary', writeBinaryStl(source)],
    ['ascii', writeAsciiStl(source)],
  ] as const)('round-trips a watertight box (%s)', (format, buffer) => {
    const parsed = parseStl(buffer);
    expect(parsed.format).toBe(format);
    expect(parsed.triangleCount).toBe(12);
    expect(parsed.positions.length / 3).toBe(8); // welded
    expect(parsed.indices).toHaveLength(36);
    expect([...parsed.sizeMm]).toEqual([10, 20, 40]);
    expect([...parsed.rawBounds.min]).toEqual(BOX_MIN);
    expect([...parsed.rawBounds.max]).toEqual(BOX_MAX);
    // Centred: true mm dimensions, origin at the mesh centre.
    expect([...parsed.bounds.min]).toEqual([-5, -10, -20]);
    expect([...parsed.bounds.max]).toEqual([5, 10, 20]);
    expect([...parsed.centre]).toEqual([15, 30, 50]);
    expect(parsed.assetId).toMatch(/^stl-[0-9a-f]{16}$/);
    // Welded mesh is a closed manifold.
    expect(buildMeshBvh('t', parsed.positions, parsed.indices).closed).toBe(true);
  });

  it('detects binary STLs whose 80-byte header starts with "solid"', () => {
    const parsed = parseStl(writeBinaryStl(source, 'solid exported by some CAD tool'));
    expect(parsed.format).toBe('binary');
    expect(parsed.triangleCount).toBe(12);
  });

  it('can ground the base on Y = 0 and convert Z-up files to Y-up', () => {
    const grounded = parseStl(writeBinaryStl(source), { groundBase: true });
    expect(grounded.bounds.min[1]).toBe(0);
    expect(grounded.bounds.max[1]).toBe(20);
    const yUp = parseStl(writeBinaryStl(source), { zUpToYUp: true });
    expect([...yUp.sizeMm]).toEqual([10, 40, 20]); // file Z (40) is now height
  });

  it('hashes content deterministically', () => {
    const a = hashArrayBuffer(writeBinaryStl(source));
    expect(hashArrayBuffer(writeBinaryStl(source))).toBe(a);
    expect(hashArrayBuffer(writeAsciiStl(source))).not.toBe(a);
    const moved = boxMesh([10, 20, 31], BOX_MAX);
    expect(hashArrayBuffer(writeBinaryStl(moved))).not.toBe(a);
    expect(parseStl(writeBinaryStl(source)).assetId).toBe(a);
  });

  it('rejects unreadable files with a friendly error', () => {
    expect(() => parseStl(new ArrayBuffer(4))).toThrow(/too small/);
    expect(() => parseStl(new TextEncoder().encode('solid empty\nendsolid empty\n padding...').buffer as ArrayBuffer)).toThrow(
      /No triangles/,
    );
  });
});

// ---------------------------------------------------------------------------
// BVH exact signed distance
// ---------------------------------------------------------------------------

describe('BVH signed distance', () => {
  const box = boxMesh(BOX_MIN, BOX_MAX);
  const bvh = buildMeshBvh('box', box.positions, box.indices);
  const exact = (x: number, y: number, z: number): number => sdLocalBox(x, y, z, BOX_MIN, BOX_MAX);

  it('matches the exact box SDF inside, on the surface, outside and on the diagonal', () => {
    expect(bvh.closed).toBe(true);
    expect(bvh.signedVolume).toBeCloseTo(10 * 20 * 40, 3);
    const probes: Array<[number, number, number]> = [
      [15, 30, 50], // centre
      [12, 25, 35], // inside, near a corner
      [10, 30, 50], // on the -X face
      [20, 40, 70], // on a corner
      [25, 30, 50], // outside, +X
      [15, 30, 100], // outside, +Z
      [0, 0, 0], // far diagonal
      [25, 45, 75], // diagonal off a corner: √(5²+5²+5²)
      [15, 45, 75], // off an edge
      [-100, 200, 1000],
    ];
    for (const [x, y, z] of probes) {
      expect(bvh.querySignedDistance(x, y, z)).toBeCloseTo(exact(x, y, z), 4);
    }
    expect(bvh.querySignedDistance(15, 30, 50)).toBeCloseTo(-5, 5);
    expect(bvh.querySignedDistance(25, 45, 75)).toBeCloseTo(Math.sqrt(75), 5);
    expect(bvh.querySignedDistance(10, 30, 50)).toBeCloseTo(0, 6);
    expect(bvh.queryDistance(15, 30, 50)).toBeCloseTo(5, 5);
  });

  it('agrees with the box SDF on 2 000 random points (sign + magnitude)', () => {
    const rand = rng(7);
    for (let i = 0; i < 2000; i++) {
      const x = -20 + rand() * 70;
      const y = -10 + rand() * 80;
      const z = 0 + rand() * 100;
      expect(bvh.querySignedDistance(x, y, z)).toBeCloseTo(exact(x, y, z), 3);
    }
  });

  it('gets the sign right for reversed (inside-out) winding', () => {
    const flipped = Uint32Array.from(box.indices);
    for (let t = 0; t < flipped.length; t += 3) {
      const b = flipped[t + 1] ?? 0;
      flipped[t + 1] = flipped[t + 2] ?? 0;
      flipped[t + 2] = b;
    }
    const inv = buildMeshBvh('inv', box.positions, flipped);
    expect(inv.signedVolume).toBeLessThan(0);
    expect(inv.querySignedDistance(15, 30, 50)).toBeCloseTo(-5, 5);
    expect(inv.querySignedDistance(40, 30, 50)).toBeCloseTo(20, 5);
  });

  it('falls back to ray-cast parity on an open mesh and never returns NaN', () => {
    const open = box.indices.slice(0, box.indices.length - 6); // drop the +Z quad
    const holed = buildMeshBvh('open', box.positions, open);
    expect(holed.closed).toBe(false);
    for (const p of [[15, 30, 50], [15, 30, 60], [40, 30, 50], [12, 22, 32]] as const) {
      expect(Number.isFinite(holed.querySignedDistance(p[0], p[1], p[2]))).toBe(true);
    }
    expect(holed.querySignedDistance(40, 30, 50)).toBeGreaterThan(0);
  });

  it('prunes correctly: BVH distance equals brute-force closest triangle on a 1 000-triangle sphere', () => {
    const sphere = sphereMesh(10, 20, 25);
    const tris = sphere.indices.length / 3;
    expect(tris).toBeGreaterThan(900);
    const sb = buildMeshBvh('sphere', sphere.positions, sphere.indices);
    expect(sb.closed).toBe(true);
    expect(sb.nodeCount).toBeGreaterThan(100);
    const rand = rng(99);
    const hit = { distSq: 0, x: 0, y: 0, z: 0, region: 0 };
    for (let i = 0; i < 300; i++) {
      const px = (rand() - 0.5) * 40;
      const py = (rand() - 0.5) * 40;
      const pz = (rand() - 0.5) * 40;
      let best = Infinity;
      for (let t = 0; t < tris; t++) {
        const a = (sphere.indices[t * 3] ?? 0) * 3;
        const b = (sphere.indices[t * 3 + 1] ?? 0) * 3;
        const c = (sphere.indices[t * 3 + 2] ?? 0) * 3;
        const p = sphere.positions;
        closestPointOnTriangle(
          px, py, pz,
          p[a] ?? 0, p[a + 1] ?? 0, p[a + 2] ?? 0,
          p[b] ?? 0, p[b + 1] ?? 0, p[b + 2] ?? 0,
          p[c] ?? 0, p[c + 1] ?? 0, p[c + 2] ?? 0,
          hit,
        );
        best = Math.min(best, hit.distSq);
      }
      expect(sb.queryDistance(px, py, pz)).toBeCloseTo(Math.sqrt(best), 5);
      // And it behaves like a sphere SDF (the mesh is inscribed, so within a small chord error).
      expect(Math.abs(sb.querySignedDistance(px, py, pz) - (Math.hypot(px, py, pz) - 10))).toBeLessThan(0.4);
    }
  });
});

// ---------------------------------------------------------------------------
// Imported mesh in the SDF scene (Melt / Cut Out / transforms)
// ---------------------------------------------------------------------------

function importedBox(id: string, bvh: ReturnType<typeof buildMeshBvh> | undefined): ScenePart {
  // Centred 10 × 10 × 10 cube asset, placed at (0, 10, 0).
  return {
    id,
    shape: 'importedMesh',
    params: {
      radius: 5,
      roundness: 0,
      halfThickness: 5,
      assetId: 'cube',
      meshMin: [-5, -5, -5],
      meshMax: [5, 5, 5],
    },
    transform: { position: [0, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    meltRadius: 3,
    colour: [0.2, 0.6, 0.9],
    operation: 'add',
    ...(bvh ? { bvh } : {}),
  };
}

describe('importedMesh parts', () => {
  const cube = boxMesh([-5, -5, -5], [5, 5, 5]);
  const cubeBvh = buildMeshBvh('cube', cube.positions, cube.indices);

  it('evaluates the exact mesh distance through the part transform (move / scale / rotate)', () => {
    const part = importedBox('imp', cubeBvh);
    expect(evaluateDistance([part], 0, 10, 0)).toBeCloseTo(-5, 4);
    expect(evaluateDistance([part], 12, 10, 0)).toBeCloseTo(7, 4);

    const scaled: ScenePart = { ...part, transform: { ...part.transform, scale: [2, 2, 2] } };
    expect(evaluateDistance([scaled], 20, 10, 0)).toBeCloseTo(10, 4); // face at x = 10, point 10 away

    const spun: ScenePart = { ...part, transform: { ...part.transform, rotation: [0, Math.PI / 4, 0] } };
    // A cube turned 45° about Y reaches 5·√2 along X.
    expect(evaluateDistance([spun], 5 * Math.SQRT2 + 3, 10, 0)).toBeCloseTo(3, 3);
  });

  it('falls back to its bounding box until the BVH is attached, then resolves from a registry', () => {
    const bare = importedBox('imp', undefined);
    expect(evaluateDistance([bare], 0, 10, 0)).toBeCloseTo(-5, 5);
    expect(evaluateDistance([bare], 12, 10, 0)).toBeCloseTo(7, 5);

    const registry = new Map([['cube', cubeBvh]]);
    const resolved = resolveImportedMeshes([bare, ball('b', 0, 0, 0, 3)], registry);
    expect(resolved[0]?.bvh).toBe(cubeBvh);
    expect(resolved[1]?.bvh).toBeUndefined();
    expect(resolveImportedMeshes([ball('b', 0, 0, 0, 3)], registry)).toHaveLength(1);
    const same = [ball('b', 0, 0, 0, 3)];
    expect(resolveImportedMeshes(same, registry)).toBe(same);
    expect(resolveImportedMeshes([bare], new Map())[0]?.bvh).toBeUndefined();
  });

  it('melts smoothly with a native ClayPen sphere', () => {
    const cubePart = importedBox('imp', cubeBvh);
    // Sphere beside the cube with a small gap: only the smooth union can bridge them.
    const sphere: ScenePart = { ...ball('orb', 11, 10, 0, 4), meltRadius: 4 };
    const dCube = evaluateDistance([cubePart], 6, 10, 0);
    const dSphere = evaluateDistance([sphere], 6, 10, 0);
    const blended = evaluateDistance([cubePart, sphere], 6, 10, 0);
    expect(blended).toBeLessThan(Math.min(dCube, dSphere)); // melt adds material in the crease
    expect(blended).toBeCloseTo(sminPoly(dCube, dSphere, 4).distance, 6);

    const mesh = buildPrintMesh({ parts: [cubePart, sphere], voxelSizeMm: 0.6 });
    expect(checkWatertight(mesh).ok).toBe(true);
    expect(findFloatingIslands(mesh).componentCount).toBe(1);
    expect(mesh.partIdTable).toEqual(['imp', 'orb']);
  });

  it('is cut cleanly by a subtractive native sphere (Cut Out)', () => {
    const cubePart = importedBox('imp', cubeBvh);
    const cutter: ScenePart = { ...ball('hole', 0, 15, 0, 3), operation: 'subtract', meltRadius: 0.5 };
    expect(evaluateDistance([cubePart], 0, 14, 0)).toBeLessThan(0);
    expect(evaluateDistance([cubePart, cutter], 0, 14, 0)).toBeGreaterThan(0); // carved away
    expect(evaluateDistance([cubePart, cutter], -4, 6, -4)).toBeLessThan(0); // untouched corner

    const whole = buildPrintMesh({ parts: [cubePart], voxelSizeMm: 0.5 });
    const cut = buildPrintMesh({ parts: [cubePart, cutter], voxelSizeMm: 0.5 });
    expect(checkWatertight(cut).ok).toBe(true);
    expect(cut.triangleCount).toBeGreaterThan(whole.triangleCount); // the cavity adds surface
    expect(findFloatingIslands(cut).floatingIslandCount).toBe(0);
  });

  it('meshes a BVH part into a closed cube of the right size', () => {
    const mesh = buildPrintMesh({ parts: [importedBox('imp', cubeBvh)], voxelSizeMm: 0.5 });
    const dims = [0, 1, 2].map((k) => mesh.bounds.max[k]! - mesh.bounds.min[k]!);
    for (const d of dims) expect(d).toBeCloseTo(10, 0);
    expect(checkWatertight(mesh).ok).toBe(true);
  });

  it('has bounds and a 2D silhouette without the mesh, and a real hull once geometry is registered', () => {
    const part = importedBox('imp', undefined);
    const b = computePartBounds(part);
    expect(b.minX).toBeCloseTo(-5, 6);
    expect(b.maxY).toBeCloseTo(15, 6);

    const noGeo = projectPart(part, 'front');
    expect(noGeo.bounds).toMatchObject({ minU: -5, maxU: 5, minV: 5, maxV: 15 });
    expect(noGeo.bodies[0]?.pieces[0]?.length).toBeGreaterThanOrEqual(4);

    // A tetra-ish asset with a slanted silhouette: the hull must follow the real vertices.
    const wedge = {
      positions: Float32Array.from([-5, -5, 0, 5, -5, 0, 0, 5, 0, 0, 0, 3]),
    };
    const withGeo = projectPart(part, 'front', new Map([['cube', wedge]]));
    expect(withGeo.bounds).toMatchObject({ minU: -5, maxU: 5, minV: 5, maxV: 15 });
    expect(withGeo.bodies[0]?.pieces[0]).toHaveLength(3); // triangle hull, not the box
    // Once registered it is cached; the box fallback is never memoised.
    expect(projectPart(part, 'front')).not.toBe(withGeo);
  });
});
