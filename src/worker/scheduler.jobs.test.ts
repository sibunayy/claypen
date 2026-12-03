import { describe, expect, it } from 'vitest';
import { EMPTY_PAINT_FIELD } from '../core/sdf/paintField';
import { EMPTY_SCULPT_FIELD } from '../core/sdf/sculptTypes';
import { DEFAULT_SCENE } from '../core/sdf/types';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { GeometryScheduler, type WorkerLike } from './scheduler';

class MockWorker implements WorkerLike {
  onmessage: ((ev: { data: WorkerResponse }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  readonly sent: Array<{ msg: WorkerRequest; transfer: Transferable[] }> = [];
  terminated = false;

  postMessage(msg: WorkerRequest, transfer: Transferable[] = []): void {
    this.sent.push({ msg, transfer });
  }
  emit(msg: WorkerResponse): void {
    this.onmessage?.({ data: msg });
  }
  terminate(): void {
    this.terminated = true;
  }
  last<T extends WorkerRequest['type']>(type: T): Extract<WorkerRequest, { type: T }> {
    const hit = [...this.sent].reverse().find((s) => s.msg.type === type);
    if (!hit) throw new Error(`no ${type} request sent`);
    return hit.msg as Extract<WorkerRequest, { type: T }>;
  }
}

const printParams = {
  parts: DEFAULT_SCENE,
  sculpt: EMPTY_SCULPT_FIELD,
  paint: EMPTY_PAINT_FIELD,
  flattenBase: false,
  plateSizeMm: [100, 100, 100] as const,
};

describe('GeometryScheduler M6 jobs', () => {
  it('registers an asset by cloning (main thread keeps its copy) and resolves on the response', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);
    const pending = scheduler.registerAsset('stl-abc', positions, indices);
    const req = mock.last('registerAsset');
    expect(req.assetId).toBe('stl-abc');
    expect(mock.sent[0]?.transfer).toEqual([]);
    mock.emit({ type: 'assetRegistered', jobId: req.jobId, assetId: 'stl-abc', triangleCount: 1, closed: false });
    await expect(pending).resolves.toMatchObject({ type: 'assetRegistered', assetId: 'stl-abc' });
    expect(positions.length).toBe(9); // not neutered
    scheduler.dispose();
  });

  it('can transfer the asset buffers zero-copy when asked', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const positions = new Float32Array(9);
    const indices = new Uint32Array(3);
    void scheduler.registerAsset('a', positions, indices, { transfer: true });
    expect(mock.sent[0]?.transfer).toEqual([positions.buffer, indices.buffer]);
    scheduler.dispose();
  });

  it('sends painted vertex colours with the asset (and re-seeds them into a restarted worker)', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);
    const colors = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    void scheduler.registerAsset('painted', positions, indices, { colors });
    expect(mock.last('registerAsset').colors).toBe(colors);
    expect(mock.sent[0]?.transfer).toEqual([]); // cloned: the AssetStore keeps its copy

    const zeroCopy = new GeometryScheduler(() => mock);
    void zeroCopy.registerAsset('p2', new Float32Array(9), new Uint32Array(3), { transfer: true, colors: new Float32Array(9) });
    const last = mock.sent[mock.sent.length - 1]!;
    expect(last.transfer).toHaveLength(3);

