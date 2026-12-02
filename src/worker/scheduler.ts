import type { ScenePart } from '../core/sdf/types';
import type { ChunksResponse, WorkerRequest, WorkerResponse } from './protocol';

export interface WorkerLike {
  onmessage: ((ev: { data: WorkerResponse }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
  postMessage(msg: WorkerRequest): void;
  terminate(): void;
}

export type WorkerFactory = () => WorkerLike;

export function createBrowserGeometryWorker(): WorkerLike {
  const raw = new Worker(new URL('./geometryWorker.ts', import.meta.url), {
    type: 'module',
  });
  const adapter: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (msg) => raw.postMessage(msg),
    terminate: () => raw.terminate(),
  };
  raw.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    adapter.onmessage?.({ data: ev.data });
  };
  raw.onerror = (ev: ErrorEvent) => {
    adapter.onerror?.({ message: ev.message });
  };
  return adapter;
}

interface PendingJob {
  readonly jobId: number;
  readonly generation: number;
  readonly parts: readonly ScenePart[];
  readonly voxelSize: number;
  readonly onSuccess: (res: ChunksResponse) => void;
  readonly onError?: (err: string) => void;
}

/**
 * Latest-wins geometry worker scheduler.
 * Only one job runs in-flight at a time; queued older jobs are discarded
 * without starting, and stale responses never reach the caller.
 */
export class GeometryScheduler {
  private worker: WorkerLike | null = null;
  private readonly factory: WorkerFactory;
  private nextJobId = 1;
  private latestGeneration = 0;
  private activeJob: PendingJob | null = null;
  private queuedJob: PendingJob | null = null;
  private onWarmupReady: (() => void) | null = null;
  private disposed = false;

  constructor(factory: WorkerFactory = createBrowserGeometryWorker) {
    this.factory = factory;
  }

  warmup(onReady?: () => void): void {
    if (this.disposed) return;
    this.onWarmupReady = onReady ?? null;
    const w = this.ensureWorker();
    w.postMessage({ type: 'warmup', jobId: 0, generation: 0 });
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const w = this.factory();
    w.onmessage = (ev) => this.handleMessage(ev.data);
    w.onerror = (ev) => {
      const errMsg = ev.message ?? 'Geometry worker error';
      const active = this.activeJob;
      this.activeJob = null;
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      if (active && active.generation === this.latestGeneration) {
        active.onError?.(errMsg);
      }
      this.flushQueue();
    };
    this.worker = w;
    return w;
  }

  schedule(
    parts: readonly ScenePart[],
    voxelSize: number,
    onSuccess: (res: ChunksResponse) => void,
    onError?: (err: string) => void,
  ): number {
    if (this.disposed) return this.latestGeneration;

    const generation = ++this.latestGeneration;
    const job: PendingJob = {
      jobId: this.nextJobId++,
      generation,
      parts,
      voxelSize,
      onSuccess,
      onError,
    };

    if (this.activeJob === null) {
      this.dispatch(job);
    } else {
      // Replace any older queued job — latest wins
      this.queuedJob = job;
    }

    return generation;
  }

  private dispatch(job: PendingJob): void {
    this.activeJob = job;
    const w = this.ensureWorker();
    w.postMessage({
      type: 'build',
      jobId: job.jobId,
      generation: job.generation,
      parts: job.parts,
      voxelSize: job.voxelSize,
    });
  }

  private handleMessage(msg: WorkerResponse): void {
    if (this.disposed) return;

    if (msg.type === 'ready') {
      this.onWarmupReady?.();
      this.onWarmupReady = null;
      return;
    }

    const active = this.activeJob;
    this.activeJob = null;

    // Drop stale generations unconditionally
    if (msg.generation === this.latestGeneration && active && active.generation === msg.generation) {
      if (msg.type === 'chunks') {
        active.onSuccess(msg);
      } else if (msg.type === 'error') {
        active.onError?.(msg.message);
      }
    }

    this.flushQueue();
  }

  private flushQueue(): void {
    if (this.disposed || this.activeJob !== null || this.queuedJob === null) return;
    const next = this.queuedJob;
    this.queuedJob = null;
    if (next.generation < this.latestGeneration) {
      return;
    }
    this.dispatch(next);
  }

  dispose(): void {
    this.disposed = true;
    this.activeJob = null;
    this.queuedJob = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
