import { beforeEach, describe, expect, it } from 'vitest';
import { clearMemoryForTests, getAsset } from '../assets/assetStore';
import { createStarterDocument, getPart } from '../core/document/document';
import { remeshTargetIds, sliceTargetIds } from '../core/document/editTargets';
import { createPipePart } from '../core/document/factories';
import { buildPartEditableMesh } from '../core/mesh/compilePartMesh';
import { computeMeshBounds, recomputeAllNormals, type EditableMesh } from '../core/mesh/editableMesh';
import { unitIcosphere } from '../core/mesh/icosphere';
import { sliceMeshByPlane } from '../core/mesh/sliceMesh';
import { buildVoxelRemesh } from '../core/print/voxelRemesh';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { useDocumentStore } from './documentStore';
import { bakePartToSculpt, commitSliceResults } from './meshUndo';
import { useUIStore } from './uiStore';

const store = () => useDocumentStore.getState();

beforeEach(() => {
  clearMemoryForTests();
  store().resetDocument(createStarterDocument());
});

describe('commitVoxelRemesh', () => {
  it('replaces every target with ONE centred sculpted part in a single undo step', () => {
    const before = store().history.present;
    const ids = remeshTargetIds(before, 'all', []);
    expect(ids).toHaveLength(4); // body, lobes + two Cut Outs
    const result = buildVoxelRemesh({ parts: documentToSceneParts(before), voxelSizeMm: 1.4, blendRadiusMm: 2.5 });
    expect(result.triangleCount).toBeGreaterThan(300);

    const id = store().commitVoxelRemesh(result.mesh, ids);
    expect(id).not.toBeNull();
    const after = store().history.present;
    expect(after.parts).toHaveLength(1);
    const part = getPart(after, id!)!;
    expect(part.shape).toBe('sculptedMesh');
    expect(part.params.assetId).toMatch(/^remesh-\d+/);
    expect(store().selectedIds).toEqual([id]);

    // Local vertices are centred: the part sits at the mesh centroid and its AABB straddles the origin.
    const asset = getAsset(part.params.assetId!)!;
    const b = computeMeshBounds(asset.positions);
    expect(Math.abs(b.min[0] + b.max[0])).toBeLessThan(1e-3);
    expect(Math.abs(b.min[1] + b.max[1])).toBeLessThan(1e-3);
    expect(part.transform.position[1]).toBeGreaterThan(5);
    expect(asset.colors?.length).toBe(asset.positions.length);
    // World bounds are unchanged by the re-centring.
    expect(part.transform.position[0] + b.min[0]).toBeCloseTo(result.mesh.bounds.min[0], 2);
    expect(part.transform.position[1] + b.max[1]).toBeCloseTo(result.mesh.bounds.max[1], 2);

    expect(store().history.past).toHaveLength(1);
    expect(store().history.past[0]?.label).toBe('Voxel Remesh');
    store().undo();
    expect(store().history.present).toBe(before);
    expect(store().history.present.parts).toHaveLength(4);
    store().redo();
    expect(store().history.present.parts).toHaveLength(1);
  });

  it('only fuses the listed parts and keeps the rest', () => {
    const doc = store().history.present;
    const ids = ['parcel-body', 'parcel-lobes'];
    const wanted = new Set(ids);
    const parts = documentToSceneParts(doc).filter((p) => wanted.has(p.id));
    const result = buildVoxelRemesh({ parts, voxelSizeMm: 1.4, blendRadiusMm: 2 });
    store().commitVoxelRemesh(result.mesh, ids);
    const after = store().history.present;
    expect(after.parts.map((p) => p.id).filter((id) => id.startsWith('parcel-press'))).toHaveLength(2);
    expect(after.parts).toHaveLength(3);
    expect(after.parts[0]?.shape).toBe('sculptedMesh'); // sits where the first fused part was
  });

  it('ignores an empty mesh', () => {
    const empty: EditableMesh = {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint32Array(0),
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    };
    expect(store().commitVoxelRemesh(empty, ['parcel-body'])).toBeNull();
    expect(store().history.past).toHaveLength(0);
  });
});

