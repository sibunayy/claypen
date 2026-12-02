// Colour 3MF exporter (3MF Core + Materials Extension). Zero imports from three, react, or DOM APIs.

import { hex2, quantizePalette } from './colourUtil';
import { mapUpAxis, type ExportMesh, type ExportOptions, type UpAxis } from './exportTypes';
import { escapeXml, fmtNum, TextBuilder } from './textBuilder';
import { createZip } from './zip';

export const THREEMF_CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
export const THREEMF_MATERIAL_NS = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02';
const MAX_PALETTE = 2048;

export interface ThreeMfExportOptions extends ExportOptions {
  /** `'z'` (default for slicers via the dispatcher) or `'y'` to keep ClayPen axes. Default `'y'`. */
  readonly upAxis?: UpAxis;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;

/** Builds the `3D/3dmodel.model` XML (colour group id 2, one mesh object id 1). */
export function buildThreeMfModelXml(mesh: ExportMesh, options: ThreeMfExportOptions = {}): Uint8Array {
  const upAxis = options.upAxis ?? 'y';
  const title = escapeXml(options.name ?? 'ClayPen Toy');
  const vertexCount = Math.floor(mesh.positions.length / 3);
  const triCount = Math.floor(mesh.indices.length / 3);
  const { palette, vertexColour } = quantizePalette(mesh.colors, MAX_PALETTE);

  const xml = new TextBuilder();
  xml.push('<?xml version="1.0" encoding="UTF-8"?>\n');
  xml.push(
    `<model unit="millimeter" xml:lang="en-US" xmlns="${THREEMF_CORE_NS}" xmlns:m="${THREEMF_MATERIAL_NS}">\n`,
  );
  xml.push(` <metadata name="Title">${title}</metadata>\n`);
  xml.push(' <metadata name="Application">ClayPen</metadata>\n');
  xml.push(' <resources>\n');
  xml.push('  <m:colorgroup id="2">\n');
  for (const [r, g, b] of palette) xml.push(`   <m:color color="#${hex2(r)}${hex2(g)}${hex2(b)}FF"/>\n`);
  xml.push('  </m:colorgroup>\n');
  xml.push('  <object id="1" type="model" pid="2" pindex="0">\n   <mesh>\n    <vertices>\n');
  for (let v = 0; v < vertexCount; v++) {
    const p = mapUpAxis(
      mesh.positions[v * 3] ?? 0,
      mesh.positions[v * 3 + 1] ?? 0,
      mesh.positions[v * 3 + 2] ?? 0,
      upAxis,
    );
    xml.push(`     <vertex x="${fmtNum(p[0], 4)}" y="${fmtNum(p[1], 4)}" z="${fmtNum(p[2], 4)}"/>\n`);
  }
  xml.push('    </vertices>\n    <triangles>\n');
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3] ?? 0;
    const b = mesh.indices[t * 3 + 1] ?? 0;
    const c = mesh.indices[t * 3 + 2] ?? 0;
    xml.push(
      `     <triangle v1="${a}" v2="${b}" v3="${c}" pid="2" p1="${vertexColour[a] ?? 0}" p2="${vertexColour[b] ?? 0}" p3="${vertexColour[c] ?? 0}"/>\n`,
    );
  }
  xml.push('    </triangles>\n   </mesh>\n  </object>\n </resources>\n');
  xml.push(' <build>\n  <item objectid="1"/>\n </build>\n</model>\n');
  return xml.toBytes();
}

/** Spec-compliant colour `.3mf` (ZIP: content types, rels, model with a `m:colorgroup`). */
export function exportColour3mf(mesh: ExportMesh, options: ThreeMfExportOptions = {}): Uint8Array {
  const enc = new TextEncoder();
  return createZip([
    { name: '[Content_Types].xml', data: enc.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: enc.encode(RELS) },
    { name: '3D/3dmodel.model', data: buildThreeMfModelXml(mesh, options) },
  ]);
}
