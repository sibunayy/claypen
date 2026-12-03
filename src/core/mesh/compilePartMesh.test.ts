import { describe, expect, it } from 'vitest';
import { createPipePart, createShapePart, createSculptedMeshPart } from '../document/factories';
import { unitIcosphere } from './icosphere';
import { buildPartEditableMesh, compilePartMesh, type AssetLookup } from './compilePartMesh';
import { analyzeTopology } from './topology';

const NO_ASSETS: AssetLookup = () => undefined;

describe('compilePartMesh', () => {
  it('returns the identical mesh for an unchanged (shape, params, colour)', () => {
    const part = createShapePart('heart', { id: 'h' }, { size: 12 });
    const a = buildPartEditableMesh(part, NO_ASSETS);
    // Only shape / params / colour are the cache key: moving the part never rebuilds it.
    const moved = { ...part, transform: { ...part.transform, position: [5, 5, 5] as const } };
    expect(buildPartEditableMesh(moved, NO_ASSETS)).toBe(a);
  });

  it('rebuilds when params or colour change (and caches each variant)', () => {
    const part = createShapePart('star', { id: 's' }, { size: 12 });
    const a = buildPartEditableMesh(part, NO_ASSETS);
    const recoloured = { ...part, colour: [0.2, 0.5, 0.8] as const };
    const b = buildPartEditableMesh(recoloured, NO_ASSETS);
    expect(b).not.toBe(a);
    expect(b.colors[0]).toBeCloseTo(0.2, 2);
    expect(buildPartEditableMesh(part, NO_ASSETS)).toBe(a);
    expect(buildPartEditableMesh(recoloured, NO_ASSETS)).toBe(b);
    const reshaped = { ...part, params: { ...part.params, radius: 20 } };
    expect(buildPartEditableMesh(reshaped, NO_ASSETS)).not.toBe(a);
  });

  it('compiles a pipe to a watertight tube', () => {
    const part = createPipePart(
      [
        [0, 0, 0],
        [12, 6, 0],
        [24, 0, 0],
      ],
      { id: 'p', radius: 2.5 },
    );
    const mesh = buildPartEditableMesh(part, NO_ASSETS);
    const topo = analyzeTopology(mesh.positions, mesh.indices);
    expect(topo.openEdges).toBe(0);
    expect(topo.nonManifoldEdges).toBe(0);
  });

  describe('asset-backed meshes', () => {
    const unit = unitIcosphere(2);
    const positions = unit.positions.map((v) => v * 6);
    const asset = { positions, indices: unit.indices };
    const part = createSculptedMeshPart('asset-1', {
      id: 'sc',
      meshMin: [-6, -6, -6],
      meshMax: [6, 6, 6],
      colour: [0.1, 0.2, 0.3],
    });

    it('fills the part colour and computes normals when the asset has none', () => {
      const out = compilePartMesh(part, (id) => (id === 'asset-1' ? asset : undefined));
      expect(out.placeholder).toBe(false);
      expect(out.mesh.colors[0]).toBeCloseTo(0.1, 5);
      expect(out.mesh.colors[2]).toBeCloseTo(0.3, 5);
      const n = out.mesh.normals;
      expect(Math.hypot(n[0]!, n[1]!, n[2]!)).toBeCloseTo(1, 4);
      // The stored asset is never aliased (brushes mutate the compiled copy).
      expect(out.mesh.positions).not.toBe(asset.positions);
    });

    it('preserves stored vertex colours', () => {
      const colors = new Float32Array(positions.length).fill(0.9);
      const out = compilePartMesh(
        { ...part, params: { ...part.params } },
        () => ({ ...asset, colors }),
      );
      expect(out.mesh.colors[0]).toBeCloseTo(0.9, 5);
    });

    it('uses an uncached box placeholder until the asset arrives', () => {
      const missing = createSculptedMeshPart('late', {
        id: 'late',
        meshMin: [-4, -4, -4],
        meshMax: [4, 4, 4],
      });
      const first = compilePartMesh(missing, NO_ASSETS);
      expect(first.placeholder).toBe(true);
      expect(first.mesh.bounds.max[0]).toBeGreaterThan(3);
      const later = compilePartMesh(missing, () => asset);
      expect(later.placeholder).toBe(false);
    });
  });
});
