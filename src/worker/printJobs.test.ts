import { describe, expect, it } from 'vitest';
import { readZip } from '../core/export/zip';
import { ball, slab } from '../core/print/printTestScenes';
import type { ScenePart } from '../core/sdf/types';
import { WorkerAssetRegistry } from './assetRegistry';
import {
  runExportModel,
  runParseStl,
  runPrintCheck,
  runRegisterAsset,
  type JobContext,
} from './printJobs';
import type { ExportModelRequest, PrintCheckRequest } from './protocol';

const noYield = (): Promise<void> => Promise.resolve();

function ctxOf(registry: WorkerAssetRegistry, aborted = false): JobContext {
  return { registry, shouldAbort: () => aborted, yieldFn: noYield };
}

/** 10 mm cube STL (binary), file-space centred at (50, 50, 50). */
function cubeStl(): ArrayBuffer {
  const verts: number[][] = [];
  for (let i = 0; i < 8; i++) verts.push([45 + (i & 1 ? 10 : 0), 45 + (i & 2 ? 10 : 0), 45 + (i & 4 ? 10 : 0)]);
  const quads = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]] as const;
  const tris: number[][] = [];
  for (const [a, b, c, d] of quads) tris.push([a, b, c], [a, c, d]);
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const view = new DataView(buf);
  view.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    t.forEach((v, k) => {
      for (let c = 0; c < 3; c++) view.setFloat32(84 + i * 50 + 12 + k * 12 + c * 4, verts[v]?.[c] ?? 0, true);
    });
  });
  return buf;
}

function printReq(parts: readonly ScenePart[], extra: Partial<PrintCheckRequest> = {}): PrintCheckRequest {
  return { type: 'printCheck', jobId: 1, parts, flattenBase: false, plateSizeMm: [100, 100, 100], ...extra };
}

function exportReq(
  format: ExportModelRequest['format'],
  parts: readonly ScenePart[],
  extra: Partial<ExportModelRequest> = {},
): ExportModelRequest {
  return {
    type: 'exportModel',
    jobId: 2,
    parts,
    format,
    finish: 'matte',
    flattenBase: false,
    name: 'Test Toy',
    voxelSizeMm: 0.8,
    ...extra,
  };
}

describe('parseStl + registerAsset jobs', () => {
  it('parses off-thread, returns a deterministic asset id and transferable buffers', () => {
    const out = runParseStl({ type: 'parseStl', jobId: 7, buffer: cubeStl() });
    const r = out.response;
    expect(r.type).toBe('stlParsed');
    expect(r.jobId).toBe(7);
    expect(r.triangleCount).toBe(12);
    expect(r.assetId).toMatch(/^stl-/);
    expect(r.assetId).toBe(runParseStl({ type: 'parseStl', jobId: 8, buffer: cubeStl() }).response.assetId);
    expect([...r.sizeMm]).toEqual([10, 10, 10]);
    expect(out.transfer).toEqual([r.positions.buffer, r.indices.buffer]);
  });

  it('registers once per asset id and caches the BVH', () => {
    const registry = new WorkerAssetRegistry();
    const parsed = runParseStl({ type: 'parseStl', jobId: 1, buffer: cubeStl() }).response;
    const first = runRegisterAsset(
      { type: 'registerAsset', jobId: 2, assetId: parsed.assetId, positions: parsed.positions, indices: parsed.indices },
      registry,
    ).response;
    expect(first).toMatchObject({ type: 'assetRegistered', triangleCount: 12, closed: true });
    const bvh = registry.get(parsed.assetId);
    runRegisterAsset(
      { type: 'registerAsset', jobId: 3, assetId: parsed.assetId, positions: parsed.positions, indices: parsed.indices },
      registry,
    );
    expect(registry.get(parsed.assetId)).toBe(bvh);
    expect(registry.size).toBe(1);
  });
});

describe('printCheck job', () => {
  it('builds the print mesh and returns a report with transferable highlight buffers', async () => {
    const parts = [ball('a', -25, 10, 0, 10), ball('b', 25, 10, 0, 10)];
    const out = await runPrintCheck(printReq(parts), ctxOf(new WorkerAssetRegistry()));
    expect(out).not.toBeNull();
    const report = out?.response.report;
    expect(out?.response.type).toBe('printReport');
    expect(report?.islands.floatingIslandCount).toBe(1);
    expect(report?.watertight.ok).toBe(true);
    expect(report?.islands.mainVertexIndices).toHaveLength(0); // not shipped to the UI
    expect(report?.voxelSizeMm).toBeCloseTo(0.85, 6);
    expect(out?.transfer.length).toBeGreaterThanOrEqual(5);
    expect(new Set(out?.transfer).size).toBe(out?.transfer.length);
  });

  it('honours the plate size and flatten base', async () => {
    const parts = [ball('a', 0, 5, 0, 15)];
    const free = await runPrintCheck(printReq(parts, { plateSizeMm: [20, 100, 100] }), ctxOf(new WorkerAssetRegistry()));
    expect(free?.response.report.plateFit.ok).toBe(false);
    const flat = await runPrintCheck(printReq(parts, { flattenBase: true }), ctxOf(new WorkerAssetRegistry()));
    const h = flat?.response.report.plateFit.dimensionsMm[1] ?? 0;
    expect(h).toBeGreaterThan(19);
    expect(h).toBeLessThan(21.5); // 30 mm ball sunk 10 mm → 20 mm tall
  });

  it('uses registered imported meshes (BVH) and resolves to null when cancelled', async () => {
    const registry = new WorkerAssetRegistry();
    const parsed = runParseStl({ type: 'parseStl', jobId: 1, buffer: cubeStl() }).response;
    registry.register(parsed.assetId, parsed.positions, parsed.indices);
    const imported: ScenePart = {
      id: 'imp',
      shape: 'importedMesh',
      params: { radius: 5, roundness: 0, halfThickness: 5, assetId: parsed.assetId, meshMin: [-5, -5, -5], meshMax: [5, 5, 5] },
      transform: { position: [0, 5, 0], rotation: [0, 0, 0], scale: [2, 2, 2] },
      meltRadius: 1,
      colour: [0.5, 0.5, 0.5],
      operation: 'add',
    };
    const out = await runPrintCheck(printReq([imported]), ctxOf(registry));
    // 10 mm cube scaled ×2 = 20 mm.
    expect(out?.response.report.plateFit.dimensionsMm[0]).toBeGreaterThan(19.5);
    expect(out?.response.report.plateFit.dimensionsMm[0]).toBeLessThan(20.8);
    expect(out?.response.report.watertight.ok).toBe(true);

    expect(await runPrintCheck(printReq([imported]), ctxOf(registry, true))).toBeNull();
  });
});

