import { describe, expect, it } from 'vitest';
import { documentToSceneParts } from '../document/toSceneParts';
import { getPrintSettings } from '../document/types';
import { evaluateDistance } from '../sdf/evaluate';
import {
  fixMeltFloatingPieces,
  fixScaleToFit,
  measureDocumentBounds,
  setFlattenBase,
} from './autoFixes';
import { analyzePrintability, checkWatertight, findFloatingIslands } from './printChecker';
import {
  PRINT_CHECK_VOXEL_SIZE,
  buildPrintMesh,
  createPrintSpaceSdf,
  type PrintMesh,
  type PrintMeshInput,
} from './printMesh';
import { ball, docOf, slab } from './printTestScenes';

function check(input: PrintMeshInput, plate: readonly [number, number, number] = [100, 100, 100]) {
  const mesh = buildPrintMesh({ voxelSizeMm: PRINT_CHECK_VOXEL_SIZE, ...input });
  const report = analyzePrintability(mesh, createPrintSpaceSdf(input, mesh), plate);
  return { mesh, report };
}

function withIndices(mesh: PrintMesh, indices: Uint32Array): PrintMesh {
  return { ...mesh, indices, triangleCount: indices.length / 3 };
}

describe('print mesh', () => {
  it('is one centred (X = Z = 0), grounded (minY = 0) indexed mesh', () => {
    const { mesh } = check({ parts: [ball('a', 30, 50, -20, 10)] });
    expect(mesh.triangleCount).toBeGreaterThan(100);
    expect(mesh.bounds.min[1]).toBeCloseTo(0, 5);
    expect((mesh.bounds.min[0] + mesh.bounds.max[0]) / 2).toBeCloseTo(0, 3);
    expect((mesh.bounds.min[2] + mesh.bounds.max[2]) / 2).toBeCloseTo(0, 3);
    let minY = Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) minY = Math.min(minY, mesh.positions[i] ?? 0);
    expect(minY).toBeCloseTo(0, 4);
    expect(mesh.partIdTable).toEqual(['a']);
  });

  it('floors the voxel size so a huge model never exceeds the per-axis voxel budget', () => {
    const mesh = buildPrintMesh({ parts: [slab('huge', 0, 0, 0, 900, 5, 5, 1)], voxelSizeMm: 0.5 });
    // 1800 mm / 800 voxels = 2.25 mm floor.
    expect(mesh.voxelSizeMm).toBeGreaterThanOrEqual(2.2);
  });

  it('welds chunk seams: a model spanning several 16-voxel chunks is a single closed manifold', () => {
    const { mesh, report } = check({ parts: [ball('big', 0, 20, 0, 20)] });
    // 40 mm at 0.85 mm ≈ 47 voxels → at least 3 chunks per axis.
    expect(report.watertight).toMatchObject({ ok: true, openEdgeCount: 0, nonManifoldEdgeCount: 0 });
    expect(report.islands.componentCount).toBe(1);
    expect(mesh.vertexCount).toBeGreaterThan(500);
  });
});

describe('Build Plate Fit', () => {
  it('passes a 20 mm sphere on the default 100 mm plate and reports exact dimensions', () => {
    const { report } = check({ parts: [ball('a', 0, 10, 0, 10)] });
    expect(report.plateFit.ok).toBe(true);
    expect(report.plateFit.dimensionsMm[0]).toBeGreaterThan(19.5);
    expect(report.plateFit.dimensionsMm[0]).toBeLessThan(21);
    expect(report.plateFit.maxOverflowMm).toBe(0);
  });

  it('fails a 130 mm slab and reports the per-axis overflow', () => {
    const { report } = check({ parts: [slab('wide', 0, 5, 0, 65, 5, 5, 1)] });
    expect(report.plateFit.ok).toBe(false);
    expect(report.plateFit.overflowMm[0]).toBeGreaterThan(29);
    expect(report.plateFit.overflowMm[1]).toBe(0);
    expect(report.plateFit.maxOverflowMm).toBeCloseTo(report.plateFit.overflowMm[0], 6);
    expect(report.ok).toBe(false);
  });

  it('honours a custom plate size', () => {
    const input = { parts: [ball('a', 0, 10, 0, 10)] };
    const { report } = check(input, [15, 100, 100]);
    expect(report.plateFit.ok).toBe(false);
    expect(report.plateFit.overflowMm[0]).toBeGreaterThan(4);
  });
});

