import {
  buildDirtyChunksAsync,
  buildSceneChunksAsync,
  type SceneMeshResult,
} from '../core/mesher/chunkManager';
import { deserializePaintField } from '../core/sdf/paintField';
import { deserializeSculptField } from '../core/sdf/sculptField';
import { WorkerAssetRegistry } from './assetRegistry';
import {
  runExportModel,
  runParseStl,
  runPrintCheck,
  runRegisterAsset,
  runVoxelRemesh,
  type JobContext,
  type JobOutput,
} from './printJobs';
import type { BuildRequest, WorkerRequest, WorkerResponse } from './protocol';

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer: Transferable[]): void;
}

const ctx = self as unknown as WorkerScopeLike;

let latestGeneration = 0;

/** Imported-mesh BVHs, built once per content hash and shared by builds, checks and exports. */
const assets = new WorkerAssetRegistry();
/** Job ids the main thread cancelled (print check superseded / export dismissed). */
const cancelledJobs = new Set<number>();

const yieldToMacrotask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Runs a full or patch mesh for one request; `null` means it was pre-empted by a newer one. */
async function runBuild(
  msg: BuildRequest,
): Promise<{ result: SceneMeshResult; touchedKeys?: readonly string[] } | null> {
  const sculpt = msg.sculpt ? deserializeSculptField(msg.sculpt) : undefined;
  const paint = msg.paint ? deserializePaintField(msg.paint) : undefined;
  const aborted = (): boolean => msg.generation < latestGeneration;
  const parts = assets.resolve(msg.parts);

  if (msg.mode === 'patch' && msg.dirtyBounds) {
    const patch = await buildDirtyChunksAsync(
      parts,
      msg.voxelSize,
      msg.dirtyBounds,
      aborted,
      yieldToMacrotask,
      sculpt,
      paint,
    );
    return patch ? { result: patch, touchedKeys: patch.touchedKeys } : null;
  }

  const full = await buildSceneChunksAsync(
    parts,
    msg.voxelSize,
    aborted,
    yieldToMacrotask,
    sculpt,
    paint,
  );
  return full ? { result: full } : null;
}

/**
 * Runs a Milestone 6 request/response job (asset registration, STL parse, print check, export).
 * Failures reply with an `error` carrying the job id; cancelled jobs reply with nothing.
 */
async function handleJob(msg: WorkerRequest): Promise<void> {
  if (
    msg.type !== 'registerAsset' &&
    msg.type !== 'parseStl' &&
    msg.type !== 'printCheck' &&
    msg.type !== 'exportModel' &&
    msg.type !== 'voxelRemesh'
  ) {
    return;
  }
  const jobCtx: JobContext = {
    registry: assets,
    shouldAbort: () => cancelledJobs.has(msg.jobId),
    yieldFn: yieldToMacrotask,
  };
  try {
    let out: JobOutput<WorkerResponse> | null;
    switch (msg.type) {
      case 'registerAsset':
        out = runRegisterAsset(msg, assets);
        break;
      case 'parseStl':
        out = runParseStl(msg);
        break;
      case 'printCheck':
        out = await runPrintCheck(msg, jobCtx);
        break;
      case 'exportModel':
        out = await runExportModel(msg, jobCtx);
        break;
      case 'voxelRemesh':
        out = await runVoxelRemesh(msg, jobCtx);
        break;
    }
    if (out) ctx.postMessage(out.response, out.transfer);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Geometry worker job failed';
    ctx.postMessage({ type: 'error', jobId: msg.jobId, generation: 0, message }, []);
  } finally {
    cancelledJobs.delete(msg.jobId);
  }
}

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'warmup') {
    ctx.postMessage({ type: 'ready', jobId: msg.jobId, generation: msg.generation }, []);
    return;
  }
  if (msg.type === 'cancel') {
    cancelledJobs.add(msg.jobId);
    return;
  }
  if (msg.type !== 'build') {
    await handleJob(msg);
    return;
  }

  if (msg.generation < latestGeneration) {
    return;
  }
  latestGeneration = msg.generation;

  try {
    const built = await runBuild(msg);

    if (!built || msg.generation < latestGeneration) {
      return;
    }
    const { result, touchedKeys } = built;

    // Transfer ONLY the freshly meshed chunks' buffers (a patch ships just its dirty chunks).
    const transfer: Transferable[] = [];
    for (let i = 0; i < result.chunks.length; i++) {
      const c = result.chunks[i];
      if (!c) continue;
      transfer.push(
        c.positions.buffer,
        c.normals.buffer,
        c.colours.buffer,
        c.cavity.buffer,
        c.indices.buffer,
        c.partIds.buffer,
      );
    }

    const isPatch = touchedKeys !== undefined;
    ctx.postMessage(
      {
        type: 'chunks',
        jobId: msg.jobId,
        generation: msg.generation,
        partIdTable: result.partIdTable,
        chunks: result.chunks,
        mode: isPatch ? 'patch' : 'full',
        ...(isPatch ? { touchedKeys } : {}),
      },
      transfer,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Geometry worker failed';
    ctx.postMessage(
      {
        type: 'error',
        jobId: msg.jobId,
        generation: msg.generation,
        message,
      },
      [],
    );
  }
};
