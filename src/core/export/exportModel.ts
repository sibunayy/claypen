// Format dispatcher for the four exporters. Zero imports from three, react, or DOM APIs.

import { MIME_TYPES, type ExportFormat, type ExportMesh, type ExportOptions, type ExportResult, type UpAxis } from './exportTypes';
import { exportGlb } from './glbExport';
import { exportBinaryStl } from './stlExport';
import { exportColour3mf } from './threemfExport';
import { exportUsdz, type UsdzExportOptions } from './usdzExport';

export interface ExportModelOptions extends ExportOptions {
  /** Slicer up axis for STL / 3MF. Default `'y'` (ClayPen axes) — pass `'z'` for slicers. */
  readonly upAxis?: UpAxis;
  readonly usdzExtraFiles?: UsdzExportOptions['extraFiles'];
}

export function exportMesh(
  format: ExportFormat,
  mesh: ExportMesh,
  options: ExportModelOptions = {},
): ExportResult {
  const common: ExportOptions = {
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.finish !== undefined ? { finish: options.finish } : {}),
  };
  const upAxis = options.upAxis ?? 'y';
  let bytes: Uint8Array;
  switch (format) {
    case 'stl':
      bytes = exportBinaryStl(mesh, { upAxis });
      break;
    case '3mf':
      bytes = exportColour3mf(mesh, { ...common, upAxis });
      break;
    case 'glb':
      bytes = exportGlb(mesh, common);
      break;
    case 'usdz':
      bytes = exportUsdz(mesh, {
        ...common,
        ...(options.usdzExtraFiles ? { extraFiles: options.usdzExtraFiles } : {}),
      });
      break;
  }
  return { bytes, mime: MIME_TYPES[format], extension: format };
}
