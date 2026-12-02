import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocument, addPart } from '../core/document/document';
import { createImportedMeshPart } from '../core/document/factories';
import { documentToSceneParts } from '../core/document/toSceneParts';
import {
  clearMemoryForTests,
  getAsset,
  getMeshGeometryRegistry,
  hasAsset,
  initAssetStore,
  listAssets,
  putAsset,
  registerAssetInWorker,
  subscribeAssets,
  syncAssetsToWorker,
  type AssetWorkerLike,
  type StoredMeshAsset,
} from './assetStore';

function makeAsset(assetId: string, name = 'Cube'): StoredMeshAsset {
  // A single triangle is enough: the store never looks inside the arrays.
  return {
    assetId,
    name,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    bounds: { min: [0, 0, 0], max: [1, 1, 0] },
    triangleCount: 1,
  };
}

function docWithImported(assetId: string) {
  const part = createImportedMeshPart({
    id: 'imported-1',
    assetId,
    meshMin: [-5, -5, -5],
    meshMax: [5, 5, 5],
  });
  return addPart(createEmptyDocument('T'), part);
}

class FakeScheduler implements AssetWorkerLike {
  readonly registered = new Set<string>();
  readonly calls: string[] = [];
  hasAsset(id: string): boolean {
    return this.registered.has(id);
  }
  registerAsset(id: string): Promise<unknown> {
    this.registered.add(id);
    this.calls.push(id);
    return Promise.resolve({ type: 'assetRegistered' });
  }
}

describe('AssetStore', () => {
  beforeEach(() => {
    clearMemoryForTests();
  });

  it('stores an asset once and deduplicates identical content hashes', () => {
    const first = putAsset(makeAsset('stl-aaaa'));
    expect(first.deduplicated).toBe(false);
    expect(listAssets()).toHaveLength(1);

    const again = putAsset(makeAsset('stl-aaaa', 'Renamed'));
    expect(again.deduplicated).toBe(true);
    // The original object is kept; the duplicate is dropped (no second multi-MB copy).
    expect(again.asset).toBe(first.asset);
    expect(getAsset('stl-aaaa')?.name).toBe('Cube');
    expect(listAssets()).toHaveLength(1);

    putAsset(makeAsset('stl-bbbb'));
    expect(listAssets().map((a) => a.assetId).sort()).toEqual(['stl-aaaa', 'stl-bbbb']);
    expect(hasAsset('stl-bbbb')).toBe(true);
    expect(hasAsset('stl-zzzz')).toBe(false);
  });

  it('exposes a live geometry registry for the 2D projection', () => {
    const registry = getMeshGeometryRegistry();
    expect(registry.has('stl-aaaa')).toBe(false);
    putAsset(makeAsset('stl-aaaa'));
    // Same view, no re-fetch: the mesh added later is visible straight away.
    expect(registry.get('stl-aaaa')?.positions).toHaveLength(9);
  });

  it('notifies subscribers only for new assets, and unsubscribes cleanly', () => {
    const listener = vi.fn();
    const off = subscribeAssets(listener);
    putAsset(makeAsset('stl-aaaa'));
    putAsset(makeAsset('stl-aaaa')); // duplicate: silent
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    putAsset(makeAsset('stl-bbbb'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('degrades to memory-only when IndexedDB is unavailable (init never throws)', async () => {
    expect(typeof indexedDB).toBe('undefined'); // the Vitest node environment has none
    await expect(initAssetStore()).resolves.toBeUndefined();
    expect(putAsset(makeAsset('stl-aaaa')).deduplicated).toBe(false);
    expect(getAsset('stl-aaaa')).toBeDefined();
  });

  it('registers each referenced mesh with the worker exactly once', async () => {
    putAsset(makeAsset('stl-aaaa'));
    const worker = new FakeScheduler();
    const doc = docWithImported('stl-aaaa');

    await syncAssetsToWorker(worker, doc);
    await syncAssetsToWorker(worker, documentToSceneParts(doc)); // scene parts work too
    expect(worker.calls).toEqual(['stl-aaaa']);

    // Parts pointing at a mesh the store does not have are skipped, never a crash.
    await syncAssetsToWorker(worker, docWithImported('stl-missing'));
    expect(worker.calls).toEqual(['stl-aaaa']);
    await registerAssetInWorker(worker, 'stl-missing');
    expect(worker.calls).toEqual(['stl-aaaa']);
  });

  it('documents without imported parts register nothing', async () => {
    const worker = new FakeScheduler();
    await syncAssetsToWorker(worker, createEmptyDocument('Empty'));
    expect(worker.calls).toEqual([]);
  });
});
