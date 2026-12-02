import type { AABB } from '../core/sdf/aabb';
import type { SerializedPaintField } from '../core/sdf/paintField';
import type { SerializedSculptField } from '../core/sdf/sculptTypes';
import type { ScenePart } from '../core/sdf/types';

export type BuildMode = 'full' | 'patch';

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
  /** Serialized sculpt displacement field (omitted / empty = unsculpted). */
  readonly sculpt?: SerializedSculptField;
  /** Serialized volumetric paint strokes (omitted / empty = unpainted). */
  readonly paint?: SerializedPaintField;
  /** `full` (default) rebuilds every chunk; `patch` meshes only chunks touching `dirtyBounds`. */
  readonly mode?: BuildMode;
  readonly dirtyBounds?: AABB;
}

export interface TransferredChunk {
  /** Stable `"cx,cy,cz"` identity so patches can replace / remove chunks in place. */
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

/** Alias matching the milestone spec's naming. */
export type ChunkMeshTransfer = TransferredChunk;

export interface ChunksResponse {
  readonly type: 'chunks';
  readonly jobId: number;
  readonly generation: number;
  readonly partIdTable: readonly string[];
  readonly chunks: readonly TransferredChunk[];
  /** `full` replaces every chunk; `patch` replaces / removes only the chunks in `touchedKeys`. */
  readonly mode: BuildMode;
  /** Patch only: every chunk key in the dirty region (a touched key absent from `chunks` is now empty). */
  readonly touchedKeys?: readonly string[];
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
