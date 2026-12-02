import { describe, expect, it } from 'vitest';
import { DEFAULT_SCENE } from '../core/sdf/types';
import type { WorkerRequest, WorkerResponse } from './protocol';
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
    });
    expect(results).toEqual([gen2]);

    scheduler.dispose();
  });
});
