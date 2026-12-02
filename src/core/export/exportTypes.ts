// Shared exporter types. Zero imports from three, react, or DOM APIs.

import type { FinishId } from '../document/types';

/**
 * The mesh every exporter consumes: ClayPen print space, millimetres, Y up, centred on X = 0 /
 * Z = 0 and grounded at Y = 0. `PrintMesh` satisfies this structurally.
 */
export interface ExportMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** sRGB-authored vertex colours, 0..1 (3 per vertex). */
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
}

export type ExportFormat = 'stl' | '3mf' | 'glb' | 'usdz';

export interface ExportOptions {
  /** Model / file title (also the glTF node name and the USD stage doc). */
  readonly name?: string;
  /** Active finish; drives the PBR material of GLB and USDZ. */
  readonly finish?: FinishId;
}

/**
 * Slicer orientation for STL and 3MF. ClayPen is Y-up; slicers (and the 3MF spec) are Z-up, so
 * `'z'` rotates +90° about X ((x, y, z) → (x, -z, y)) — the model then lies correctly on the bed.
 */
export type UpAxis = 'y' | 'z';

export interface ExportResult {
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly extension: string;
}

export const MIME_TYPES: Readonly<Record<ExportFormat, string>> = {
  stl: 'model/stl',
  '3mf': 'model/3mf',
  glb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
};

/** Maps a Y-up print-space vertex to the requested up axis. */
export function mapUpAxis(
  x: number,
  y: number,
  z: number,
  upAxis: UpAxis,
): readonly [number, number, number] {
  return upAxis === 'z' ? [x, -z, y] : [x, y, z];
}
