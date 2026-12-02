import { describe, expect, it } from 'vitest';
import { FINISH_PRESETS } from '../../store/finishes';
import type { FinishId } from '../document/types';
import { buildPrintMesh, type PrintMesh } from '../print/printMesh';
import { ball, slab } from '../print/printTestScenes';
import { srgbToLinear, quantizePalette } from './colourUtil';
import { exportMesh } from './exportModel';
import { FINISH_MATERIALS } from './finishMaterials';
import { GLB_CHUNK_BIN, GLB_CHUNK_JSON, GLB_MAGIC, exportGlb } from './glbExport';
import { STL_HEADER_TEXT, binaryStlByteLength, exportBinaryStl } from './stlExport';
import { exportColour3mf } from './threemfExport';
import { USDZ_ALIGNMENT, buildUsda, exportUsdz } from './usdzExport';
import { crc32, createZip, readZip } from './zip';

/** A small two-colour toy: a clay-orange body with a blue bump, off-centre in world space. */
function toyMesh(): PrintMesh {
  return buildPrintMesh({
    parts: [
      ball('body', 30, 40, -10, 8),
      ball('bump', 30, 52, -10, 4, [0.1, 0.3, 0.9]),
      slab('foot', 30, 33, -10, 6, 1, 6, 0.3),
    ],
    voxelSizeMm: 0.8,
  });
}

const mesh = toyMesh();
const decoder = new TextDecoder();

/** Minimal well-formedness check: balanced, properly nested tags with quoted attributes. */
function assertWellFormedXml(xml: string): void {
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  const stack: string[] = [];
  const stripped = xml.replace(/<\?[\s\S]*?\?>/g, '');
  let consumed = 0;
  let m: RegExpExecArray | null = tag.exec(stripped);
  while (m !== null) {
    const between = stripped.slice(consumed, m.index);
    expect(between.includes('<')).toBe(false);
    consumed = m.index + m[0].length;
    const closing = m[1] === '/';
    const selfClose = m[4] === '/';
    const name = m[2] ?? '';
    if (closing) {
      expect(stack.pop()).toBe(name);
    } else if (!selfClose) {
      stack.push(name);
    }
    m = tag.exec(stripped);
  }
  expect(stripped.slice(consumed).trim()).toBe('');
  expect(stack).toEqual([]);
}

describe('zip', () => {
  it('computes the standard CRC-32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('round-trips entries with valid CRCs and a store method', () => {
    const files = [
      { name: 'a.txt', data: new TextEncoder().encode('hello') },
      { name: 'dir/b.bin', data: Uint8Array.from([0, 1, 2, 253, 254, 255]) },
      { name: 'empty', data: new Uint8Array(0) },
    ];
    const zip = createZip(files);
    expect([...zip.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const read = readZip(zip);
    expect(read.map((e) => e.name)).toEqual(['a.txt', 'dir/b.bin', 'empty']);
    for (const [i, e] of read.entries()) {
      expect(e.method).toBe(0);
      expect([...e.data]).toEqual([...(files[i]?.data ?? [])]);
      expect(crc32(e.data)).toBe(e.crc32);
    }
  });

  it('aligns every entry data offset to 64 bytes for any name length', () => {
    const files = Array.from({ length: 24 }, (_, i) => ({
      name: `f${'x'.repeat(i)}.dat`,
      data: new Uint8Array(i * 7 + 1).fill(i),
    }));
    const read = readZip(createZip(files, { alignment: 64 }));
    expect(read).toHaveLength(24);
    for (const e of read) {
      expect(e.dataOffset % 64).toBe(0);
      expect(crc32(e.data)).toBe(e.crc32);
    }
  });
});

describe('colour helpers', () => {
  it('converts sRGB to linear', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 6);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });

  it('quantises to a bounded palette', () => {
    const colors = new Float32Array(3 * 5000);
    for (let i = 0; i < 5000; i++) {
      colors[i * 3] = (i % 100) / 100;
      colors[i * 3 + 1] = (i % 37) / 37;
      colors[i * 3 + 2] = (i % 11) / 11;
    }
    const q = quantizePalette(colors, 256);
    expect(q.palette.length).toBeLessThanOrEqual(256);
    expect(q.vertexColour).toHaveLength(5000);
    for (const idx of q.vertexColour) expect(idx).toBeLessThan(q.palette.length);
  });
});