describe('Watertight / Manifold', () => {
  it('counts zero open and non-manifold edges on a clean sphere', () => {
    const { mesh } = check({ parts: [ball('a', 0, 10, 0, 10)] });
    const w = checkWatertight(mesh);
    expect(w.openEdgeCount).toBe(0);
    expect(w.nonManifoldEdgeCount).toBe(0);
    expect(w.ok).toBe(true);
    expect(w.edgeCount).toBe((mesh.triangleCount * 3) / 2);
  });

  it('detects open boundary edges once triangles are removed', () => {
    const { mesh } = check({ parts: [ball('a', 0, 10, 0, 10)] });
    const holed = withIndices(mesh, mesh.indices.slice(0, mesh.indices.length - 6));
    const w = checkWatertight(holed);
    expect(w.openEdgeCount).toBeGreaterThan(0);
    expect(w.ok).toBe(false);
  });

  it('detects non-manifold edges (an edge shared by three triangles)', () => {
    const { mesh } = check({ parts: [ball('a', 0, 10, 0, 10)] });
    const a = mesh.indices[0] ?? 0;
    const b = mesh.indices[1] ?? 0;
    const extra = new Uint32Array(mesh.indices.length + 3);
    extra.set(mesh.indices);
    extra.set([a, b, (a + 7) % mesh.vertexCount], mesh.indices.length);
    const w = checkWatertight(withIndices(mesh, extra));
    expect(w.nonManifoldEdgeCount).toBeGreaterThan(0);
    expect(w.ok).toBe(false);
  });
});

describe('Floating Islands', () => {
  it('flags the second of two separated spheres with centroid + highlight buffers', () => {
    const { mesh, report } = check({
      parts: [ball('left', -25, 10, 0, 10), ball('right', 25, 10, 0, 10)],
    });
    expect(report.islands.componentCount).toBe(2);
    expect(report.islands.floatingIslandCount).toBe(1);
    expect(report.islands.ok).toBe(false);
    const island = report.islands.islands[0];
    expect(island).toBeDefined();
    if (!island) return;
    expect(island.triangleCount).toBeGreaterThan(50);
    expect(island.triangleIndices.length).toBe(island.triangleCount);
    expect(island.positions.length).toBe(island.vertexCount * 3);
    expect(Math.abs(island.centroid[0])).toBeGreaterThan(20);
    expect(island.centroid[1]).toBeGreaterThan(5);
    // Main body + island account for every triangle.
    expect(report.islands.mainTriangleCount + island.triangleCount).toBe(mesh.triangleCount);
  });

  it('reports a single connected model as having no islands', () => {
    const { report } = check({ parts: [ball('a', 0, 10, 0, 10), ball('b', 0, 22, 0, 8)] });
    expect(report.islands.floatingIslandCount).toBe(0);
    expect(findFloatingIslands(buildPrintMesh({ parts: [], voxelSizeMm: 1 })).componentCount).toBe(0);
  });
});

describe('Thin Walls (< 2 mm)', () => {
  it('flags a 1 mm plate and reports the minimum thickness', () => {
    const { report } = check({ parts: [slab('plate', 0, 15, 0, 15, 15, 0.5)] });
    expect(report.thinWalls.ok).toBe(false);
    expect(report.thinWalls.thinVertexCount).toBeGreaterThan(100);
    expect(report.thinWalls.minThicknessMm).not.toBeNull();
    expect(report.thinWalls.minThicknessMm ?? 99).toBeGreaterThan(0.6);
    expect(report.thinWalls.minThicknessMm ?? 99).toBeLessThan(1.4);
    expect(report.thinWalls.thinWallPositions.length).toBe(report.thinWalls.thinWallVertexIndices.length * 3);
  });

  it('passes a thick 20 mm cube', () => {
    const { report } = check({ parts: [slab('cube', 0, 10, 0, 10, 10, 10, 0.5)] });
    expect(report.thinWalls.ok).toBe(true);
    expect(report.thinWalls.thinVertexCount).toBe(0);
    expect(report.thinWalls.minThicknessMm).toBeNull();
    expect(report.thinWalls.probedVertexCount).toBeGreaterThan(100);
  });
});

