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
import type {
  AssetRegisteredResponse,
  BuildMode,
  ChunksResponse,
  ExportFormatId,
  ExportReadyResponse,
  JobResponse,
  PrintCheckRequest,
  PrintReportResponse,
  StlParsedResponse,
  VoxelRemeshedResponse,
  WorkerRequest,
  WorkerResponse,
} from './protocol';
import type { FinishId } from '../core/document/types';

export interface WorkerLike {
  onmessage: ((ev: { data: WorkerResponse }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
  postMessage(msg: WorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

function isJobResponse(msg: WorkerResponse): msg is JobResponse {
  return (
    msg.type === 'assetRegistered' ||
    msg.type === 'stlParsed' ||
    msg.type === 'printReport' ||
    msg.type === 'exportReady' ||
    msg.type === 'voxelRemeshed'
  );
}

/** A pending Milestone 6 request/response job (print check, export, STL parse, asset register). */
interface JobSettler {
  resolve(response: JobResponse | null): void;
  reject(error: Error): void;
}

export interface PrintCheckParams {
  readonly parts: readonly ScenePart[];
  readonly sculpt: SculptFieldData;
  readonly paint: PaintFieldData;
  readonly flattenBase: boolean;
  readonly plateSizeMm: PrintCheckRequest['plateSizeMm'];
  readonly voxelSizeMm?: number;
}

export interface ExportModelParams {
  readonly parts: readonly ScenePart[];
  readonly sculpt: SculptFieldData;
  readonly paint: PaintFieldData;
  readonly format: ExportFormatId;
  readonly finish: FinishId;
  readonly flattenBase: boolean;
  readonly name: string;
  readonly voxelSizeMm?: number;
  readonly upAxis?: 'y' | 'z';
  readonly previewPng?: ArrayBuffer;
}

export interface VoxelRemeshParams {
  readonly parts: readonly ScenePart[];
  /** Detail: voxel size in mm (the worker raises it when the grid would not fit in memory). */
  readonly voxelSizeMm: number;
  /** Smooth Join: blend radius in mm applied to every additive part for this one pass. */
  readonly blendRadiusMm: number;
}

export interface ExportJob {
  readonly jobId: number;
  /** Resolves with the finished file; `null` when cancelled. Rejects on a worker failure. */
  readonly promise: Promise<ExportReadyResponse | null>;
}

export type WorkerFactory = () => WorkerLike;

export function createBrowserGeometryWorker(): WorkerLike {
  const raw = new Worker(new URL('./geometryWorker.ts', import.meta.url), {
    type: 'module',
  });
  const adapter: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (msg, transfer) =>
      transfer && transfer.length > 0 ? raw.postMessage(msg, transfer) : raw.postMessage(msg),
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
  /** Pending request/response jobs by id (print check, export, parse, asset registration). */
  private readonly jobs = new Map<number, JobSettler>();
  /** Main-thread copies of registered assets so a restarted worker can be re-seeded. */
  private readonly registeredAssets = new Map<
    string,
    { positions: Float32Array; indices: Uint32Array; colors?: Float32Array }
  >();
  private latestPrintJobId = 0;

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
      this.failAllJobs(errMsg);
      if (active && active.generation === this.latestGeneration) {
        active.onError?.(errMsg);
      } else if (active?.deliverIfStale) {
        this.promoteQueuedToFull();
      }
      this.flushQueue();
    };
    this.worker = w;
    // A fresh worker has an empty registry: re-seed it with every asset we still hold.
    for (const [assetId, asset] of this.registeredAssets) {
      w.postMessage({
        type: 'registerAsset',
        jobId: this.nextJobId++,
        assetId,
        positions: asset.positions,
        indices: asset.indices,
        ...(asset.colors ? { colors: asset.colors } : {}),
      });
    }
    return w;
  }

  // -------------------------------------------------------------------------
  // Milestone 6 jobs (never part of the live latest-wins generations)
  // -------------------------------------------------------------------------

  private failAllJobs(message: string): void {
    const pending = [...this.jobs.values()];
    this.jobs.clear();
    for (const job of pending) job.reject(new Error(message));
  }

  private runJob<T extends JobResponse>(
    make: (jobId: number) => WorkerRequest,
    transfer: Transferable[] = [],
  ): { jobId: number; promise: Promise<T | null> } {
    if (this.disposed) return { jobId: 0, promise: Promise.resolve(null) };
    const jobId = this.nextJobId++;
    const promise = new Promise<T | null>((resolve, reject) => {
      this.jobs.set(jobId, { resolve: (r) => resolve(r as T | null), reject });
    });
    this.ensureWorker().postMessage(make(jobId), transfer);
    return { jobId, promise };
  }

  /** True once `registerAsset` was called for `assetId` (synchronous; the worker has it queued in order). */
  hasAsset(assetId: string): boolean {
    return this.registeredAssets.has(assetId);
  }

  /** Cancels a running job: the promise resolves `null` and the worker stops at its next slice. */
  cancelJob(jobId: number): void {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.jobs.delete(jobId);
    this.worker?.postMessage({ type: 'cancel', jobId });
    job.resolve(null);
  }

  /**
   * Seeds the worker with a parsed mesh once (it builds + caches the BVH by `assetId`). By default
   * the arrays are structured-cloned so the caller (AssetStore) keeps its copy and a restarted
   * worker can be re-seeded; pass `transfer: true` to hand the buffers over zero-copy instead.
   */
  registerAsset(
    assetId: string,
    positions: Float32Array,
    indices: Uint32Array,
    options: { transfer?: boolean; colors?: Float32Array } = {},
  ): Promise<AssetRegisteredResponse | null> {
    const transfer = options.transfer === true;
    const colors = options.colors;
    if (!transfer) this.registeredAssets.set(assetId, { positions, indices, ...(colors ? { colors } : {}) });
    return this.runJob<AssetRegisteredResponse>(
      (jobId) => ({
        type: 'registerAsset',
        jobId,
        assetId,
        positions,
        indices,
        ...(colors ? { colors } : {}),
      }),
      transfer ? [positions.buffer, indices.buffer, ...(colors ? [colors.buffer] : [])] : [],
    ).promise;
  }

  /**
   * Voxel Remesh: fuses `params.parts` into ONE watertight mesh in the worker. Register every mesh
   * the parts reference first. Resolves `null` when cancelled; rejects on a worker failure.
   */
  voxelRemesh(params: VoxelRemeshParams): {
    readonly jobId: number;
    readonly promise: Promise<VoxelRemeshedResponse | null>;
  } {
    return this.runJob<VoxelRemeshedResponse>((jobId) => ({
      type: 'voxelRemesh',
      jobId,
      parts: params.parts,
      voxelSizeMm: params.voxelSizeMm,
      blendRadiusMm: params.blendRadiusMm,
    }));
  }

  /** Parses an STL off the main thread. The input buffer is transferred (neutered) by default. */
  parseStl(
    buffer: ArrayBuffer,
    options: { zUpToYUp?: boolean; groundBase?: boolean; copyInput?: boolean } = {},
  ): Promise<StlParsedResponse | null> {
    return this.runJob<StlParsedResponse>(
      (jobId) => ({
        type: 'parseStl',
        jobId,
        buffer,
        ...(options.zUpToYUp !== undefined ? { zUpToYUp: options.zUpToYUp } : {}),
        ...(options.groundBase !== undefined ? { groundBase: options.groundBase } : {}),
      }),
      options.copyInput ? [] : [buffer],
    ).promise;
  }

  /** Builds the print mesh and checks it. A newer print check supersedes (resolves `null`) the older. */
  printCheck(params: PrintCheckParams): Promise<PrintReportResponse | null> {
    if (this.latestPrintJobId !== 0) this.cancelJob(this.latestPrintJobId);
    const job = this.runJob<PrintReportResponse>((jobId) => ({
      type: 'printCheck',
      jobId,
      parts: params.parts,
      flattenBase: params.flattenBase,
      plateSizeMm: params.plateSizeMm,
      ...(params.voxelSizeMm !== undefined ? { voxelSizeMm: params.voxelSizeMm } : {}),
      ...(isSculptFieldEmpty(params.sculpt)
        ? {}
        : { sculpt: serializeSculptField(params.sculpt, { copy: false }) }),
      ...(isPaintFieldEmpty(params.paint) ? {} : { paint: serializePaintField(params.paint) }),
    }));
    this.latestPrintJobId = job.jobId;
    return job.promise;
  }

  /** Meshes at crisp 0.5 mm and encodes `format`; the file comes back as a transferred ArrayBuffer. */
  exportModel(params: ExportModelParams): ExportJob {
    const job = this.runJob<ExportReadyResponse>(
      (jobId) => ({
        type: 'exportModel',
        jobId,
        parts: params.parts,
        format: params.format,
        finish: params.finish,
        flattenBase: params.flattenBase,
        name: params.name,
        ...(params.voxelSizeMm !== undefined ? { voxelSizeMm: params.voxelSizeMm } : {}),
        ...(params.upAxis !== undefined ? { upAxis: params.upAxis } : {}),
        ...(params.previewPng ? { previewPng: params.previewPng } : {}),
        ...(isSculptFieldEmpty(params.sculpt)
          ? {}
          : { sculpt: serializeSculptField(params.sculpt, { copy: false }) }),
        ...(isPaintFieldEmpty(params.paint) ? {} : { paint: serializePaintField(params.paint) }),
      }),
      params.previewPng ? [params.previewPng] : [],
    );
    return { jobId: job.jobId, promise: job.promise };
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

    // Request/response jobs settle by id and never touch the live build bookkeeping.
    if (isJobResponse(msg)) {
      const job = this.jobs.get(msg.jobId);
      if (job) {
        this.jobs.delete(msg.jobId);
        if (this.latestPrintJobId === msg.jobId) this.latestPrintJobId = 0;
        job.resolve(msg);
      }
      return;
    }
    if (msg.type === 'error' && this.jobs.has(msg.jobId)) {
      const job = this.jobs.get(msg.jobId);
      this.jobs.delete(msg.jobId);
      if (this.latestPrintJobId === msg.jobId) this.latestPrintJobId = 0;
      job?.reject(new Error(msg.message));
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
    const pending = [...this.jobs.values()];
    this.jobs.clear();
    for (const job of pending) job.resolve(null);
    this.registeredAssets.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