describe('Binary STL', () => {
  const stl = exportBinaryStl(mesh);
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const tris = mesh.indices.length / 3;

  it('has the exact byte length 84 + 50 × triangles, the header and the triangle count', () => {
    expect(tris).toBeGreaterThan(200);
    expect(stl.byteLength).toBe(84 + 50 * tris);
    expect(stl.byteLength).toBe(binaryStlByteLength(tris));
    expect(decoder.decode(stl.subarray(0, STL_HEADER_TEXT.length))).toBe(STL_HEADER_TEXT);
    expect(stl[STL_HEADER_TEXT.length]).toBe(0);
    expect(view.getUint32(80, true)).toBe(tris);
  });

  it('is centred on X = Z = 0 and grounded at Y = 0 (mm) with unit normals and attribute 0', () => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let t = 0; t < tris; t++) {
      const o = 84 + t * 50;
      const nLen = Math.hypot(view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true));
      expect(nLen === 0 || Math.abs(nLen - 1) < 1e-4).toBe(true);
      for (let v = 0; v < 3; v++) {
        const x = view.getFloat32(o + 12 + v * 12, true);
        const y = view.getFloat32(o + 16 + v * 12, true);
        const z = view.getFloat32(o + 20 + v * 12, true);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      expect(view.getUint16(o + 48, true)).toBe(0);
    }
    expect(minY).toBeCloseTo(0, 4);
    expect((minX + maxX) / 2).toBeCloseTo(0, 3);
    expect((minZ + maxZ) / 2).toBeCloseTo(0, 3);
    expect(maxX - minX).toBeGreaterThan(10); // real mm, not metres
  });

  it('faces outward: facet normals agree with the vertex winding', () => {
    // The topmost vertex of a convex ball must belong to triangles whose normal points up.
    let topY = -Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) topY = Math.max(topY, mesh.positions[i] ?? 0);
    let upFacing = 0;
    for (let t = 0; t < tris; t++) {
      const o = 84 + t * 50;
      if (view.getFloat32(o + 16, true) > topY - 0.3 && view.getFloat32(o + 4, true) > 0.3) upFacing++;
    }
    expect(upFacing).toBeGreaterThan(0);
  });

  it("'z' up-axis lays the model out for slicers: grounded on Z = 0, height along Z", () => {
    const z = exportBinaryStl(mesh, { upAxis: 'z' });
    const zv = new DataView(z.buffer, z.byteOffset, z.byteLength);
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let t = 0; t < tris; t++) {
      for (let v = 0; v < 3; v++) {
        const zz = zv.getFloat32(84 + t * 50 + 20 + v * 12, true);
        minZ = Math.min(minZ, zz);
        maxZ = Math.max(maxZ, zz);
      }
    }
    expect(minZ).toBeCloseTo(0, 4);
    expect(maxZ).toBeCloseTo(mesh.bounds.max[1], 3);
  });
});

