import { describe, expect, it } from 'vitest';
import type { AABB } from '../core/sdf/aabb';
import { EMPTY_PAINT_FIELD } from '../core/sdf/paintField';
import { applyPullStamp } from '../core/sdf/sculptField';
import { EMPTY_SCULPT_FIELD } from '../core/sdf/sculptTypes';
import { DEFAULT_SCENE } from '../core/sdf/types';
import type { BuildRequest, ChunksResponse, WorkerRequest, WorkerResponse } from './protocol';
import { GeometryScheduler, type WorkerLike } from './scheduler';

class MockWorker implements WorkerLike {
  onmessage: ((ev: { data: WorkerResponse }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  readonly sent: WorkerRequest[] = [];

  postMessage(msg: WorkerRequest): void {
    this.sent.push(msg);
  }

  emitResponse(msg: WorkerResponse): void {
    this.onmessage?.({ data: msg });
  }

  terminate(): void {
    // no-op
  }
}

describe('GeometryScheduler (latest-wins)', () => {
  it('drops stale generations and only delivers the newest result', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);

    const received: number[] = [];

    scheduler.schedule(DEFAULT_SCENE, 1.5, (res) => received.push(res.generation));
    scheduler.schedule(DEFAULT_SCENE, 1.5, (res) => received.push(res.generation));
    const gen3 = scheduler.schedule(DEFAULT_SCENE, 0.7, (res) => received.push(res.generation));

    // Only gen 1 was dispatched immediately; gen 2 was discarded when gen 3 queued
    expect(mock.sent.length).toBe(1);
    const firstJob = mock.sent[0];
    expect(firstJob?.generation).toBe(1);

    // Worker finishes gen 1 — must NOT reach client because gen 3 is latest
    mock.emitResponse({
      type: 'chunks',
      jobId: firstJob ? firstJob.jobId : 0,
      generation: 1,
      partIdTable: [],
      chunks: [],
      mode: 'full',
    });
    expect(received).toEqual([]);

    // Now gen 3 should be dispatched (gen 2 skipped)
    expect(mock.sent.length).toBe(2);
    const secondJob = mock.sent[1];
    expect(secondJob?.generation).toBe(gen3);

    mock.emitResponse({
      type: 'chunks',
      jobId: secondJob ? secondJob.jobId : 0,
      generation: gen3,
      partIdTable: [],
      chunks: [],
      mode: 'full',
    });
    expect(received).toEqual([gen3]);

    scheduler.dispose();
  });

  it('recovers from a dead worker by spawning a fresh worker on the next job', () => {
    const workers: MockWorker[] = [];
    const scheduler = new GeometryScheduler(() => {
      const w = new MockWorker();
      workers.push(w);
      return w;
    });

    const errors: string[] = [];
    const results: number[] = [];

    scheduler.schedule(
      DEFAULT_SCENE,
      1.5,
      (res) => results.push(res.generation),
      (err) => errors.push(err),
    );
    expect(workers.length).toBe(1);

    // Simulate worker crash
    workers[0]?.onerror?.({ message: 'Worker crashed' });
    expect(errors).toEqual(['Worker crashed']);

    // Next job must spawn a fresh worker
    const gen2 = scheduler.schedule(DEFAULT_SCENE, 1.5, (res) => results.push(res.generation));
    expect(workers.length).toBe(2);
    const secondWorker = workers[1];
    expect(secondWorker?.sent.length).toBe(1);

    const job2 = secondWorker?.sent[0];
    secondWorker?.emitResponse({
      type: 'chunks',
      jobId: job2 ? job2.jobId : 0,
      generation: gen2,
      partIdTable: [],
      chunks: [],
      mode: 'full',
    });
    expect(results).toEqual([gen2]);

    scheduler.dispose();
  });
});

function box(x0: number, x1: number): AABB {
  return { min: [x0, 0, 0], max: [x1, 10, 10] };
}

function patchReply(job: WorkerRequest | undefined, touched: string[] = []): WorkerResponse {
  return {
    type: 'chunks',
    jobId: job && job.type === 'build' ? job.jobId : 0,
    generation: job ? job.generation : 0,
    partIdTable: [],
    chunks: [],
    mode: 'patch',
    touchedKeys: touched,
  };
}

function fullReply(job: WorkerRequest | undefined): WorkerResponse {
  return {
    type: 'chunks',
    jobId: job && job.type === 'build' ? job.jobId : 0,
    generation: job ? job.generation : 0,
    partIdTable: [],
    chunks: [],
    mode: 'full',
  };
}

function buildOf(req: WorkerRequest | undefined): BuildRequest {
  if (!req || req.type !== 'build') throw new Error('expected a build request');
  return req;
}

