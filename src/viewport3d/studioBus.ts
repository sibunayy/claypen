// Imperative command bus for the 3D studio camera / framing / projection, plus the Milestone 6
// bridge to the app's ONE geometry worker (owned by the studio's controller).
//
// React chrome (orientation pills, keyboard shortcuts, Print Check, Export, the drop overlay)
// calls these functions without re-rendering the WebGL canvas. `StudioViewport3D` registers the
// live controller sink on mount and clears it on unmount, so late calls are harmless no-ops.

import type { PrintReport } from '../core/print/printChecker';
import type { ImportOutcome } from '../io/importFile';
import type { CameraProjection, GizmoMode } from '../store/uiStore';
import type { ExportFormatId, PrintReportResponse } from '../worker/protocol';
import type { ExportJob, GeometryScheduler } from '../worker/scheduler';
import type { ViewPreset } from './cameraPresets';
import type { RemeshOutcome } from './StudioController';

export interface StudioExportOptions {
  /** Quick Look thumbnail packed into a USDZ (PNG bytes). */
  readonly previewPng?: ArrayBuffer;
}

export interface StudioCommands {
  frameAll(): void;
  frameSelected(): void;
  setViewPreset(preset: ViewPreset): void;
  setProjectionMode(mode: CameraProjection): void;
  toggleProjection(): void;
  setGizmoMode(mode: GizmoMode): void;
  /** Aborts an in-flight gizmo drag (Escape / context loss). */
  cancelTransform(): void;

  /** The shared geometry scheduler, or `null` before the studio has mounted. */
  getScheduler(): GeometryScheduler | null;
  /** Print Check on the live document (`null` result = superseded or no studio). */
  runPrintCheck(plateSizeMm: readonly [number, number, number]): Promise<PrintReportResponse | null>;
  /** Starts an export on the shared worker (`null` before the studio has mounted). */
  runExport(format: ExportFormatId, options?: StudioExportOptions): ExportJob | null;
  /** Amber / coral highlights on the 3D model; `null` clears them. */
  setPrintHighlights(report: PrintReport | null): void;
  /** Synchronous render + PNG data URL (`''` when no live 3D context). */
  capturePreviewPng(maxSize?: number): string;
  /** Imports STL bytes through the shared worker (`null` before the studio has mounted). */
  importStlBuffer(buffer: ArrayBuffer, name: string): Promise<ImportOutcome> | null;
  /**
   * Voxel Remesh: fuses the chosen parts in the worker and resolves with the fused mesh for the
   * caller to commit (`null` when superseded or before the studio has mounted).
   */
  runVoxelRemesh(scope: 'selected' | 'all', detailMm: number, blendMm: number): Promise<RemeshOutcome | null>;
}

const NOOP_COMMANDS: StudioCommands = {
  frameAll: () => undefined,
  frameSelected: () => undefined,
  setViewPreset: () => undefined,
  setProjectionMode: () => undefined,
  toggleProjection: () => undefined,
  setGizmoMode: () => undefined,
  cancelTransform: () => undefined,
  getScheduler: () => null,
  runPrintCheck: () => Promise.resolve(null),
  runExport: () => null,
  setPrintHighlights: () => undefined,
  capturePreviewPng: () => '',
  importStlBuffer: () => null,
  runVoxelRemesh: () => Promise.resolve(null),
};

let active: StudioCommands | null = null;

/** Registers the live controller. Returns a cleanup that only clears its own registration. */
export function registerStudioCommands(commands: StudioCommands): () => void {
  active = commands;
  return () => {
    if (active === commands) active = null;
  };
}

/** Always-safe imperative entry points. */
export const studioBus: StudioCommands = {
  frameAll: () => active?.frameAll(),
  frameSelected: () => active?.frameSelected(),
  setViewPreset: (preset) => active?.setViewPreset(preset),
  setProjectionMode: (mode) => active?.setProjectionMode(mode),
  toggleProjection: () => active?.toggleProjection(),
  setGizmoMode: (mode) => active?.setGizmoMode(mode),
  cancelTransform: () => active?.cancelTransform(),
  getScheduler: () => active?.getScheduler() ?? null,
  runPrintCheck: (plate) => active?.runPrintCheck(plate) ?? Promise.resolve(null),
  runExport: (format, options) => active?.runExport(format, options) ?? null,
  setPrintHighlights: (report) => active?.setPrintHighlights(report),
  capturePreviewPng: (maxSize) => active?.capturePreviewPng(maxSize) ?? '',
  importStlBuffer: (buffer, name) => active?.importStlBuffer(buffer, name) ?? null,
  runVoxelRemesh: (scope, detail, blend) =>
    active?.runVoxelRemesh(scope, detail, blend) ?? Promise.resolve(null),
};

export { NOOP_COMMANDS };