    // A restarted worker is re-seeded with the colours too.
    const second = new MockWorker();
    let made = 0;
    const flaky = new GeometryScheduler(() => (made++ === 0 ? mock : second));
    flaky.registerAsset('painted', positions, indices, { colors }).catch(() => null);
    mock.onerror?.({ message: 'boom' });
    flaky.printCheck({ ...printParams }).catch(() => null);
    expect(second.sent.find((s) => s.msg.type === 'registerAsset')?.msg).toMatchObject({ assetId: 'painted', colors });
    scheduler.dispose();
    zeroCopy.dispose();
    flaky.dispose();
  });

  it('runs a Voxel Remesh job and resolves with the fused mesh response', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const job = scheduler.voxelRemesh({ parts: DEFAULT_SCENE, voxelSizeMm: 1, blendRadiusMm: 2.5 });
    const req = mock.last('voxelRemesh');
    expect(req).toMatchObject({ voxelSizeMm: 1, blendRadiusMm: 2.5 });
    expect(req.parts).toBe(DEFAULT_SCENE);
    mock.emit({
      type: 'voxelRemeshed',
      jobId: req.jobId,
      positions: new Float32Array(9),
      normals: new Float32Array(9),
      colors: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
      bounds: { min: [0, 0, 0], max: [1, 1, 0] },
      triangleCount: 1,
      requestedVoxelSizeMm: 1,
      voxelSizeMm: 1.2,
    });
    await expect(job.promise).resolves.toMatchObject({ type: 'voxelRemeshed', voxelSizeMm: 1.2 });
    // A worker failure rejects with its plain message.
    const failing = scheduler.voxelRemesh({ parts: DEFAULT_SCENE, voxelSizeMm: 0.6, blendRadiusMm: 0 });
    const failReq = mock.last('voxelRemesh');
    mock.emit({ type: 'error', jobId: failReq.jobId, generation: 0, message: 'out of memory' });
    await expect(failing.promise).rejects.toThrow('out of memory');
    scheduler.dispose();
  });

  it('parses an STL (transferring the input) and rejects on a worker error response', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const buf = new ArrayBuffer(100);
    const ok = scheduler.parseStl(buf, { zUpToYUp: true });
    const req = mock.last('parseStl');
    expect(req.zUpToYUp).toBe(true);
    expect(mock.sent[0]?.transfer).toEqual([buf]);
    mock.emit({
      type: 'stlParsed',
      jobId: req.jobId,
      assetId: 'stl-1',
      positions: new Float32Array(0),
      indices: new Uint32Array(0),
      triangleCount: 0,
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
      rawBounds: { min: [0, 0, 0], max: [0, 0, 0] },
      sizeMm: [0, 0, 0],
      centre: [0, 0, 0],
      format: 'binary',
    });
    await expect(ok).resolves.toMatchObject({ assetId: 'stl-1' });

    const bad = scheduler.parseStl(new ArrayBuffer(8));
    mock.emit({ type: 'error', jobId: mock.last('parseStl').jobId, generation: 0, message: 'No triangles found' });
    await expect(bad).rejects.toThrow('No triangles found');
    scheduler.dispose();
  });

  it('lets a newer print check supersede the older one (older resolves null + worker told to cancel)', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const first = scheduler.printCheck(printParams);
    const firstId = mock.last('printCheck').jobId;
    const second = scheduler.printCheck(printParams);
    const secondId = mock.last('printCheck').jobId;
    expect(secondId).not.toBe(firstId);
    await expect(first).resolves.toBeNull();
    expect(mock.last('cancel').jobId).toBe(firstId);

    // A late response for the cancelled job is ignored; the live one resolves.
    mock.emit({ type: 'error', jobId: firstId, generation: 0, message: 'late' });
    const report = { ok: true } as unknown as import('../core/print/printChecker').PrintReport;
    mock.emit({ type: 'printReport', jobId: secondId, report });
    await expect(second).resolves.toMatchObject({ report });
    scheduler.dispose();
  });

  it('starts exports with a cancellable handle and a transferred preview image', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const png = new ArrayBuffer(16);
    const job = scheduler.exportModel({
      ...printParams,
      format: 'usdz',
      finish: 'glossy',
      name: 'Bear',
      upAxis: 'y',
      previewPng: png,
    });
    const req = mock.last('exportModel');
    expect(req).toMatchObject({ format: 'usdz', finish: 'glossy', name: 'Bear', upAxis: 'y', jobId: job.jobId });
    expect(mock.sent[0]?.transfer).toEqual([png]);
    scheduler.cancelJob(job.jobId);
    await expect(job.promise).resolves.toBeNull();
    expect(mock.last('cancel').jobId).toBe(job.jobId);

    const second = scheduler.exportModel({ ...printParams, format: 'stl', finish: 'matte', name: 'Bear' });
    mock.emit({
      type: 'exportReady',
      jobId: second.jobId,
      format: 'stl',
      mime: 'model/stl',
      extension: 'stl',
      buffer: new ArrayBuffer(84),
      triangleCount: 0,
      voxelSizeMm: 0.5,
    });
    await expect(second.promise).resolves.toMatchObject({ extension: 'stl' });
    scheduler.dispose();
  });

  it('never disturbs live latest-wins builds', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const received: number[] = [];
    scheduler.schedule(DEFAULT_SCENE, 1.5, (res) => received.push(res.generation));
    const gen = scheduler.schedule(DEFAULT_SCENE, 0.7, (res) => received.push(res.generation));
    void scheduler.printCheck(printParams);
    const build = mock.sent.find((s) => s.msg.type === 'build')?.msg;
    expect(build?.type).toBe('build');
    if (build?.type !== 'build') return;
    // The in-flight job-1 reply is stale (gen 2 exists) → dropped; then gen 2 is dispatched.
    mock.emit({ type: 'chunks', jobId: build.jobId, generation: build.generation, partIdTable: [], chunks: [], mode: 'full' });
    expect(received).toEqual([]);
    const second = [...mock.sent].reverse().find((s) => s.msg.type === 'build')?.msg;
    if (second?.type !== 'build') throw new Error('expected a second build');
    mock.emit({ type: 'chunks', jobId: second.jobId, generation: gen, partIdTable: [], chunks: [], mode: 'full' });
    expect(received).toEqual([gen]);
    scheduler.dispose();
  });

  it('rejects pending jobs when the worker dies and re-seeds assets into the replacement', async () => {
    const workers: MockWorker[] = [];
    const scheduler = new GeometryScheduler(() => {
      const w = new MockWorker();
      workers.push(w);
      return w;
    });
    scheduler.registerAsset('keep', new Float32Array(9), new Uint32Array(3)).catch(() => null);
    const pending = scheduler.printCheck(printParams);
    const first = workers[0];
    expect(first).toBeDefined();
    first?.onerror?.({ message: 'boom' });
    await expect(pending).rejects.toThrow('boom');
    expect(first?.terminated).toBe(true);

    void scheduler.printCheck(printParams);
    const second = workers[1];
    expect(second).toBeDefined();
    const types = second?.sent.map((s) => s.msg.type);
    expect(types?.[0]).toBe('registerAsset'); // asset restored before any job
    expect(second?.last('registerAsset').assetId).toBe('keep');
    scheduler.dispose();
  });

  it('resolves outstanding jobs with null on dispose', async () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const pending = scheduler.printCheck(printParams);
    scheduler.dispose();
    await expect(pending).resolves.toBeNull();
    await expect(scheduler.printCheck(printParams)).resolves.toBeNull();
  });
});