describe('GeometryScheduler (incremental patches)', () => {
  it('merges overlapping queued patches by unioning dirtyBounds', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const got: number[] = [];

    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, (r) => got.push(r.generation));
    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(20, 30), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, (r) => got.push(r.generation));
    const gen3 = scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(50, 60), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, (r) => got.push(r.generation));

    // Only the first patch is in flight.
    expect(mock.sent.length).toBe(1);
    expect(buildOf(mock.sent[0]).mode).toBe('patch');
    expect(buildOf(mock.sent[0]).dirtyBounds).toEqual(box(0, 10));

    // The in-flight patch still reaches the caller even though newer patches exist (additive).
    mock.emitResponse(patchReply(mock.sent[0]));
    expect(got).toEqual([1]);

    // The queued patches were coalesced into ONE job covering both regions.
    expect(mock.sent.length).toBe(2);
    const merged = buildOf(mock.sent[1]);
    expect(merged.generation).toBe(gen3);
    expect(merged.mode).toBe('patch');
    expect(merged.dirtyBounds).toEqual({ min: [20, 0, 0], max: [60, 10, 10] });

    mock.emitResponse(patchReply(mock.sent[1]));
    expect(got).toEqual([1, gen3]);
    scheduler.dispose();
  });

  it('lets a full build supersede queued patches', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const got: Array<[number, string]> = [];
    const record = (r: ChunksResponse): void => {
      got.push([r.generation, r.mode]);
    };

    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, record);
    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(20, 30), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, record);
    const fullGen = scheduler.requestBuild(DEFAULT_SCENE, 0.7, EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, record);

    // The in-flight patch is dropped (a full build is coming), and the queued patch is gone.
    mock.emitResponse(patchReply(mock.sent[0]));
    expect(got).toEqual([]);

    expect(mock.sent.length).toBe(2);
    const next = buildOf(mock.sent[1]);
    expect(next.generation).toBe(fullGen);
    expect(next.mode).toBe('full');
    expect(next.dirtyBounds).toBeUndefined();

    mock.emitResponse(fullReply(mock.sent[1]));
    expect(got).toEqual([[fullGen, 'full']]);
    scheduler.dispose();
  });

  it('lets an in-flight full build on the same grid deliver, then applies the patch on top', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const got: Array<[number, string]> = [];
    const record = (r: ChunksResponse): void => {
      got.push([r.generation, r.mode]);
    };

    const fullGen = scheduler.requestBuild(DEFAULT_SCENE, 1.5, EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, record);
    const patchGen = scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, record);

    mock.emitResponse(fullReply(mock.sent[0])); // older full still reaches the caller
    expect(got).toEqual([[fullGen, 'full']]);

    const next = buildOf(mock.sent[1]);
    expect(next.generation).toBe(patchGen);
    expect(next.mode).toBe('patch'); // NOT promoted: no needless full rebuild chain mid-stroke
    expect(next.dirtyBounds).toEqual(box(0, 10));
    scheduler.dispose();
  });

  it('promotes a patch to full when the in-flight build is on a different voxel grid', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);

    scheduler.requestBuild(DEFAULT_SCENE, 0.7, EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);
    const gen2 = scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);

    mock.emitResponse(fullReply(mock.sent[0])); // stale, different grid -> dropped
    const next = buildOf(mock.sent[1]);
    expect(next.generation).toBe(gen2);
    expect(next.mode).toBe('full');
    scheduler.dispose();
  });

  it('a queued full build is never orphaned by a later patch', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);

    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);
    scheduler.requestBuild(DEFAULT_SCENE, 1.5, EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);
    const gen3 = scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(20, 30), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);

    mock.emitResponse(patchReply(mock.sent[0]));
    const next = buildOf(mock.sent[1]);
    expect(next.generation).toBe(gen3);
    expect(next.mode).toBe('full');
    scheduler.dispose();
  });

  it('promotes mismatched-voxel patches to a full build instead of merging', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);

    scheduler.requestPatch(DEFAULT_SCENE, 1.5, box(0, 10), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);
    scheduler.requestPatch(DEFAULT_SCENE, 0.7, box(20, 30), EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);

    mock.emitResponse(patchReply(mock.sent[0]));
    expect(buildOf(mock.sent[1]).mode).toBe('full');
    scheduler.dispose();
  });

  it('serializes sculpt + paint only when present, as structured-clone copies', () => {
    const mock = new MockWorker();
    const scheduler = new GeometryScheduler(() => mock);
    const stamped = applyPullStamp(EMPTY_SCULPT_FIELD, [0, 10, 0], 8, 0.5, false).field;

    scheduler.requestBuild(DEFAULT_SCENE, 1.5, EMPTY_SCULPT_FIELD, EMPTY_PAINT_FIELD, () => undefined);
    expect(buildOf(mock.sent[0]).sculpt).toBeUndefined();
    expect(buildOf(mock.sent[0]).paint).toBeUndefined();

    mock.emitResponse(fullReply(mock.sent[0]));
    scheduler.requestBuild(DEFAULT_SCENE, 1.5, stamped, EMPTY_PAINT_FIELD, () => undefined);
    const req = buildOf(mock.sent[1]);
    expect(req.sculpt?.bricks.length).toBe(stamped.bricks.size);
    scheduler.dispose();
  });
});
