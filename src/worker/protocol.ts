import type { FinishId } from '../core/document/types';
import type { StlBounds } from '../core/io/stlParser';
import type { PrintReport } from '../core/print/printChecker';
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

// ---------------------------------------------------------------------------
// Milestone 6 jobs: assets, STL parsing, print check, export.
// These are request/response jobs resolved by `jobId` — they never take part in the live
// latest-wins build generations, so a long export is never dropped by a newer drag.
// ---------------------------------------------------------------------------

/** Hands the worker a parsed mesh once; it builds + caches the BVH keyed by `assetId`. */
export interface RegisterAssetRequest {
  readonly type: 'registerAsset';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
  readonly assetId: string;
  /** Centred vertex positions in mm. */
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /** Optional per-vertex sRGB colours (RGB 0..1, 3 floats per vertex): painted sculpted meshes. */
  readonly colors?: Float32Array;
}

export interface ParseStlRequest {
  readonly type: 'parseStl';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
  readonly buffer: ArrayBuffer;
  /** Convert Z-up STL files to ClayPen's Y-up. */
  readonly zUpToYUp?: boolean;
  readonly groundBase?: boolean;
}

export interface PrintCheckRequest {
  readonly type: 'printCheck';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
  readonly parts: readonly ScenePart[];
  readonly sculpt?: SerializedSculptField;
  readonly paint?: SerializedPaintField;
  readonly flattenBase: boolean;
  readonly plateSizeMm: readonly [number, number, number];
  /** Defaults to the fast interactive Print Check resolution. */
  readonly voxelSizeMm?: number;
}

export type ExportFormatId = 'stl' | '3mf' | 'glb' | 'usdz';

export interface ExportModelRequest {
  readonly type: 'exportModel';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
  readonly parts: readonly ScenePart[];
  readonly sculpt?: SerializedSculptField;
  readonly paint?: SerializedPaintField;
  readonly format: ExportFormatId;
  readonly finish: FinishId;
  readonly flattenBase: boolean;
  readonly name: string;
  /** Defaults to the crisp 0.5 mm print resolution. */
  readonly voxelSizeMm?: number;
  /** STL / 3MF slicer orientation; the worker defaults these to Z-up (`'z'`). */
  readonly upAxis?: 'y' | 'z';
  /** Optional preview PNG packed into the USDZ (Quick Look thumbnail). */
  readonly previewPng?: ArrayBuffer;
}

/**
 * Fuses `parts` (world-space scene parts, Cut Outs included) into ONE watertight mesh. The worker
 * temporarily applies `blendRadiusMm` as the melt radius of every additive part so touching pieces
 * flow together (Smooth Join); `voxelSizeMm` is the Detail and may be raised to fit the memory budget.
 */
export interface VoxelRemeshRequest {
  readonly type: 'voxelRemesh';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
  readonly parts: readonly ScenePart[];
  readonly voxelSizeMm: number;
  readonly blendRadiusMm: number;
}

export interface CancelJobRequest {
  readonly type: 'cancel';
  readonly jobId: number;
  /** Unused by request/response jobs (they settle by jobId); keeps the request envelope uniform. */
  readonly generation?: number;
}

export interface AssetRegisteredResponse {
  readonly type: 'assetRegistered';
  readonly jobId: number;
  readonly assetId: string;
  readonly triangleCount: number;
  readonly closed: boolean;
}

export interface StlParsedResponse {
  readonly type: 'stlParsed';
  readonly jobId: number;
  /** Deterministic content hash → also the `assetId` for the document / AssetStore. */
  readonly assetId: string;
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  readonly bounds: StlBounds;
  readonly rawBounds: StlBounds;
  readonly sizeMm: readonly [number, number, number];
  readonly centre: readonly [number, number, number];
  readonly format: 'binary' | 'ascii';
}

export interface PrintReportResponse {
  readonly type: 'printReport';
  readonly jobId: number;
  readonly report: PrintReport;
}

export interface ExportReadyResponse {
  readonly type: 'exportReady';
  readonly jobId: number;
  readonly format: ExportFormatId;
  readonly mime: string;
  readonly extension: string;
  /** The finished file (transferred, zero-copy). */
  readonly buffer: ArrayBuffer;
  readonly triangleCount: number;
  readonly voxelSizeMm: number;
}

export interface VoxelRemeshedResponse {
  readonly type: 'voxelRemeshed';
  readonly jobId: number;
  /** The fused mesh in WORLD space (transferred, zero-copy). Empty arrays = nothing to remesh. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly triangleCount: number;
  /** Detail asked for, and the voxel size actually used (larger when the memory budget kicked in). */
  readonly requestedVoxelSizeMm: number;
  readonly voxelSizeMm: number;
}

export type JobResponse =
  | AssetRegisteredResponse
  | StlParsedResponse
  | PrintReportResponse
  | ExportReadyResponse
  | VoxelRemeshedResponse;

export type WorkerRequest =
  | WarmupRequest
  | BuildRequest
  | RegisterAssetRequest
  | ParseStlRequest
  | PrintCheckRequest
  | ExportModelRequest
  | VoxelRemeshRequest
  | CancelJobRequest;
export type WorkerResponse = ReadyResponse | ChunksResponse | ErrorResponse | JobResponse;
