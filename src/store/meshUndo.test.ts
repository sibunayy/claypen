import { beforeEach, describe, expect, it } from 'vitest';
import { clearMemoryForTests, getAsset, hasAsset, putAsset, persistAssets } from '../assets/assetStore';
import { createStarterDocument, getPart } from '../core/document/document';
import { computeMeshBounds, fillUniformColors, recomputeAllNormals, type EditableMesh } from '../core/mesh/editableMesh';
import { unitIcosphere } from '../core/mesh/icosphere';
import { parseProjectJson, projectToText, serializeProjectJson } from '../io/projectJson';
import { useDocumentStore } from './documentStore';
import { collectSculptGarbage, commitMeshStroke, newSculptAssetId } from './meshUndo';

const PART = 'parcel-body';
const doc = () => useDocumentStore.getState();

function liveMesh(scale = 20): EditableMesh {
  const unit = unitIcosphere(2);
  const positions = unit.positions.map((v) => v * scale);
  const indices = unit.indices.slice();
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: fillUniformColors(positions.length / 3, [0.8, 0.4, 0.2]),
    indices,
    bounds: computeMeshBounds(positions),
  };
}

beforeEach(() => {
  clearMemoryForTests();
  doc().resetDocument(createStarterDocument());
});

describe('commitMeshStroke', () => {
  it('promotes a parametric part to a sculptedMesh as ONE undo step and snapshots the mesh', () => {
    const mesh = liveMesh();
    const adopted: string[] = [];
    expect(commitMeshStroke(PART, mesh, 'Pull Clay', (p) => adopted.push(p.shape))).toBe(true);
    expect(adopted).toEqual(['sculptedMesh']);

    const part = getPart(doc().history.present, PART)!;
    expect(part.shape).toBe('sculptedMesh');
    expect(part.sourceKind).toBe('roundedBox'); // remembers what it was drawn as
    expect(part.params.meshMax?.[0]).toBeCloseTo(20, 3);
    const asset = getAsset(part.params.assetId!)!;
    expect(asset.positions).not.toBe(mesh.positions); // a copy: the live mesh keeps mutating
    expect(asset.indices).toBe(mesh.indices); // immutable topology is shared
    expect(asset.colors?.length).toBe(mesh.colors.length);
    expect(doc().history.past.length).toBe(1);
    expect(doc().history.past[0]?.label).toBe('Pull Clay');
  });

  it('keeps undo / redo bit-for-bit across parametric edits and mixed strokes', () => {
    const start = doc().history.present;
    doc().commitMeshEdit(PART, { name: 'Renamed' }, 'Rename'); // a plain edit first
    const afterRename = doc().history.present;

    const m1 = liveMesh(20);
    commitMeshStroke(PART, m1, 'Pull Clay');
    const v1 = getPart(doc().history.present, PART)!.params.assetId!;
    const m2 = liveMesh(24); // a second stroke on the now-sculpted part
    commitMeshStroke(PART, m2, 'Paint');
    const v2 = getPart(doc().history.present, PART)!.params.assetId!;
    expect(v2).not.toBe(v1);
    expect(doc().history.past.map((e) => e.label)).toEqual(['Rename', 'Pull Clay', 'Paint']);

    doc().undo();
    expect(getPart(doc().history.present, PART)!.params.assetId).toBe(v1);
    doc().undo();
    expect(doc().history.present).toBe(afterRename);
    expect(getPart(doc().history.present, PART)!.shape).toBe('roundedBox');
    doc().undo();
    expect(doc().history.present).toBe(start);

    doc().redo();
    doc().redo();
    doc().redo();
    expect(getPart(doc().history.present, PART)!.params.assetId).toBe(v2);
    expect(hasAsset(v1) && hasAsset(v2)).toBe(true);
    expect(Array.from(getAsset(v2)!.positions)).toEqual(Array.from(m2.positions));
  });

  it('returns false for a part that no longer exists', () => {
    expect(commitMeshStroke('ghost', liveMesh(), 'Pull Clay')).toBe(false);
    expect(doc().history.past.length).toBe(0);
  });
});

describe('sculpt asset memory', () => {
  it('ids are unique and recognisable', () => {
    const a = newSculptAssetId('p');
    const b = newSculptAssetId('p');
    expect(a).not.toBe(b);
    expect(a.startsWith('sculpt-p-')).toBe(true);
  });

  it('frees only unreferenced, unpersisted sculpt versions', () => {
    commitMeshStroke(PART, liveMesh(20), 'Pull Clay');
    const v1 = getPart(doc().history.present, PART)!.params.assetId!;
    putAsset(
      { assetId: 'sculpt-orphan-1', name: 'orphan', positions: new Float32Array(9), indices: new Uint32Array(3), bounds: { min: [0, 0, 0], max: [1, 1, 1] }, triangleCount: 1 },
      { persist: false },
    );
    putAsset(
      { assetId: 'sculpt-saved-1', name: 'saved', positions: new Float32Array(9), indices: new Uint32Array(3), bounds: { min: [0, 0, 0], max: [1, 1, 1] }, triangleCount: 1 },
      { persist: false },
    );
    persistAssets(['sculpt-saved-1']); // a saved toy references it
    expect(collectSculptGarbage()).toBe(1);
    expect(hasAsset('sculpt-orphan-1')).toBe(false);
    expect(hasAsset('sculpt-saved-1')).toBe(true);
    expect(hasAsset(v1)).toBe(true); // referenced by history
  });
});

describe('project files', () => {
  it('round-trips a sculpted part with its painted vertex colours', () => {
    const mesh = liveMesh();
    mesh.colors[0] = 0.1;
    mesh.colors[1] = 0.9;
    mesh.colors[2] = 0.3;
    commitMeshStroke(PART, mesh, 'Paint');
    const saved = projectToText(serializeProjectJson(doc().history.present, new Map([...[getAsset(getPart(doc().history.present, PART)!.params.assetId!)!].map((a) => [a.assetId, a] as const)])));
    const parsed = parseProjectJson(saved);
    expect(parsed.missingAssetIds).toEqual([]);
    expect(parsed.assets.length).toBe(1);
    const asset = parsed.assets[0]!;
    expect(asset.colors).toBeDefined();
    expect(Array.from(asset.colors!.slice(0, 3))).toEqual([Math.fround(0.1), Math.fround(0.9), Math.fround(0.3)]);
    expect(Array.from(asset.positions)).toEqual(Array.from(mesh.positions));
  });
});
