import { describe, expect, it } from 'vitest';
import { computeMeshBounds } from '../core/mesh/editableMesh';
import { unitIcosphere } from '../core/mesh/icosphere';
import { ball, slab } from '../core/print/printTestScenes';
import type { ScenePart } from '../core/sdf/types';
import { WorkerAssetRegistry } from './assetRegistry';
import { runRegisterAsset, runVoxelRemesh, type JobContext } from './printJobs';
import type { VoxelRemeshRequest } from './protocol';

const noYield = (): Promise<void> => Promise.resolve();
const ctxOf = (registry: WorkerAssetRegistry, aborted = false): JobContext => ({
  registry,
  shouldAbort: () => aborted,
  yieldFn: noYield,
});

function req(parts: readonly ScenePart[], extra: Partial<VoxelRemeshRequest> = {}): VoxelRemeshRequest {
  return { type: 'voxelRemesh', jobId: 11, parts, voxelSizeMm: 1.0, blendRadiusMm: 2.5, ...extra };
}

describe('voxelRemesh worker job', () => {
  it('fuses parts into ONE mesh and transfers the typed arrays zero-copy', async () => {
    const parts: ScenePart[] = [
      ball('a', -4, 12, 0, 9),
      ball('b', 5, 12, 0, 9),
      { ...slab('cut', 0, 12, 12, 3, 3, 6, 0.3), operation: 'subtract' },
    ];
    const out = await runVoxelRemesh(req(parts), ctxOf(new WorkerAssetRegistry()));
    expect(out).not.toBeNull();
    const r = out!.response;
    expect(r.type).toBe('voxelRemeshed');
    expect(r.jobId).toBe(11);
    expect(r.triangleCount).toBeGreaterThan(400);
    expect(r.indices.length).toBe(r.triangleCount * 3);
    expect(r.positions.length).toBe(r.colors.length);
    expect(r.positions.length).toBe(r.normals.length);
    expect(r.requestedVoxelSizeMm).toBe(1.0);
    expect(r.voxelSizeMm).toBe(1.0);
    expect(out!.transfer).toEqual([r.positions.buffer, r.normals.buffer, r.colors.buffer, r.indices.buffer]);
    expect(r.bounds.max[0] - r.bounds.min[0]).toBeGreaterThan(25);
  });

  it('reports the real voxel size when a huge scene forces the detail to ease up', async () => {
    const r = (await runVoxelRemesh(req([ball('huge', 0, 100, 0, 90)], { voxelSizeMm: 0.6, blendRadiusMm: 0 }), ctxOf(new WorkerAssetRegistry())))!
      .response;
    expect(r.requestedVoxelSizeMm).toBe(0.6);
    expect(r.voxelSizeMm).toBeGreaterThan(0.6);
    expect(r.triangleCount).toBeGreaterThan(1000);
  });

  it('carries painted vertex colours registered with the asset (red left / blue right)', async () => {
    const unit = unitIcosphere(4);
    const positions = unit.positions.map((v) => v * 8);
    const colors = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const left = positions[i]! < 0;
      colors[i] = left ? 0.9 : 0.1;
      colors[i + 1] = 0.1;
      colors[i + 2] = left ? 0.1 : 0.9;
    }
    const registry = new WorkerAssetRegistry();
    runRegisterAsset(
      { type: 'registerAsset', jobId: 1, assetId: 'painted', positions, indices: unit.indices.slice(), colors },
      registry,
    );
    expect(registry.get('painted')?.hasColours).toBe(true);
    const bounds = computeMeshBounds(positions);
    const part: ScenePart = {
      id: 'sculpt',
      shape: 'sculptedMesh',
      params: { radius: 8, roundness: 0, halfThickness: 8, assetId: 'painted', meshMin: bounds.min, meshMax: bounds.max },
      transform: { position: [0, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      meltRadius: 0,
      colour: [0.78, 0.4, 0.22],
      operation: 'add',
    };
    const r = (await runVoxelRemesh(req([part], { blendRadiusMm: 0 }), ctxOf(registry)))!.response;
    let red = 0;
    let blue = 0;
    for (let v = 0; v < r.positions.length / 3; v++) {
      const x = r.positions[v * 3]!;
      if (x < -3 && r.colors[v * 3]! > 0.8) red++;
      if (x > 3 && r.colors[v * 3 + 2]! > 0.8) blue++;
    }
    expect(red).toBeGreaterThan(50);
    expect(blue).toBeGreaterThan(50);
  });

  it('a cancelled job resolves null', async () => {
    expect(await runVoxelRemesh(req([ball('a', 0, 10, 0, 6)]), ctxOf(new WorkerAssetRegistry(), true))).toBeNull();
  });
});