describe('edit targets', () => {
  it('slice targets are the selected unlocked clay, else every unlocked visible clay part', () => {
    const doc = store().history.present;
    expect(sliceTargetIds(doc, [])).toEqual(['parcel-body', 'parcel-lobes']); // Cut Outs never
    expect(sliceTargetIds(doc, ['parcel-lobes'])).toEqual(['parcel-lobes']);
    store().toggleLocked('parcel-lobes');
    expect(sliceTargetIds(store().history.present, [])).toEqual(['parcel-body']);
    expect(sliceTargetIds(store().history.present, ['parcel-lobes'])).toEqual([]);
  });

  it('remesh scope honours the selection and skips locked parts', () => {
    const doc = store().history.present;
    expect(remeshTargetIds(doc, 'selected', ['parcel-body'])).toEqual(['parcel-body']);
    expect(remeshTargetIds(doc, 'selected', [])).toEqual([]);
    store().toggleLocked('parcel-body');
    expect(remeshTargetIds(store().history.present, 'all', [])).not.toContain('parcel-body');
  });
});

function ballMesh(r: number): EditableMesh {
  const unit = unitIcosphere(3);
  const positions = unit.positions.map((v) => v * r);
  const indices = unit.indices.slice();
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: new Float32Array(positions.length).fill(0.5),
    indices,
    bounds: computeMeshBounds(positions),
  };
}

describe('commitSliceResults', () => {
  it('Trim: the part becomes its trimmed sculpted mesh in ONE undo step', () => {
    const before = store().history.present;
    const mesh = buildPartEditableMesh(getPart(before, 'parcel-body')!, () => undefined);
    const cut = sliceMeshByPlane(mesh, [0, 1, 0], 3, 'trim'); // local y = 3 cuts through the body
    expect(cut.kept).not.toBeNull();
    expect(cut.kept).not.toBe(mesh);
    const summary = commitSliceResults([{ partId: 'parcel-body', kept: cut.kept, discarded: null }], 'trim');
    expect(summary).not.toBeNull();
    const part = getPart(store().history.present, 'parcel-body')!;
    expect(part.shape).toBe('sculptedMesh');
    expect(store().history.past).toHaveLength(1);
    expect(store().history.past[0]?.label).toBe('Trim Clay');
    store().undo();
    expect(store().history.present).toBe(before);
  });

  it('Trim of a fully discarded part removes it', () => {
    const before = store().history.present;
    commitSliceResults([{ partId: 'parcel-lobes', kept: null, discarded: null }], 'trim');
    expect(getPart(store().history.present, 'parcel-lobes')).toBeUndefined();
    store().undo();
    expect(store().history.present).toBe(before);
  });

  it('Split: two independent, re-centred sculpted parts; the new piece is selected; Undo restores', () => {
    const before = store().history.present;
    const body = getPart(before, 'parcel-body')!;
    const mesh = buildPartEditableMesh(body, () => undefined);
    const cut = sliceMeshByPlane(mesh, [1, 0, 0], 0, 'split');
    expect(cut.kept && cut.discarded).toBeTruthy();
    const summary = commitSliceResults([{ partId: 'parcel-body', kept: cut.kept, discarded: cut.discarded }], 'split');
    expect(summary).toMatchObject({ created: 1 });

    const after = store().history.present;
    expect(after.parts).toHaveLength(before.parts.length + 1);
    const a = getPart(after, 'parcel-body')!;
    const b = getPart(after, summary!.selectedId!)!;
    expect(a.shape).toBe('sculptedMesh');
    expect(b.shape).toBe('sculptedMesh');
    expect(a.params.assetId).not.toBe(b.params.assetId);
    expect(store().selectedIds).toEqual([b.id]);
    // Each piece is centred on its own pivot and the pieces sit on opposite sides of x = 0.
    for (const p of [a, b]) {
      const bounds = computeMeshBounds(getAsset(p.params.assetId!)!.positions);
      expect(Math.abs(bounds.min[0] + bounds.max[0])).toBeLessThan(1e-3);
    }
    expect(Math.sign(a.transform.position[0])).not.toBe(Math.sign(b.transform.position[0]));
    expect(store().history.past).toHaveLength(1);
    expect(store().history.past[0]?.label).toBe('Split Clay');

    store().undo();
    expect(store().history.present).toBe(before);
    store().redo();
    expect(store().history.present.parts).toHaveLength(before.parts.length + 1);
  });

  it('returns null when nothing sliced', () => {
    expect(commitSliceResults([], 'split')).toBeNull();
    const m = ballMesh(5);
    expect(sliceMeshByPlane(m, [0, 0, 1], -50, 'split').kept).toBe(m);
  });
});