describe('print-space SDF', () => {
  it('samples the world field through the centring / grounding offset', () => {
    const input: PrintMeshInput = { parts: [ball('a', 30, 50, -20, 10)], voxelSizeMm: 1 };
    const mesh = buildPrintMesh(input);
    const sdf = createPrintSpaceSdf(input, mesh);
    // The sphere centre sits at (0, 10, 0) in print space.
    expect(sdf(0, 10, 0)).toBeLessThan(-9);
    // The offset is derived from the meshed bounds, so it agrees with the world field to ~voxel/10.
    expect(Math.abs(sdf(0, 10, 0) - evaluateDistance(input.parts, 30, 50, -20))).toBeLessThan(0.2);
  });
});

describe('fixScaleToFit', () => {
  const big = docOf([ball('big', 30, 100, -20, 60)]);

  it('shrinks to ≤ 96 mm, centres X/Z and grounds Y', () => {
    const fixed = fixScaleToFit(big);
    expect(fixed).not.toBe(big);
    const mesh = buildPrintMesh({
      parts: documentToSceneParts(fixed),
      voxelSizeMm: PRINT_CHECK_VOXEL_SIZE,
    });
    const dims = [
      mesh.bounds.max[0] - mesh.bounds.min[0],
      mesh.bounds.max[1] - mesh.bounds.min[1],
      mesh.bounds.max[2] - mesh.bounds.min[2],
    ];
    expect(Math.max(...dims)).toBeLessThanOrEqual(96);
    expect(Math.max(...dims)).toBeGreaterThan(90);

    const b = measureDocumentBounds(fixed, PRINT_CHECK_VOXEL_SIZE);
    expect(b).not.toBeNull();
    if (!b) return;
    expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(0, 0);
    expect((b.min[2] + b.max[2]) / 2).toBeCloseTo(0, 0);
    expect(Math.abs(b.min[1])).toBeLessThan(0.6);
  });

  it('scales melt radii with the model and never mutates the input document', () => {
    const before = big.parts[0]?.meltRadius ?? 0;
    const fixed = fixScaleToFit(big);
    expect(big.parts[0]?.meltRadius).toBe(before);
    expect(fixed.parts[0]?.meltRadius ?? 0).toBeLessThan(before);
  });

  it('only re-centres and grounds a model that already fits (no scaling)', () => {
    const small = docOf([ball('s', 40, 30, 10, 10)]);
    const fixed = fixScaleToFit(small);
    expect(fixed.parts[0]?.transform.scale).toEqual([1, 1, 1]);
    const pos = fixed.parts[0]?.transform.position ?? [99, 99, 99];
    expect(pos[0]).toBeCloseTo(0, 0);
    expect(pos[1]).toBeCloseTo(10, 0);
    expect(pos[2]).toBeCloseTo(0, 0);
  });

  it('returns the same document when it is already centred, grounded and small', () => {
    const settled = fixScaleToFit(docOf([ball('s', 40, 30, 10, 10)]));
    expect(fixScaleToFit(settled, 96, { bounds: measureDocumentBounds(settled) ?? undefined })).toBe(settled);
  });

  it('accepts a pre-measured bounds override (worker-measured)', () => {
    const doc = docOf([ball('s', 0, 10, 0, 10)]);
    const fixed = fixScaleToFit(doc, 10, { bounds: { min: [-10, 0, -10], max: [10, 20, 10] } });
    expect(fixed.parts[0]?.transform.scale[0]).toBeCloseTo(0.5, 6);
  });
});