describe('exportModel job', () => {
  const parts = [ball('body', 0, 10, 0, 8, [0.78, 0.4, 0.22]), slab('foot', 0, 3, 0, 6, 1, 6)];

  it('exports a binary STL (Z-up for slicers by default) as a transferred ArrayBuffer', async () => {
    const out = await runExportModel(exportReq('stl', parts), ctxOf(new WorkerAssetRegistry()));
    const r = out?.response;
    expect(r).toMatchObject({ type: 'exportReady', format: 'stl', extension: 'stl', mime: 'model/stl' });
    expect(r?.buffer.byteLength).toBe(84 + 50 * (r?.triangleCount ?? 0));
    expect(out?.transfer).toEqual([r?.buffer]);
    const view = new DataView(r?.buffer ?? new ArrayBuffer(0));
    let minZ = Infinity;
    let minY = Infinity;
    for (let t = 0; t < (r?.triangleCount ?? 0); t++) {
      for (let v = 0; v < 3; v++) {
        minY = Math.min(minY, view.getFloat32(84 + t * 50 + 16 + v * 12, true));
        minZ = Math.min(minZ, view.getFloat32(84 + t * 50 + 20 + v * 12, true));
      }
    }
    expect(minZ).toBeCloseTo(0, 4); // sits on the bed
    expect(minY).toBeLessThan(-1); // Y is now depth, centred
  });

  it('can keep Y-up and exports every format at the crisp 0.5 mm default', async () => {
    const y = await runExportModel(exportReq('stl', parts, { upAxis: 'y' }), ctxOf(new WorkerAssetRegistry()));
    const yv = new DataView(y?.response.buffer ?? new ArrayBuffer(0));
    let minY = Infinity;
    for (let t = 0; t < (y?.response.triangleCount ?? 0); t++) {
      minY = Math.min(minY, yv.getFloat32(84 + t * 50 + 16, true));
    }
    expect(minY).toBeCloseTo(0, 4);

    const { voxelSizeMm: _ignored, ...crispReq } = exportReq('glb', [ball('s', 0, 8, 0, 8)]);
    void _ignored;
    const crisp = await runExportModel(crispReq, ctxOf(new WorkerAssetRegistry()));
    expect(crisp?.response.voxelSizeMm).toBe(0.5);
    const magic = new DataView(crisp?.response.buffer ?? new ArrayBuffer(4)).getUint32(0, true);
    expect(magic).toBe(0x46546c67);
  });

  it('packs 3MF and a 64-byte aligned USDZ with an optional preview image', async () => {
    const reg = new WorkerAssetRegistry();
    const mf = await runExportModel(exportReq('3mf', parts), ctxOf(reg));
    const names = readZip(new Uint8Array(mf?.response.buffer ?? new ArrayBuffer(0))).map((e) => e.name);
    expect(names).toContain('3D/3dmodel.model');

    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9]).buffer;
    const usdz = await runExportModel(exportReq('usdz', parts, { finish: 'glossy', previewPng: png }), ctxOf(reg));
    const entries = readZip(new Uint8Array(usdz?.response.buffer ?? new ArrayBuffer(0)));
    expect(entries.map((e) => e.name)).toEqual(['model.usda', 'preview.png']);
    for (const e of entries) expect(e.dataOffset % 64).toBe(0);
  });

  it('bakes the active finish colour transform into the file', async () => {
    const colourOf = async (finish: ExportModelRequest['finish']): Promise<string> => {
      const out = await runExportModel(exportReq('3mf', [ball('s', 0, 8, 0, 8, [0.78, 0.4, 0.22])], { finish }), ctxOf(new WorkerAssetRegistry()));
      const model = new TextDecoder().decode(
        readZip(new Uint8Array(out?.response.buffer ?? new ArrayBuffer(0))).find((e) => e.name === '3D/3dmodel.model')?.data,
      );
      return /<m:color color="(#[0-9A-F]{6})FF"\/>/.exec(model)?.[1] ?? '';
    };
    const matte = await colourOf('matte');
    const pastel = await colourOf('pastel');
    expect(matte).not.toBe('');
    expect(pastel).not.toBe(matte);
  });

  it('reports a friendly error for an empty scene and null when cancelled', async () => {
    await expect(runExportModel(exportReq('stl', []), ctxOf(new WorkerAssetRegistry()))).rejects.toThrow(/nothing to export/);
    expect(await runExportModel(exportReq('stl', parts), ctxOf(new WorkerAssetRegistry(), true))).toBeNull();
  });
});
