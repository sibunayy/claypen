import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createStarterDocument, updatePart } from '../core/document/document';
import { createPipePart } from '../core/document/factories';
import type { ClayDocument } from '../core/document/types';
import type { AssetLookup } from '../core/mesh/compilePartMesh';
import { MeshSceneManager } from './MeshSceneManager';

const NO_ASSETS: AssetLookup = () => undefined;

function setup(): { manager: MeshSceneManager; root: THREE.Group; changes: () => number } {
  const root = new THREE.Group();
  let changes = 0;
  const manager = new MeshSceneManager(root, 'matte', () => {
    changes++;
  });
  return { manager, root, changes: () => changes };
}

function sync(manager: MeshSceneManager, doc: ClayDocument, picked: string | null = null) {
  return manager.syncDocument(doc, 'matte', picked, NO_ASSETS);
}

describe('MeshSceneManager', () => {
  it('compiles every visible part to its own GPU mesh', () => {
    const { manager, root } = setup();
    const doc = createStarterDocument();
    const stats = sync(manager, doc);
    expect(stats.added).toBe(doc.parts.length);
    expect(manager.entryCount()).toBe(doc.parts.length);
    expect(root.children[0]?.children.length).toBeGreaterThanOrEqual(doc.parts.length);
    manager.dispose();
  });

  it('a transform-only edit rewrites GPU matrices with ZERO geometry rebuild', () => {
    const { manager } = setup();
    const doc = createStarterDocument();
    sync(manager, doc);
    const before = manager.getEntry('parcel-body');
    const geometry = before?.geometry;
    const mesh = before?.editableMesh;

    const body = doc.parts.find((p) => p.id === 'parcel-body')!;
    const moved = updatePart(doc, 'parcel-body', {
      transform: { ...body.transform, position: [10, 20, 5], rotation: [0.3, 0.2, 0.1], scale: [2, 1, 1] },
    });
    const stats = sync(manager, moved);
    expect(stats).toEqual({ added: 0, rebuilt: 0, transformed: 1, removed: 0 });

    const after = manager.getEntry('parcel-body')!;
    expect(after.geometry).toBe(geometry);
    expect(after.editableMesh).toBe(mesh);
    expect(after.mesh.position.toArray()).toEqual([10, 20, 5]);
    expect(after.mesh.rotation.order).toBe('ZYX');
    expect(after.mesh.scale.toArray()).toEqual([2, 1, 1]);
    manager.dispose();
  });

  it('a params / colour edit rebuilds ONLY that part, in a few ms', () => {
    const { manager } = setup();
    const doc = createStarterDocument();
    sync(manager, doc);
    const body = doc.parts.find((p) => p.id === 'parcel-body')!;
    const otherGeometry = manager.getEntry('parcel-lobes')?.geometry;

    const edited = updatePart(doc, 'parcel-body', { params: { ...body.params, roundness: 12 } });
    const t0 = performance.now();
    const stats = sync(manager, edited);
    const ms = performance.now() - t0;
    console.info(`single-part rebuild (roundedBox): ${ms.toFixed(2)} ms`);
    expect(stats.rebuilt).toBe(1);
    expect(stats.added + stats.removed + stats.transformed).toBe(0);
    expect(manager.getEntry('parcel-lobes')?.geometry).toBe(otherGeometry);
    expect(ms).toBeLessThan(3 + 12); // 3 ms engine budget + test-runner jitter allowance

    const recoloured = updatePart(edited, 'parcel-body', { colour: [0.2, 0.4, 0.8] });
    expect(sync(manager, recoloured).rebuilt).toBe(1);
    manager.dispose();
  });

  it('removes hidden / deleted parts and disposes their geometry', () => {
    const { manager } = setup();
    const doc = createStarterDocument();
    sync(manager, doc);
    const geo = manager.getEntry('parcel-press-top')!.geometry;
    let disposed = false;
    geo.addEventListener('dispose', () => {
      disposed = true;
    });
    const hidden = updatePart(doc, 'parcel-press-top', { visible: false });
    expect(sync(manager, hidden).removed).toBe(1);
    expect(disposed).toBe(true);
    expect(manager.getEntry('parcel-press-top')).toBeUndefined();
    manager.dispose();
  });

  it('renders cut-outs as translucent coral ghosts and mirrors X-symmetric parts', () => {
    const { manager } = setup();
    sync(manager, createStarterDocument());
    const cut = manager.getEntry('parcel-press-top')!;
    const mat = cut.mesh.material as THREE.MeshStandardMaterial;
    expect(mat.transparent).toBe(true);
    expect(cut.mesh.castShadow).toBe(false);
    const lobes = manager.getEntry('parcel-lobes')!;
    expect(lobes.mirrorMesh).not.toBeNull();
    expect(lobes.mirrorMesh!.matrix.determinant()).toBeLessThan(0);
    manager.dispose();
  });

  it('raycastAll picks the nearest part, primary and mirrored twin, with local + world data', () => {
    const { manager } = setup();
    const doc = createStarterDocument();
    sync(manager, doc);
    const lobes = doc.parts.find((p) => p.id === 'parcel-lobes')!;
    const x = lobes.transform.position[0];

    const primary = manager.raycastAll([x, 9.5, 80], [0, 0, -1]);
    expect(primary).not.toBeNull();
    expect(primary!.partId).toBe('parcel-lobes');
    expect(primary!.mirrored).toBe(false);
    expect(primary!.normalWorld[2]).toBeGreaterThan(0);
    expect(Math.hypot(...primary!.normalWorld)).toBeCloseTo(1, 4);
    expect(primary!.t).toBeCloseTo(80 - primary!.pointWorld[2], 3);
    expect(Math.hypot(...primary!.normalLocal)).toBeCloseTo(1, 4);

    const twin = manager.raycastAll([-x, 9.5, 80], [0, 0, -1]);
    expect(twin).not.toBeNull();
    expect(twin!.partId).toBe('parcel-lobes');
    expect(twin!.mirrored).toBe(true);
    expect(twin!.pointWorld[2]).toBeCloseTo(primary!.pointWorld[2], 1);

    expect(manager.raycastAll([300, 300, 80], [0, 0, -1])).toBeNull();
    manager.dispose();
  });

  it('raycasts in under 0.5 ms across the whole scene', () => {
    const { manager } = setup();
    sync(manager, createStarterDocument());
    for (let i = 0; i < 200; i++) manager.raycastAll([(i % 20) - 10, 12, 80], [0, 0, -1]);
    const n = 1000;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) manager.raycastAll([((i * 7) % 50) - 25, 12 + (i % 9), 80], [0, 0, -1]);
    const per = (performance.now() - t0) / n;
    console.info(`raycastAll (starter scene): ${(per * 1000).toFixed(1)} µs / ray`);
    expect(per).toBeLessThan(0.5);
    manager.dispose();
  });

  it('exposes bounds and private, in-place-editable sculpt caches', () => {
    const { manager } = setup();
    const doc = createStarterDocument();
    sync(manager, doc);
    const all = manager.getAllBounds()!;
    expect(all.maxX).toBeGreaterThan(all.minX);
    const body = manager.getSelectionBounds(['parcel-body'])!;
    expect(body.maxY).toBeLessThanOrEqual(all.maxY);
    expect(manager.getSelectionBounds(['nope'])).toBeNull();

    const entry = manager.ensureSculptCaches('parcel-body')!;
    expect(entry.ownsMesh).toBe(true);
    expect(entry.adjacency).not.toBeNull();
    expect(entry.spatialGrid).not.toBeNull();
    const position = entry.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(position.array).toBe(entry.editableMesh.positions);

    // Editing in place + markDirty keeps bounds in step.
    const before = manager.getEntry('parcel-body')!.worldBounds.maxY;
    entry.editableMesh.positions[1] = entry.editableMesh.positions[1]! + 50;
    manager.markDirty('parcel-body', { positions: true });
    expect(manager.getEntry('parcel-body')!.worldBounds.maxY).toBeGreaterThanOrEqual(before);

    // The private copy survives later syncs of an unchanged part.
    sync(manager, doc);
    expect(manager.getEntry('parcel-body')!.editableMesh).toBe(entry.editableMesh);
    manager.dispose();
  });

  it('survives a GPU release / restore without recomputing meshes', () => {
    const { manager } = setup();
    sync(manager, createStarterDocument());
    const mesh = manager.getEntry('parcel-body')!.editableMesh;
    manager.releaseGpu();
    manager.rebuildAfterContextRestore();
    const entry = manager.getEntry('parcel-body')!;
    expect(entry.editableMesh).toBe(mesh);
    expect(entry.mesh.geometry).toBe(entry.geometry);
    expect(entry.geometry.getAttribute('position')).toBeDefined();
    manager.dispose();
  });

  it('renders pipes and brightens the picked part', () => {
    const { manager } = setup();
    const base = createStarterDocument();
    const pipe = createPipePart(
      [
        [0, 0, 0],
        [10, 5, 0],
        [20, 0, 0],
      ],
      { id: 'pipe-1', radius: 2 },
    );
    const doc: ClayDocument = { ...base, parts: [...base.parts, pipe] };
    sync(manager, doc, 'pipe-1');
    const entry = manager.getEntry('pipe-1')!;
    expect(entry.picked).toBe(true);
    const picked = entry.renderColors[0]!;
    manager.setPickedPartId(null);
    expect(entry.renderColors[0]!).toBeLessThan(picked);
    manager.dispose();
  });
});
