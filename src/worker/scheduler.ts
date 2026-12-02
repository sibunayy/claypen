import { unionAABB, type AABB } from '../core/sdf/aabb';
import {
  EMPTY_PAINT_FIELD,
  isPaintFieldEmpty,
  serializePaintField,
  type PaintFieldData,
} from '../core/sdf/paintField';
import { serializeSculptField } from '../core/sdf/sculptField';
import { EMPTY_SCULPT_FIELD, isSculptFieldEmpty, type SculptFieldData } from '../core/sdf/sculptTypes';
import type { ScenePart } from '../core/sdf/types';
import type { BuildMode, ChunksResponse, WorkerRequest, WorkerResponse } from './protocol';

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
  readonly mode: BuildMode;
  readonly parts: readonly ScenePart[];
  readonly voxelSize: number;
  readonly sculpt: SculptFieldData;
  readonly paint: PaintFieldData;
  /** Region to re-mesh; always set for `patch` jobs. */
  readonly dirtyBounds?: AABB;
  readonly onSuccess: (res: ChunksResponse) => void;
  readonly onError?: (err: string) => void;
  /**
   * In-flight job (full or patch) whose result must still be applied even though a newer patch on
   * the same voxel grid exists: the newer patch(es) cover everything submitted after it.
   */
  deliverIfStale: boolean;
}

type SubmitRequest = Omit<PendingJob, 'jobId' | 'generation' | 'deliverIfStale'>;

/**
 * Latest-wins geometry worker scheduler.
 * Only one job runs in-flight at a time; queued older jobs are discarded
 * without starting, and stale full-build responses never reach the caller.
 *
 * Patches (incremental dirty-chunk remeshes) are coalesced instead of dropped so no sculpted
 * area is ever skipped: a queued patch absorbs a newer patch's bounds (union); a full build
 * supersedes queued patches; a patch that cannot be merged safely (different voxel size, or a
 * queued full build it would orphan) is promoted to a full build.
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
      } else if (active?.deliverIfStale) {
        this.promoteQueuedToFull();
      }
      this.flushQueue();
    };
    this.worker = w;
    return w;
  }

  /** Backwards-compatible full build of an unsculpted, unpainted scene. */
  schedule(
    parts: readonly ScenePart[],
    voxelSize: number,
    onSuccess: (res: ChunksResponse) => void,
    onError?: (err: string) => void,
  ): number {
    return this.requestBuild(
      parts,
      voxelSize,
      EMPTY_SCULPT_FIELD,
      EMPTY_PAINT_FIELD,
      onSuccess,
      onError,
    );
  }

  /** Full rebuild of every chunk (supersedes any queued patch). */
  requestBuild(
    parts: readonly ScenePart[],
    voxelSize: number,
    sculpt: SculptFieldData,
    paint: PaintFieldData,
    onResult: (res: ChunksResponse) => void,
    onError?: (err: string) => void,
  ): number {
    return this.submit({
      mode: 'full',
      parts,
      voxelSize,
      sculpt,
      paint,
      onSuccess: onResult,
      onError,
    });
  }

  /** Incremental remesh of only the chunks touching `dirtyBounds`. */
  requestPatch(
    parts: readonly ScenePart[],
    voxelSize: number,
    dirtyBounds: AABB,
    sculpt: SculptFieldData,
    paint: PaintFieldData,
    onResult: (res: ChunksResponse) => void,
    onError?: (err: string) => void,
  ): number {
    return this.submit({
      mode: 'patch',
      parts,
      voxelSize,
      dirtyBounds,
      sculpt,
      paint,
      onSuccess: onResult,
      onError,
    });
  }

  private submit(request: SubmitRequest): number {
    if (this.disposed) return this.latestGeneration;

    const generation = ++this.latestGeneration;
    let job: PendingJob = {
      ...request,
      jobId: this.nextJobId++,
      generation,
      deliverIfStale: false,
    };

    if (job.mode === 'patch') {
      job = this.mergeSuperseded(job);
    }

    // Decide whether the in-flight job still deserves delivery once this newer job exists.
    const active = this.activeJob;
    if (active) {
      active.deliverIfStale = job.mode === 'patch' && active.voxelSize === job.voxelSize;
    }

    if (active === null) {
      this.dispatch(job);
    } else {
      // Replace any older queued job — latest wins (its patch bounds were merged above).
      this.queuedJob = job;
    }

    return generation;
  }

  /**
   * Folds the queued job's work into a new patch: unions bounds with a compatible queued patch,
   * or promotes the new job to a full build when the queued work cannot be expressed as a patch
   * (queued full build, or a different voxel size).
   */
  private mergeSuperseded(job: PendingJob): PendingJob {
    if (job.dirtyBounds === undefined) return job;
    // An in-flight job on a different voxel grid will be dropped and its result can't be patched
    // onto, so rebuild everything on the new grid instead. (Same-grid in-flight jobs, full or
    // patch, still deliver — the queued patch bounds cover everything submitted after them.)
    const active = this.activeJob;
    if (active && active.voxelSize !== job.voxelSize) {
      return this.promoteToFull(job);
    }
    const queued = this.queuedJob;
    if (queued === null) return job;
    if (queued.mode === 'patch' && queued.voxelSize === job.voxelSize && queued.dirtyBounds) {
      return { ...job, dirtyBounds: unionAABB(queued.dirtyBounds, job.dirtyBounds) };
    }
    return this.promoteToFull(job);
  }

  private promoteToFull(job: PendingJob): PendingJob {
    const { dirtyBounds: _dropped, ...rest } = job;
    void _dropped;
    return { ...rest, mode: 'full' };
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
      mode: job.mode,
      ...(job.dirtyBounds ? { dirtyBounds: job.dirtyBounds } : {}),
      // Immutable main-thread bricks are structured-cloned (never transferred / neutered).
      ...(isSculptFieldEmpty(job.sculpt)
        ? {}
        : { sculpt: serializeSculptField(job.sculpt, { copy: false }) }),
      ...(isPaintFieldEmpty(job.paint) ? {} : { paint: serializePaintField(job.paint) }),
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

    // Drop stale generations — except an in-flight patch that a newer compatible patch builds on.
    if (active && active.generation === msg.generation) {
      const current = msg.generation === this.latestGeneration;
      if (msg.type === 'chunks' && (current || active.deliverIfStale)) {
        active.onSuccess(msg);
      } else if (msg.type === 'error' && current) {
        active.onError?.(msg.message);
      } else if (msg.type === 'error' && active.deliverIfStale) {
        this.promoteQueuedToFull();
      }
    }

    this.flushQueue();
  }

  /** A lost in-flight patch can't be recovered region-wise: rebuild everything in its place. */
  private promoteQueuedToFull(): void {
    if (this.queuedJob && this.queuedJob.mode === 'patch') {
      this.queuedJob = this.promoteToFull(this.queuedJob);
    }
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
