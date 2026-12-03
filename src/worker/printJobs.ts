// Pure job handlers for the geometry worker's Milestone 6 commands. Kept out of
// `geometryWorker.ts` (which owns `self` / message plumbing) so Vitest can run them directly.

import { exportMesh } from '../core/export/exportModel';
import { parseStl, type ParseStlOptions } from '../core/io/stlParser';
import { analyzePrintability, type PrintReport } from '../core/print/printChecker';
import {
  EXPORT_VOXEL_SIZE,
  PRINT_CHECK_VOXEL_SIZE,
  buildPrintMeshAsync,
  createPrintSpaceSdf,
  type PrintMeshInput,
} from '../core/print/printMesh';
import { buildVoxelRemeshAsync } from '../core/print/voxelRemesh';
import { deserializePaintField } from '../core/sdf/paintField';
import { deserializeSculptField } from '../core/sdf/sculptField';
import { finishColour } from '../store/finishes';
import type { WorkerAssetRegistry } from './assetRegistry';
import type {
  AssetRegisteredResponse,
  ExportModelRequest,
  ExportReadyResponse,
  ParseStlRequest,
  PrintCheckRequest,
  PrintReportResponse,
  RegisterAssetRequest,
  StlParsedResponse,
  VoxelRemeshedResponse,
  VoxelRemeshRequest,
} from './protocol';

export interface JobContext {
  readonly registry: WorkerAssetRegistry;
  /** True once the job was cancelled; long loops poll it. */
  readonly shouldAbort: () => boolean;
  readonly yieldFn: () => Promise<void>;
}

export interface JobOutput<R> {
  readonly response: R;
  readonly transfer: Transferable[];
}

export function runRegisterAsset(
  msg: RegisterAssetRequest,
  registry: WorkerAssetRegistry,
): JobOutput<AssetRegisteredResponse> {
  const bvh = registry.register(msg.assetId, msg.positions, msg.indices, msg.colors);
  return {
    response: {
      type: 'assetRegistered',
      jobId: msg.jobId,
      assetId: msg.assetId,
      triangleCount: bvh.triangleCount,
      closed: bvh.closed,
    },
    transfer: [],
  };
}

export function runParseStl(msg: ParseStlRequest): JobOutput<StlParsedResponse> {
  const options: ParseStlOptions = {
    ...(msg.zUpToYUp !== undefined ? { zUpToYUp: msg.zUpToYUp } : {}),
    ...(msg.groundBase !== undefined ? { groundBase: msg.groundBase } : {}),
  };
  const parsed = parseStl(msg.buffer, options);
  return {
    response: {
      type: 'stlParsed',
      jobId: msg.jobId,
      assetId: parsed.assetId,
      positions: parsed.positions,
      indices: parsed.indices,
      triangleCount: parsed.triangleCount,
      bounds: parsed.bounds,
      rawBounds: parsed.rawBounds,
      sizeMm: parsed.sizeMm,
      centre: parsed.centre,
      format: parsed.format,
    },
    transfer: [parsed.positions.buffer, parsed.indices.buffer],
  };
}

function meshInput(
  msg: PrintCheckRequest | ExportModelRequest,
  ctx: JobContext,
  voxelSizeMm: number,
): PrintMeshInput {
  return {
    parts: ctx.registry.resolve(msg.parts),
    ...(msg.sculpt ? { sculpt: deserializeSculptField(msg.sculpt) } : {}),
    ...(msg.paint ? { paint: deserializePaintField(msg.paint) } : {}),
    flattenBase: msg.flattenBase,
    voxelSizeMm,
  };
}

