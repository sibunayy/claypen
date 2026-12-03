import { describe, expect, it } from 'vitest';
import {
  createEyesPart,
  createFreehandPart,
  createLimbPart,
  createPipePart,
  createShapePart,
  createSmilePart,
} from '../document/factories';
import type { DocumentPart } from '../document/types';
import type { ParametricShapeKind } from '../sdf/types';
import { buildProceduralMesh } from './procedural';
import { analyzeTopology, signedVolume } from './topology';

const PARAMETRIC: readonly ParametricShapeKind[] = [
  'circle',
  'roundedBox',
  'star',
  'heart',
  'egg',
  'capsule',
  'triangle',
  'drop',
  'moon',
];

function blobContour(): [number, number][] {
  return Array.from({ length: 40 }, (_, i): [number, number] => {
    const a = (i / 40) * Math.PI * 2;
    const r = 12 + 3 * Math.sin(a * 3);
    return [Math.cos(a) * r, Math.sin(a) * r * 0.8];
  });
}

/** One part per shape kind the mesh engine supports (14 kinds). */
function allKinds(): Array<{ kind: string; part: DocumentPart }> {
  const out: Array<{ kind: string; part: DocumentPart }> = PARAMETRIC.map((kind) => ({
    kind,
    part: createShapePart(kind, { id: kind }, { size: 14 }),
  }));
  out.push(
    { kind: 'freehand', part: createFreehandPart(blobContour(), { id: 'free' }) },
    {
      kind: 'limb',
      part: createLimbPart(
        [
          [0, 0, 0],
          [4, 10, 2],
          [0, 22, 6],
        ],
        { id: 'limb' },
      ),
    },
    {
      kind: 'pipe',
      part: createPipePart(
        [
          [0, 0, 0],
          [10, 8, 0],
          [20, 0, 4],
          [30, 8, 0],
        ],
        { id: 'pipe', radius: 3, endRadius: 2 },
      ),
    },
    { kind: 'eyes', part: createEyesPart({ id: 'eyes', position: [0, 10, 12] }) },
    { kind: 'smile', part: createSmilePart({ id: 'smile', smileMode: 'ribbon' }) },
  );
  return out;
}

function fresh(part: DocumentPart): DocumentPart {
  // New params identity = a cold compile (no contour / SDF cache hit).
  return { ...part, params: { ...part.params } };
}

describe('procedural mesh engine', () => {
  const kinds = allKinds();

  it('covers all 14 shape kinds', () => {
    expect(new Set(kinds.map((k) => k.kind)).size).toBe(14);
  });

  // JIT warm-up so the timing gate measures steady state, not first-call compilation.
  for (const { part } of kinds) buildProceduralMesh(part.shape, fresh(part).params, part.colour);

  for (const { kind, part } of kinds) {
    it(`${kind}: watertight, outward, finite unit normals, < 15 ms`, () => {
      // Best of 3 COLD builds (fresh params each time): the full suite runs in parallel workers,
      // so a single sample can be inflated by CPU contention that has nothing to do with the code.
      let ms = Infinity;
      let mesh: ReturnType<typeof buildProceduralMesh> = null;
      for (let run = 0; run < 3; run++) {
        const p = fresh(part);
        const t0 = performance.now();
        mesh = buildProceduralMesh(p.shape, p.params, p.colour);
        ms = Math.min(ms, performance.now() - t0);
      }
      expect(mesh).not.toBeNull();
      if (!mesh) return;
      console.info(`build ${kind}: ${ms.toFixed(2)} ms, ${mesh.positions.length / 3} verts / ${mesh.indices.length / 3} tris`);
      expect(ms).toBeLessThan(15);

      const topo = analyzeTopology(mesh.positions, mesh.indices);
      expect(topo.openEdges).toBe(0);
      expect(topo.nonManifoldEdges).toBe(0);
      expect(topo.inconsistentEdges).toBe(0);
      expect(topo.degenerateTriangles).toBe(0);
      expect(signedVolume(mesh.positions, mesh.indices)).toBeGreaterThan(0);

      const n = mesh.positions.length / 3;
      expect(mesh.normals.length).toBe(n * 3);
      expect(mesh.colors.length).toBe(n * 3);
      for (let v = 0; v < n; v++) {
        const x = mesh.normals[v * 3]!;
        const y = mesh.normals[v * 3 + 1]!;
        const z = mesh.normals[v * 3 + 2]!;
        expect(Number.isFinite(x + y + z)).toBe(true);
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 4);
      }
      for (const v of mesh.positions) expect(Number.isFinite(v)).toBe(true);
      expect(mesh.bounds.max[0]).toBeGreaterThan(mesh.bounds.min[0]);
      expect(mesh.bounds.max[1]).toBeGreaterThan(mesh.bounds.min[1]);
      expect(mesh.bounds.max[2]).toBeGreaterThan(mesh.bounds.min[2]);
    });
  }

  it('a default Circle is a true 3D sphere (never a flat slab)', () => {
    const circle = createShapePart('circle', { id: 'c' }, { size: 14 });
    const mesh = buildProceduralMesh('circle', circle.params, circle.colour);
    expect(mesh).not.toBeNull();
    if (!mesh) return;
    const w = mesh.bounds.max[0] - mesh.bounds.min[0];
    const h = mesh.bounds.max[1] - mesh.bounds.min[1];
    const d = mesh.bounds.max[2] - mesh.bounds.min[2];
    expect(d / w).toBeGreaterThan(0.95);
    expect(d / w).toBeLessThan(1.05);
    expect(h / w).toBeGreaterThan(0.95);
  });

  it('a default freehand loop inflates into a plump pillow (depth ≈ width of its inscribed disc)', () => {
    const part = createFreehandPart(blobContour(), { id: 'f' });
    const mesh = buildProceduralMesh('freehand', part.params, part.colour);
    expect(mesh).not.toBeNull();
    if (!mesh) return;
    const depth = mesh.bounds.max[2] - mesh.bounds.min[2];
    const width = mesh.bounds.max[0] - mesh.bounds.min[0];
    expect(depth / width).toBeGreaterThan(0.45);
  });

  it('imported / sculpted meshes are left to the asset store', () => {
    expect(buildProceduralMesh('importedMesh', { radius: 1, roundness: 0, halfThickness: 1 }, [1, 1, 1])).toBeNull();
    expect(buildProceduralMesh('sculptedMesh', { radius: 1, roundness: 0, halfThickness: 1 }, [1, 1, 1])).toBeNull();
  });
});
