// Apple AR Quick Look (.usdz) exporter. Zero imports from three, react, or DOM APIs.
//
// A USDZ is an UNCOMPRESSED ZIP whose file data all start on 64-byte boundaries; the first file
// is the root layer (`model.usda`, ASCII USD 1.0). Millimetres are converted to metres so the
// toy shows up at its true real-world size on the user's desk.

import { srgbToLinear } from './colourUtil';
import type { ExportMesh, ExportOptions } from './exportTypes';
import { finishMaterial } from './finishMaterials';
import { fmtNum, TextBuilder } from './textBuilder';
import { createZip, type ZipEntry } from './zip';

export const USDZ_ALIGNMENT = 64;
export const USD_PRIM_NAME = 'ClayPenModel';
const MM_TO_M = 0.001;

export interface UsdzExportOptions extends ExportOptions {
  /** Extra archive members (e.g. a `preview.png` thumbnail for Quick Look). */
  readonly extraFiles?: readonly ZipEntry[];
}

function usdString(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
}

/** Builds the ASCII USD (`model.usda`) layer. */
export function buildUsda(mesh: ExportMesh, options: ExportOptions = {}): Uint8Array {
  const material = finishMaterial(options.finish);
  const vertexCount = Math.floor(mesh.positions.length / 3);
  const triCount = Math.floor(mesh.indices.length / 3);
  const root = `/${USD_PRIM_NAME}`;
  const num = (v: number): string => fmtNum(v, 6);

  const text = new TextBuilder();
  text.push('#usda 1.0\n(\n');
  text.push(`    defaultPrim = "${USD_PRIM_NAME}"\n`);
  text.push(`    doc = ${usdString(`ClayPen - ${options.name ?? 'Toy'}`)}\n`);
  text.push('    metersPerUnit = 1\n');
  text.push('    upAxis = "Y"\n)\n\n');
  text.push(`def Xform "${USD_PRIM_NAME}" (\n    kind = "component"\n)\n{\n`);
  text.push('    def Mesh "Model" (\n        prepend apiSchemas = ["MaterialBindingAPI"]\n    )\n    {\n');
  text.push('        uniform bool doubleSided = false\n');
  text.push('        uniform token orientation = "rightHanded"\n');
  text.push('        uniform token subdivisionScheme = "none"\n');

  const min = mesh.bounds.min;
  const max = mesh.bounds.max;
  text.push(
    `        float3[] extent = [(${num(min[0] * MM_TO_M)}, ${num(min[1] * MM_TO_M)}, ${num(min[2] * MM_TO_M)}), (${num(max[0] * MM_TO_M)}, ${num(max[1] * MM_TO_M)}, ${num(max[2] * MM_TO_M)})]\n`,
  );

  text.push('        int[] faceVertexCounts = [');
  for (let t = 0; t < triCount; t++) text.push(t === 0 ? '3' : ', 3');
  text.push(']\n');

  text.push('        int[] faceVertexIndices = [');
  for (let i = 0; i < mesh.indices.length; i++) {
    text.push(i === 0 ? `${mesh.indices[i] ?? 0}` : `, ${mesh.indices[i] ?? 0}`);
  }
  text.push(']\n');

  text.push('        point3f[] points = [');
  for (let v = 0; v < vertexCount; v++) {
    text.push(
      `${v === 0 ? '' : ', '}(${num((mesh.positions[v * 3] ?? 0) * MM_TO_M)}, ${num((mesh.positions[v * 3 + 1] ?? 0) * MM_TO_M)}, ${num((mesh.positions[v * 3 + 2] ?? 0) * MM_TO_M)})`,
    );
  }
  text.push(']\n');

  text.push('        normal3f[] normals = [');
  for (let v = 0; v < vertexCount; v++) {
    text.push(
      `${v === 0 ? '' : ', '}(${num(mesh.normals[v * 3] ?? 0)}, ${num(mesh.normals[v * 3 + 1] ?? 1)}, ${num(mesh.normals[v * 3 + 2] ?? 0)})`,
    );
  }
  text.push('] (\n            interpolation = "vertex"\n        )\n');

  text.push('        color3f[] primvars:displayColor = [');
  for (let v = 0; v < vertexCount; v++) {
    text.push(
      `${v === 0 ? '' : ', '}(${num(srgbToLinear(mesh.colors[v * 3] ?? 0))}, ${num(srgbToLinear(mesh.colors[v * 3 + 1] ?? 0))}, ${num(srgbToLinear(mesh.colors[v * 3 + 2] ?? 0))})`,
    );
  }
  text.push('] (\n            interpolation = "vertex"\n        )\n');
  text.push(`        rel material:binding = <${root}/Looks/ClayMaterial>\n`);
  text.push('    }\n\n');

  text.push('    def Scope "Looks"\n    {\n');
  text.push('        def Material "ClayMaterial"\n        {\n');
  text.push(
    `            token outputs:surface.connect = <${root}/Looks/ClayMaterial/PreviewSurface.outputs:surface>\n\n`,
  );
  text.push('            def Shader "PreviewSurface"\n            {\n');
  text.push('                uniform token info:id = "UsdPreviewSurface"\n');
  text.push(
    `                color3f inputs:diffuseColor.connect = <${root}/Looks/ClayMaterial/VertexColour.outputs:result>\n`,
  );
  text.push(`                float inputs:roughness = ${num(material.roughness)}\n`);
  text.push(`                float inputs:metallic = ${num(material.metalness)}\n`);
  text.push(`                float inputs:clearcoat = ${num(material.clearcoat)}\n`);
  text.push(`                float inputs:clearcoatRoughness = ${num(material.clearcoatRoughness)}\n`);
  text.push('                int inputs:useSpecularWorkflow = 0\n');
  text.push('                token outputs:surface\n            }\n\n');
  text.push('            def Shader "VertexColour"\n            {\n');
  text.push('                uniform token info:id = "UsdPrimvarReader_float3"\n');
  text.push('                string inputs:varname = "displayColor"\n');
  text.push('                float3 inputs:fallback = (0.78, 0.4, 0.22)\n');
  text.push('                float3 outputs:result\n            }\n');
  text.push('        }\n    }\n}\n');
  return text.toBytes();
}

/** Valid `.usdz`: stored ZIP, every member's data 64-byte aligned, `model.usda` first. */
export function exportUsdz(mesh: ExportMesh, options: UsdzExportOptions = {}): Uint8Array {
  const entries: ZipEntry[] = [
    { name: 'model.usda', data: buildUsda(mesh, options) },
    ...(options.extraFiles ?? []),
  ];
  return createZip(entries, { alignment: USDZ_ALIGNMENT });
}