describe('Colour 3MF', () => {
  const file = exportColour3mf(mesh, { name: 'Bear & <Friend>' });
  const entries = readZip(file);
  const model = decoder.decode(entries.find((e) => e.name === '3D/3dmodel.model')?.data ?? new Uint8Array(0));

  it('is a ZIP with the three required parts and valid CRCs', () => {
    expect([...file.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(entries.map((e) => e.name)).toEqual(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
    for (const e of entries) expect(crc32(e.data)).toBe(e.crc32);
    const types = decoder.decode(entries[0]?.data ?? new Uint8Array(0));
    expect(types).toContain('application/vnd.ms-package.3dmanufacturing-3dmodel+xml');
    expect(decoder.decode(entries[1]?.data ?? new Uint8Array(0))).toContain('/3D/3dmodel.model');
  });

  it('has well-formed XML with the materials extension, a colour group and p1/p2/p3 per triangle', () => {
    for (const e of entries) assertWellFormedXml(decoder.decode(e.data));
    expect(model).toContain('xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"');
    expect(model).toContain('unit="millimeter"');
    expect(model).toContain('<m:colorgroup id="2">');
    expect(model).toContain('Bear &amp; &lt;Friend&gt;');
    const colours = model.match(/<m:color color="#[0-9A-F]{8}"\/>/g) ?? [];
    expect(colours.length).toBeGreaterThanOrEqual(2); // clay + blue
    const tri = model.match(/<triangle [^>]*\/>/g) ?? [];
    expect(tri).toHaveLength(mesh.indices.length / 3);
    for (const t of tri.slice(0, 200)) {
      expect(t).toMatch(/pid="2" p1="\d+" p2="\d+" p3="\d+"/);
    }
    for (const t of tri) {
      for (const p of t.matchAll(/p[123]="(\d+)"/g)) {
        expect(Number(p[1])).toBeLessThan(colours.length);
      }
    }
    expect((model.match(/<vertex /g) ?? []).length).toBe(mesh.positions.length / 3);
  });

  it('keeps part colours (the blue bump survives quantisation)', () => {
    expect(colours3mf(model).some(([r, , b]) => b > 150 && r < 90)).toBe(true);
    expect(colours3mf(model).some(([r, , b]) => r > 150 && b < 100)).toBe(true);
  });

  it("'z' orientation puts the model on the bed (min Z = 0)", () => {
    const z = decoder.decode(
      readZip(exportColour3mf(mesh, { upAxis: 'z' })).find((e) => e.name === '3D/3dmodel.model')?.data ??
        new Uint8Array(0),
    );
    const zs = [...z.matchAll(/<vertex x="[^"]*" y="[^"]*" z="([^"]*)"/g)].map((m) => Number(m[1]));
    expect(Math.min(...zs)).toBeCloseTo(0, 3);
  });
});

function colours3mf(model: string): Array<[number, number, number]> {
  return [...model.matchAll(/<m:color color="#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})FF"\/>/g)].map(
    (m) => [parseInt(m[1] ?? '0', 16), parseInt(m[2] ?? '0', 16), parseInt(m[3] ?? '0', 16)],
  );
}

describe('GLB', () => {
  function parseGlb(bytes: Uint8Array) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(decoder.decode(bytes.subarray(20, 20 + jsonLen))) as {
      asset: { version: string };
      accessors: Array<{ bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }>;
      bufferViews: Array<{ byteOffset: number; byteLength: number }>;
      meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number; material: number }> }>;
      materials: Array<{
        pbrMetallicRoughness: { roughnessFactor: number; metallicFactor: number; baseColorFactor: number[] };
        extensions?: { KHR_materials_clearcoat?: { clearcoatFactor: number; clearcoatRoughnessFactor: number } };
      }>;
      extensionsUsed?: string[];
      buffers: Array<{ byteLength: number }>;
    };
    return { dv, jsonLen, json };
  }

  it('has valid magic, version 2, total length and 4-byte aligned JSON + BIN chunks', () => {
    const glb = exportGlb(mesh, { finish: 'matte', name: 'Toy' });
    const { dv, jsonLen } = parseGlb(glb);
    expect(dv.getUint32(0, true)).toBe(GLB_MAGIC);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    expect(dv.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
    expect(jsonLen % 4).toBe(0);
    const binHeader = 20 + jsonLen;
    expect(dv.getUint32(binHeader + 4, true)).toBe(GLB_CHUNK_BIN);
    const binLen = dv.getUint32(binHeader, true);
    expect(binLen % 4).toBe(0);
    expect(binHeader + 8 + binLen).toBe(glb.byteLength);
  });

  it('describes POSITION (metres, exact min/max), NORMAL, COLOR_0 (linear VEC3) and uint32 indices', () => {
    const glb = exportGlb(mesh, { finish: 'matte' });
    const { dv, jsonLen, json } = parseGlb(glb);
    expect(json.asset.version).toBe('2.0');
    const prim = json.meshes[0]?.primitives[0];
    expect(prim?.attributes).toEqual({ POSITION: 0, NORMAL: 1, COLOR_0: 2 });
    const [pos, nrm, col, idx] = json.accessors;
    const vCount = mesh.positions.length / 3;
    expect(pos).toMatchObject({ componentType: 5126, type: 'VEC3', count: vCount });
    expect(nrm).toMatchObject({ componentType: 5126, type: 'VEC3', count: vCount });
    expect(col).toMatchObject({ componentType: 5126, type: 'VEC3', count: vCount });
    expect(idx).toMatchObject({ componentType: 5125, type: 'SCALAR', count: mesh.indices.length });

    // min/max are the true extents of the stored values, in metres.
    const binStart = 20 + jsonLen + 8;
    const posView = json.bufferViews[pos?.bufferView ?? 0];
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const y = dv.getFloat32(binStart + (posView?.byteOffset ?? 0) + i * 12 + 4, true);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    expect(pos?.min?.[1]).toBeCloseTo(minY, 9);
    expect(pos?.max?.[1]).toBeCloseTo(maxY, 9);
    expect(pos?.min?.[1] ?? 1).toBeCloseTo(0, 6);
    expect(pos?.max?.[1]).toBeCloseTo(mesh.bounds.max[1] * 0.001, 5);
    expect(maxY).toBeLessThan(0.2); // < 200 mm: metres, not mm

    // First vertex colour is the sRGB→linear of the mesh colour.
    const colView = json.bufferViews[col?.bufferView ?? 0];
    expect(dv.getFloat32(binStart + (colView?.byteOffset ?? 0), true)).toBeCloseTo(srgbToLinear(mesh.colors[0] ?? 0), 6);

    // Every bufferView is 4-byte aligned and inside the BIN chunk.
    for (const bv of json.bufferViews) {
      expect(bv.byteOffset % 4).toBe(0);
      expect(bv.byteOffset + bv.byteLength).toBeLessThanOrEqual(json.buffers[0]?.byteLength ?? 0);
    }
    // Indices round-trip.
    const idxView = json.bufferViews[idx?.bufferView ?? 0];
    expect(dv.getUint32(binStart + (idxView?.byteOffset ?? 0) + 4, true)).toBe(mesh.indices[1]);
  });

  it.each(['matte', 'glossy', 'pastel', 'ceramic'] as FinishId[])('uses the %s finish PBR material', (finish) => {
    const { json } = parseGlb(exportGlb(mesh, { finish }));
    const m = json.materials[0];
    const spec = FINISH_MATERIALS[finish];
    expect(m?.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(spec.roughness, 6);
    expect(m?.pbrMetallicRoughness.metallicFactor).toBe(0);
    if (spec.clearcoat > 0) {
      expect(json.extensionsUsed).toContain('KHR_materials_clearcoat');
      expect(m?.extensions?.KHR_materials_clearcoat?.clearcoatFactor).toBeCloseTo(spec.clearcoat, 6);
    } else {
      expect(json.extensionsUsed).toBeUndefined();
    }
  });
});

describe('USDZ', () => {
  const preview = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]); // odd length on purpose
  const usdz = exportUsdz(mesh, { finish: 'glossy', name: 'Cute "Bear"', extraFiles: [{ name: 'preview.png', data: preview }] });
  const entries = readZip(usdz);
  const usda = decoder.decode(entries.find((e) => e.name === 'model.usda')?.data ?? new Uint8Array(0));

  it('is an uncompressed ZIP whose every file data offset is 64-byte aligned', () => {
    expect([...usdz.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(USDZ_ALIGNMENT).toBe(64);
    expect(entries.map((e) => e.name)).toEqual(['model.usda', 'preview.png']);
    for (const e of entries) {
      expect(e.method).toBe(0);
      expect(e.dataOffset % 64).toBe(0);
      expect(crc32(e.data)).toBe(e.crc32);
    }
    // The very first local header must already satisfy it (data starts at the first 64-byte mark).
    expect(entries[0]?.dataOffset).toBe(64);
    expect([...(entries[1]?.data ?? [])]).toEqual([...preview]);
  });

  it('contains valid ASCII USD with real-world metre scale, Y-up and a preview surface', () => {
    expect(usda.startsWith('#usda 1.0')).toBe(true);
    expect(usda).toContain('metersPerUnit = 1');
    expect(usda).toContain('upAxis = "Y"');
    expect(usda).toContain('defaultPrim = "ClayPenModel"');
    expect(usda).toContain('def Xform "ClayPenModel"');
    expect(usda).toContain('def Mesh "Model"');
    for (const key of ['point3f[] points', 'int[] faceVertexCounts', 'int[] faceVertexIndices', 'normal3f[] normals', 'primvars:displayColor', 'UsdPreviewSurface']) {
      expect(usda).toContain(key);
    }
    expect(usda).toContain('"ClayPen - Cute \\"Bear\\""'); // escaped
    // Balanced braces / parentheses.
    expect((usda.match(/\{/g) ?? []).length).toBe((usda.match(/\}/g) ?? []).length);
    expect((usda.match(/\(/g) ?? []).length).toBe((usda.match(/\)/g) ?? []).length);
  });

  it('scales mm → metres and carries the glossy finish roughness / clearcoat', () => {
    const first = /point3f\[\] points = \[\(([-\d.e]+), ([-\d.e]+), ([-\d.e]+)\)/.exec(usda);
    expect(Number(first?.[1])).toBeCloseTo((mesh.positions[0] ?? 0) * 0.001, 5);
    expect(Number(first?.[2])).toBeCloseTo((mesh.positions[1] ?? 0) * 0.001, 5);
    const spec = FINISH_MATERIALS.glossy;
    expect(usda).toContain(`float inputs:roughness = ${spec.roughness}`);
    expect(usda).toContain(`float inputs:clearcoat = ${spec.clearcoat}`);
    const counts = /int\[\] faceVertexCounts = \[([^\]]*)\]/.exec(usda)?.[1] ?? '';
    expect(counts.split(',').length).toBe(mesh.indices.length / 3);
    const idx = /int\[\] faceVertexIndices = \[([^\]]*)\]/.exec(usda)?.[1] ?? '';
    expect(idx.split(',').length).toBe(mesh.indices.length);
    expect(buildUsda(mesh, { finish: 'matte' }).byteLength).toBeGreaterThan(1000);
  });
});

describe('exportMesh dispatcher + finish table', () => {
  it('returns the right mime / extension for each format', () => {
    expect(exportMesh('stl', mesh)).toMatchObject({ mime: 'model/stl', extension: 'stl' });
    expect(exportMesh('3mf', mesh)).toMatchObject({ mime: 'model/3mf', extension: '3mf' });
    expect(exportMesh('glb', mesh, { finish: 'pastel' })).toMatchObject({ mime: 'model/gltf-binary', extension: 'glb' });
    expect(exportMesh('usdz', mesh)).toMatchObject({ mime: 'model/vnd.usdz+zip', extension: 'usdz' });
  });

  it('keeps the export material table in lock-step with the viewport finish presets', () => {
    for (const id of ['matte', 'glossy', 'pastel', 'ceramic'] as FinishId[]) {
      const viewport = FINISH_PRESETS[id];
      const exported = FINISH_MATERIALS[id];
      expect(exported.label).toBe(viewport.label);
      expect(exported.roughness).toBe(viewport.roughness);
      expect(exported.metalness).toBe(viewport.metalness);
      expect(exported.clearcoat).toBe(viewport.clearcoat);
      expect(exported.clearcoatRoughness).toBe(viewport.clearcoatRoughness);
    }
  });
});
