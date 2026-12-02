import type { ScenePart } from '../core/sdf/types';

export interface WarmupRequest {
  readonly type: 'warmup';
  readonly jobId: number;
  readonly generation: number;
}

export interface BuildRequest {
  readonly type: 'build';
  readonly jobId: number;
  readonly generation: number;
  readonly parts: readonly ScenePart[];
  readonly voxelSize: number;
}

export interface TransferredChunk {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colours: Float32Array;
  readonly cavity: Float32Array;
  readonly indices: Uint32Array;
  readonly partIds: Uint32Array;
}

export interface ChunksResponse {
  readonly type: 'chunks';
  readonly jobId: number;
  readonly generation: number;
  readonly partIdTable: readonly string[];
  readonly chunks: readonly TransferredChunk[];
}

export interface ReadyResponse {
  readonly type: 'ready';
  readonly jobId: number;
  readonly generation: number;
}

export interface ErrorResponse {
  readonly type: 'error';
  readonly jobId: number;
  readonly generation: number;
  readonly message: string;
}

export type WorkerRequest = WarmupRequest | BuildRequest;
export type WorkerResponse = ReadyResponse | ChunksResponse | ErrorResponse;
