// Binary glTF 2.0 (.glb) exporter. Zero imports from three, react, or DOM APIs.

import { srgbToLinear } from './colourUtil';
import type { ExportMesh, ExportOptions } from './exportTypes';
import { finishMaterial } from './finishMaterials';

export const GLB_MAGIC = 0x46546c67; // "glTF"
export const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON"
export const GLB_CHUNK_BIN = 0x004e4942; // "BIN\0"
const MM_TO_M = 0.001;

const COMPONENT_FLOAT = 5126;
const COMPONENT_UINT = 5125;
const TARGET_ARRAY_BUFFER = 34962;
const TARGET_ELEMENT_ARRAY_BUFFER = 34963;

function pad4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * glTF 2.0 binary: positions in METRES (mm × 0.001, Y-up), normals, linear-RGB `COLOR_0`,
 * uint32 indices and a metallic-roughness material (+ KHR_materials_clearcoat) for the finish.
 */
export function exportGlb(mesh: ExportMesh, options: ExportOptions = {}): Uint8Array {
  const vertexCount = Math.floor(mesh.positions.length / 3);
  const indexCount = mesh.indices.length;
  const material = finishMaterial(options.finish);

  const posBytes = vertexCount * 12;
  const nrmBytes = vertexCount * 12;
  const colBytes = vertexCount * 12;
  const idxBytes = indexCount * 4;
  const binLength = posBytes + nrmBytes + colBytes + idxBytes; // every part is a multiple of 4
  const bin = new ArrayBuffer(pad4(binLength));
  const view = new DataView(bin);

  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i++) {
    for (let k = 0; k < 3; k++) {
      const f = Math.fround((mesh.positions[i * 3 + k] ?? 0) * MM_TO_M);
      view.setFloat32(i * 12 + k * 4, f, true);
      if (f < (lo[k] ?? Infinity)) lo[k] = f;
      if (f > (hi[k] ?? -Infinity)) hi[k] = f;
    }
  }
  // glTF requires exact min/max of the stored (float32) values.
  const min = vertexCount === 0 ? [0, 0, 0] : lo;
  const max = vertexCount === 0 ? [0, 0, 0] : hi;
  const nrmOffset = posBytes;
  const colOffset = posBytes + nrmBytes;
  const idxOffset = colOffset + colBytes;
  for (let i = 0; i < vertexCount; i++) {
    for (let k = 0; k < 3; k++) {
      view.setFloat32(nrmOffset + i * 12 + k * 4, mesh.normals[i * 3 + k] ?? 0, true);
      view.setFloat32(colOffset + i * 12 + k * 4, srgbToLinear(mesh.colors[i * 3 + k] ?? 0), true);
    }
  }
  for (let i = 0; i < indexCount; i++) view.setUint32(idxOffset + i * 4, mesh.indices[i] ?? 0, true);

  const name = options.name ?? 'ClayPen Toy';
  const useClearcoat = material.clearcoat > 0;
  const json = {
    asset: { version: '2.0', generator: 'ClayPen' },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    materials: [
      {
        name: material.label,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: material.metalness,
          roughnessFactor: material.roughness,
        },
        doubleSided: false,
        ...(useClearcoat
          ? {
              extensions: {
                KHR_materials_clearcoat: {
                  clearcoatFactor: material.clearcoat,
                  clearcoatRoughnessFactor: material.clearcoatRoughness,
                },
              },
            }
          : {}),
      },
    ],
    ...(useClearcoat ? { extensionsUsed: ['KHR_materials_clearcoat'] } : {}),
    accessors: [
      { bufferView: 0, componentType: COMPONENT_FLOAT, count: vertexCount, type: 'VEC3', min, max },
      { bufferView: 1, componentType: COMPONENT_FLOAT, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: COMPONENT_FLOAT, count: vertexCount, type: 'VEC3' },
      { bufferView: 3, componentType: COMPONENT_UINT, count: indexCount, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: TARGET_ARRAY_BUFFER },
      { buffer: 0, byteOffset: nrmOffset, byteLength: nrmBytes, target: TARGET_ARRAY_BUFFER },
      { buffer: 0, byteOffset: colOffset, byteLength: colBytes, target: TARGET_ARRAY_BUFFER },
      { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes, target: TARGET_ELEMENT_ARRAY_BUFFER },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = pad4(jsonBytes.length);
  const total = 12 + 8 + jsonPadded + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, GLB_MAGIC, true);
  ov.setUint32(4, 2, true);
  ov.setUint32(8, total, true);
  ov.setUint32(12, jsonPadded, true);
  ov.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded); // JSON padding = spaces
  const binHeader = 20 + jsonPadded;
  ov.setUint32(binHeader, bin.byteLength, true);
  ov.setUint32(binHeader + 4, GLB_CHUNK_BIN, true);
  out.set(new Uint8Array(bin), binHeader + 8);
  return out;
}