describe('bake pipe', () => {
  it('turns a pipe into a sculpted mesh in one undo step', () => {
    const pipe = createPipePart(
      [
        [-14, 0, 0],
        [0, 8, 3],
        [14, 0, -2],
      ],
      { id: 'pipe-1', radius: 3, endRadius: 2, position: [0, 20, 0] },
    );
    store().addPart(pipe);
    const afterAdd = store().history.present;
    expect(bakePartToSculpt('pipe-1', 'Bake Pipe')).toBe(true);
    const baked = getPart(store().history.present, 'pipe-1')!;
    expect(baked.shape).toBe('sculptedMesh');
    expect(getAsset(baked.params.assetId!)!.triangleCount).toBeGreaterThan(100);
    expect(store().history.past.at(-1)?.label).toBe('Bake Pipe');
    store().undo();
    expect(store().history.present).toBe(afterAdd);
    // Already-baked / missing parts are ignored.
    store().redo();
    expect(bakePartToSculpt('pipe-1', 'Bake Pipe')).toBe(false);
    expect(bakePartToSculpt('nope', 'x')).toBe(false);
  });
});

describe('Slice / Pipe / Remesh UI state', () => {
  it('has the spec defaults and clamps ranges', () => {
    const ui = useUIStore.getState();
    expect(ui.sliceMode).toBe('trim');
    expect(ui.sliceFlip).toBe(false);
    expect(ui.pipeRadius).toBe(5);
    expect(ui.pipeEndRadius).toBe(5);
    expect(ui.remeshDetailMm).toBe(1.0);
    expect(ui.remeshBlendMm).toBe(2.5);
    ui.setPipeRadius(99);
    expect(useUIStore.getState().pipeRadius).toBe(18);
    ui.setPipeEndRadius(0);
    expect(useUIStore.getState().pipeEndRadius).toBe(1.5);
    ui.setRemeshDetailMm(0.1);
    expect(useUIStore.getState().remeshDetailMm).toBe(0.6);
    ui.setRemeshBlendMm(50);
    expect(useUIStore.getState().remeshBlendMm).toBe(6);
    ui.setPipeRadius(5);
    ui.setPipeEndRadius(5);
    ui.setRemeshDetailMm(1);
    ui.setRemeshBlendMm(2.5);
  });

  it('openTool3D flips the rail to 3D so the tool section is visible', () => {
    useUIStore.setState({ viewMode: 'split', compact: false, railContext: '2d', activeTool3D: 'select' });
    useUIStore.getState().openTool3D('remesh');
    const s = useUIStore.getState();
    expect(s.activeTool3D).toBe('remesh');
    expect(s.railContext).toBe('3d');
    useUIStore.setState({ viewMode: '2d' });
    useUIStore.getState().openTool3D('slice');
    expect(useUIStore.getState().viewMode).toBe('split');
    useUIStore.setState({ compact: true, compactFocus: '2d' });
    useUIStore.getState().openTool3D('pipe');
    expect(useUIStore.getState().compactFocus).toBe('3d');
    useUIStore.setState({ compact: false, viewMode: 'split', activeTool3D: 'select' });
  });
});