/** Builds the watertight print mesh and runs every printability check. `null` = cancelled. */
export async function runPrintCheck(
  msg: PrintCheckRequest,
  ctx: JobContext,
): Promise<JobOutput<PrintReportResponse> | null> {
  const input = meshInput(msg, ctx, msg.voxelSizeMm ?? PRINT_CHECK_VOXEL_SIZE);
  const mesh = await buildPrintMeshAsync(input, ctx.shouldAbort, ctx.yieldFn);
  if (!mesh || ctx.shouldAbort()) return null;
  const sdf = createPrintSpaceSdf(input, mesh);
  const full = analyzePrintability(mesh, sdf, msg.plateSizeMm);

  // The main-body vertex list is only for auto-fixes; don't ship it to the UI.
  const report: PrintReport = {
    ...full,
    islands: { ...full.islands, mainVertexIndices: new Uint32Array(0) },
  };
  const transfer: Transferable[] = [
    report.thinWalls.thinWallVertexIndices.buffer,
    report.thinWalls.thinWallPositions.buffer,
  ];
  for (const island of report.islands.islands) {
    transfer.push(
      island.triangleIndices.buffer,
      island.vertexIndices.buffer,
      island.positions.buffer,
      island.trianglePositions.buffer,
    );
  }
  return { response: { type: 'printReport', jobId: msg.jobId, report }, transfer };
}

/**
 * Voxel Remesh: fuses the requested parts (Cut Outs included) into ONE watertight indexed mesh and
 * ships its typed arrays back zero-copy. `null` = cancelled.
 */
export async function runVoxelRemesh(
  msg: VoxelRemeshRequest,
  ctx: JobContext,
): Promise<JobOutput<VoxelRemeshedResponse> | null> {
  const result = await buildVoxelRemeshAsync(
    {
      parts: ctx.registry.resolve(msg.parts),
      voxelSizeMm: msg.voxelSizeMm,
      blendRadiusMm: msg.blendRadiusMm,
    },
    ctx.shouldAbort,
    ctx.yieldFn,
  );
  if (!result || ctx.shouldAbort()) return null;
  const { mesh } = result;
  return {
    response: {
      type: 'voxelRemeshed',
      jobId: msg.jobId,
      positions: mesh.positions,
      normals: mesh.normals,
      colors: mesh.colors,
      indices: mesh.indices,
      bounds: mesh.bounds,
      triangleCount: result.triangleCount,
      requestedVoxelSizeMm: result.requestedVoxelSizeMm,
      voxelSizeMm: result.voxelSizeMm,
    },
    transfer: [mesh.positions.buffer, mesh.normals.buffer, mesh.colors.buffer, mesh.indices.buffer],
  };
}

/** Meshes at crisp print resolution and encodes the requested format. `null` = cancelled. */
export async function runExportModel(
  msg: ExportModelRequest,
  ctx: JobContext,
): Promise<JobOutput<ExportReadyResponse> | null> {
  const input = meshInput(msg, ctx, msg.voxelSizeMm ?? EXPORT_VOXEL_SIZE);
  const mesh = await buildPrintMeshAsync(input, ctx.shouldAbort, ctx.yieldFn);
  if (!mesh || ctx.shouldAbort()) return null;
  if (mesh.triangleCount === 0) throw new Error('There is nothing to export yet — add some clay first');

  // Bake the active finish's colour transform so the file matches what the studio shows.
  const colors = new Float32Array(mesh.colors.length);
  for (let i = 0; i < mesh.colors.length; i += 3) {
    const c = finishColour(msg.finish, [
      mesh.colors[i] ?? 0,
      mesh.colors[i + 1] ?? 0,
      mesh.colors[i + 2] ?? 0,
    ]);
    colors[i] = c[0];
    colors[i + 1] = c[1];
    colors[i + 2] = c[2];
  }

  // Slicers are Z-up; AR formats stay Y-up.
  const upAxis = msg.upAxis ?? 'z';
  const result = exportMesh(msg.format, { ...mesh, colors }, {
    name: msg.name,
    finish: msg.finish,
    upAxis,
    ...(msg.previewPng
      ? { usdzExtraFiles: [{ name: 'preview.png', data: new Uint8Array(msg.previewPng) }] }
      : {}),
  });

  const bytes = result.bytes;
  const buffer =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : (bytes.slice().buffer as ArrayBuffer);
  return {
    response: {
      type: 'exportReady',
      jobId: msg.jobId,
      format: msg.format,
      mime: result.mime,
      extension: result.extension,
      buffer,
      triangleCount: mesh.triangleCount,
      voxelSizeMm: mesh.voxelSizeMm,
    },
    transfer: [buffer],
  };
}
