import { buildSceneChunksAsync } from '../core/mesher/chunkManager';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer: Transferable[]): void;
}

const ctx = self as unknown as WorkerScopeLike;

let latestGeneration = 0;

const yieldToMacrotask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'warmup') {
    ctx.postMessage({ type: 'ready', jobId: msg.jobId, generation: msg.generation }, []);
    return;
  }
  if (msg.type !== 'build') return;

  if (msg.generation < latestGeneration) {
    return;
  }
  latestGeneration = msg.generation;

  try {
    const result = await buildSceneChunksAsync(
      msg.parts,
      msg.voxelSize,
      () => msg.generation < latestGeneration,
      yieldToMacrotask,
    );

    if (!result || msg.generation < latestGeneration) {
      return;
    }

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

    ctx.postMessage(
      {
        type: 'chunks',
        jobId: msg.jobId,
        generation: msg.generation,
        partIdTable: result.partIdTable,
        chunks: result.chunks,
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