describe('fixMeltFloatingPieces', () => {
  it('reduces floating components to 0 by bridging toward the main body', () => {
    const doc = docOf([
      ball('base', 0, 10, 0, 10),
      ball('floater', 40, 30, 0, 8),
      ball('far', -40, 24, 10, 6),
    ]);
    const before = check({ parts: documentToSceneParts(doc) }).report;
    expect(before.islands.floatingIslandCount).toBe(2);

    const fixed = fixMeltFloatingPieces(doc);
    expect(fixed).not.toBe(doc);
    const after = check({ parts: documentToSceneParts(fixed) }).report;
    expect(after.islands.floatingIslandCount).toBe(0);
    expect(after.islands.componentCount).toBe(1);
    // The pulled parts got a bridging melt radius; the original document is untouched.
    expect(fixed.parts.find((p) => p.id === 'floater')?.meltRadius ?? 0).toBeGreaterThanOrEqual(3);
    expect(doc.parts.find((p) => p.id === 'floater')?.meltRadius).toBe(2);
  });

  it('keeps a mirrored pair symmetric while closing the gap', () => {
    const mirrored = { ...ball('lobe', 26, 10, 0, 6), mirrorX: true };
    const doc = docOf([ball('body', 0, 10, 0, 10), mirrored]);
    expect(check({ parts: documentToSceneParts(doc) }).report.islands.floatingIslandCount).toBe(2);
    const fixed = fixMeltFloatingPieces(doc);
    const after = check({ parts: documentToSceneParts(fixed) }).report;
    expect(after.islands.floatingIslandCount).toBe(0);
    const lobe = fixed.parts.find((p) => p.id === 'lobe');
    expect(lobe?.transform.position[0]).toBeLessThan(26);
    expect(lobe?.transform.position[0] ?? 0).toBeGreaterThan(5);
  });

  it('is a no-op on a connected model', () => {
    const doc = docOf([ball('a', 0, 10, 0, 10), ball('b', 0, 20, 0, 8)]);
    expect(fixMeltFloatingPieces(doc)).toBe(doc);
  });
});

describe('Flatten Base', () => {
  it('setFlattenBase toggles doc.printSettings immutably and defaults to off', () => {
    const doc = docOf([ball('a', 0, 10, 0, 10)]);
    expect(getPrintSettings(doc)).toEqual({ flattenBase: false, plateSizeMm: [100, 100, 100] });
    const on = setFlattenBase(doc, true);
    expect(on).not.toBe(doc);
    expect(doc.printSettings).toBeUndefined();
    expect(getPrintSettings(on).flattenBase).toBe(true);
    expect(setFlattenBase(on, true)).toBe(on);
    expect(setFlattenBase(on, false).printSettings?.flattenBase).toBe(false);
  });

  it('compiles into the live scene (toSceneParts) as a Y = 0 base clip on additive parts only', () => {
    const doc = docOf([ball('a', 0, 10, 0, 10), { ...ball('cut', 0, 15, 0, 3), operation: 'subtract' }]);
    expect(documentToSceneParts(doc).every((p) => p.flattenBaseY === undefined)).toBe(true);
    const flat = documentToSceneParts(setFlattenBase(doc, true));
    expect(flat.find((p) => p.id === 'a')?.flattenBaseY).toBe(0);
    expect(flat.find((p) => p.id === 'cut')?.flattenBaseY).toBeUndefined();
  });

  it('clips cleanly at Y = 0: a sphere sunk 5 mm below the bed loses its underside', () => {
    const parts = [ball('a', 0, 10, 0, 15)];
    const free = buildPrintMesh({ parts, voxelSizeMm: 0.5 });
    const flat = buildPrintMesh({ parts, voxelSizeMm: 0.5, flattenBase: true });
    // Unflattened: full 30 mm ball. Flattened: the part below Y = 0 is cut away (≈ 25 mm tall).
    expect(free.bounds.max[1]).toBeGreaterThan(29.5);
    expect(flat.bounds.max[1]).toBeGreaterThan(24.4);
    expect(flat.bounds.max[1]).toBeLessThan(25.6);

    // A flat footprint: lots of vertices sit exactly on the bed plane.
    let onBed = 0;
    for (let i = 1; i < flat.positions.length; i += 3) if ((flat.positions[i] ?? 1) < 0.02) onBed++;
    expect(onBed).toBeGreaterThan(300);
    // Nothing pokes below the plane, and the clipped mesh stays one watertight solid.
    for (let i = 1; i < flat.positions.length; i += 3) expect(flat.positions[i] ?? 0).toBeGreaterThanOrEqual(-1e-4);
    expect(checkWatertight(flat).ok).toBe(true);
    expect(findFloatingIslands(flat).floatingIslandCount).toBe(0);
  });
});
