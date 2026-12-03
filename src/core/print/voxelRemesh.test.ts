import { describe, expect, it } from 'vitest';
import { exportMesh } from '../export/exportModel';
import { readZip } from '../export/zip';
import { computeMeshBounds, recomputeAllNormals } from '../mesh/editableMesh';
import { unitIcosphere } from '../mesh/icosphere';
import { buildMeshBvh } from '../sdf/bvh';
import type { ScenePart } from '../sdf/types';
import { buildPrintMesh } from './printMesh';
import { ball, slab } from './printTestScenes';
import {
  REMESH_MAX_VOXELS,
  buildVoxelRemesh,
  prepareRemeshParts,
  resolveRemeshVoxelSize,
} from './voxelRemesh';

const decoder = new TextDecoder();

/** Index-based edge audit (Surface Nets output is welded, so this is the true topology). */
function edgeAudit(indices: Uint32Array): { open: number; nonManifold: number } {
  const uses = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k]!;
      const b = indices[t + ((k + 1) % 3)]!;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  let nonManifold = 0;
  for (const n of uses.values()) {
    if (n === 1) open++;
    else if (n > 2) nonManifold++;
  }
  return { open, nonManifold };
}

/** Counts connected components via union-find over triangle vertices. */
function components(indices: Uint32Array, vertexCount: number): number {
  const parent = Array.from({ length: vertexCount }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r]!;
    let c = x;
    while (parent[c] !== r) {
      const next = parent[c]!;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t]!);
    for (const k of [1, 2]) parent[find(indices[t + k]!)] = a;
  }
  const roots = new Set<number>();
  const used = new Set<number>(indices);
  for (const v of used) roots.add(find(v));
  return roots.size;
}

function box(id: string, x: number, y: number, z: number, hx: number, hy: number, hz: number, op: 'add' | 'subtract'): ScenePart {
  return { ...slab(id, x, y, z, hx, hy, hz, 0.3), operation: op };
}

describe('Voxel Remesh', () => {
  const parts: ScenePart[] = [
    ball('a', -5, 12, 0, 10),
    ball('b', 6, 12, 0, 10),
    box('cut', 0, 12, 14, 4, 4, 8, 'subtract'),
  ];

  it('fuses two overlapping spheres plus a Cut Out box into ONE watertight mesh', () => {
    const result = buildVoxelRemesh({ parts, voxelSizeMm: 1.0, blendRadiusMm: 2.5 });
    const { mesh } = result;
    expect(result.triangleCount).toBeGreaterThan(500);
    expect(edgeAudit(mesh.indices)).toEqual({ open: 0, nonManifold: 0 });
    expect(components(mesh.indices, mesh.positions.length / 3)).toBe(1);
    expect(result.voxelSizeMm).toBe(1.0);
    // Wider than a single sphere (fused), and the Cut Out carved a notch into the front (+Z) face.
    expect(mesh.bounds.max[0] - mesh.bounds.min[0]).toBeGreaterThan(30);
    expect(mesh.bounds.min[0]).toBeLessThan(-14);
    expect(mesh.bounds.max[0]).toBeGreaterThan(15);

    const uncut = buildVoxelRemesh({ parts: parts.slice(0, 2), voxelSizeMm: 1.0, blendRadiusMm: 2.5 });
    let frontCut = -Infinity;
    let frontUncut = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (Math.abs(mesh.positions[i]! - 0.5) < 2 && Math.abs(mesh.positions[i + 1]! - 12) < 2) {
        frontCut = Math.max(frontCut, mesh.positions[i + 2]!);
      }
    }
    for (let i = 0; i < uncut.mesh.positions.length; i += 3) {
      if (Math.abs(uncut.mesh.positions[i]! - 0.5) < 2 && Math.abs(uncut.mesh.positions[i + 1]! - 12) < 2) {
        frontUncut = Math.max(frontUncut, uncut.mesh.positions[i + 2]!);
      }
    }
    expect(frontUncut - frontCut).toBeGreaterThan(3);
  });

  it('Smooth Join melts a touching seam; Crisp keeps a sharper crease', () => {
    const near: ScenePart[] = [ball('a', -9, 12, 0, 8), ball('b', 9, 12, 0, 8)]; // kissing spheres
    const crisp = buildVoxelRemesh({ parts: near, voxelSizeMm: 0.8, blendRadiusMm: 0 });
    const soft = buildVoxelRemesh({ parts: near, voxelSizeMm: 0.8, blendRadiusMm: 6 });
    const waist = (m: { positions: Float32Array }): number => {
      let r = 0;
      for (let i = 0; i < m.positions.length; i += 3) {
        if (Math.abs(m.positions[i]!) < 0.6) r = Math.max(r, Math.hypot(m.positions[i + 1]! - 12, m.positions[i + 2]!));
      }
      return r;
    };
    expect(waist(soft.mesh)).toBeGreaterThan(waist(crisp.mesh) + 1);
    expect(components(soft.mesh.indices, soft.mesh.positions.length / 3)).toBe(1);
  });

  it('prepareRemeshParts blends additive parts only and never mutates the input', () => {
    const out = prepareRemeshParts(parts, 4);
    expect(out[0]!.meltRadius).toBe(4);
    expect(out[1]!.meltRadius).toBe(4);
    expect(out[2]!.meltRadius).toBe(parts[2]!.meltRadius);
    expect(parts[0]!.meltRadius).toBe(2);
  });

  it('clamps fine detail on a huge scene to the memory budget and reports the real size', () => {
    const huge: ScenePart[] = [ball('big', 0, 100, 0, 120)];
    const used = resolveRemeshVoxelSize(huge, 0.6);
    expect(used).toBeGreaterThan(0.6);
    const edge = 240 + 2 * used * 2;
    expect((edge / used) ** 3).toBeLessThanOrEqual(REMESH_MAX_VOXELS * 1.7);
    // Small scenes keep the requested detail.
    expect(resolveRemeshVoxelSize(parts, 0.6)).toBe(0.6);
  });

  it('an empty selection or only Cut Outs yields an empty mesh without throwing', () => {
    expect(buildVoxelRemesh({ parts: [], voxelSizeMm: 1, blendRadiusMm: 2 }).triangleCount).toBe(0);
    expect(buildVoxelRemesh({ parts: [parts[2]!], voxelSizeMm: 1, blendRadiusMm: 2 }).triangleCount).toBe(0);
  });
});

describe('painted vertex colours survive remesh and exports', () => {
  /** A sculpted-mesh part: radius-9 icosphere, left half red, right half blue, with its BVH attached. */
  function paintedSphere(): ScenePart {
    const unit = unitIcosphere(4);
    const positions = new Float32Array(unit.positions.length);
    const colors = new Float32Array(unit.positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const x = unit.positions[i]! * 9;
      positions[i] = x;
      positions[i + 1] = unit.positions[i + 1]! * 9;
      positions[i + 2] = unit.positions[i + 2]! * 9;
      const t = Math.max(0, Math.min(1, (x + 2) / 4)); // red for x < -2, blue for x > 2, blend between
      colors[i] = 0.9 * (1 - t) + 0.1 * t;
      colors[i + 1] = 0.1;
      colors[i + 2] = 0.1 * (1 - t) + 0.9 * t;
    }
    const indices = unit.indices.slice();
    const bvh = buildMeshBvh('painted-sphere', positions, indices, colors);
    expect(bvh.hasColours).toBe(true);
    const bounds = computeMeshBounds(positions);
    return {
      id: 'painted',
      shape: 'sculptedMesh',
      params: {
        radius: 9,
        roundness: 0,
        halfThickness: 9,
        assetId: 'painted-sphere',
        meshMin: bounds.min,
        meshMax: bounds.max,
      },
      transform: { position: [0, 12, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      meltRadius: 0,
      colour: [0.784, 0.404, 0.22], // the flat clay colour must NOT win over the paint
      operation: 'add',
      bvh,
    };
  }

  it('BVH returns barycentric-interpolated colour at the closest surface point', () => {
    const part = paintedSphere();
    const out: [number, number, number] = [0, 0, 0];
    expect(part.bvh!.queryColour(-9.5, 0, 0, out)).toBe(true);
    expect(out[0]).toBeGreaterThan(0.85);
    expect(out[2]).toBeLessThan(0.15);
    part.bvh!.queryColour(9.5, 0, 0, out);
    expect(out[2]).toBeGreaterThan(0.85);
    expect(out[0]).toBeLessThan(0.15);
    // Halfway (x = 0): a genuine blend of the two paints.
    part.bvh!.queryColour(0, 9.2, 0, out);
    expect(out[0]).toBeGreaterThan(0.3);
    expect(out[0]).toBeLessThan(0.7);
    // No colours supplied → false and `out` untouched.
    const plain = buildMeshBvh('plain', part.bvh ? new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) : new Float32Array(0), new Uint32Array([0, 1, 2]));
    const keep: [number, number, number] = [7, 7, 7];
    expect(plain.queryColour(0.2, 0.2, 0, keep)).toBe(false);
    expect(keep).toEqual([7, 7, 7]);
  });

  it('Voxel Remesh keeps the paint (red on one side, blue on the other)', () => {
    const { mesh } = buildVoxelRemesh({ parts: [paintedSphere()], voxelSizeMm: 0.8, blendRadiusMm: 2.5 });
    let reds = 0;
    let blues = 0;
    let wrong = 0;
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      const x = mesh.positions[v * 3]!;
      const r = mesh.colors[v * 3]!;
      const b = mesh.colors[v * 3 + 2]!;
      if (x < -4) {
        if (r > 0.75 && b < 0.25) reds++;
        else wrong++;
      } else if (x > 4) {
        if (b > 0.75 && r < 0.25) blues++;
        else wrong++;
      }
    }
    expect(reds).toBeGreaterThan(100);
    expect(blues).toBeGreaterThan(100);
    expect(wrong).toBe(0);
    // The flat part colour (clay orange) never shows through.
    expect(Array.from(mesh.colors).some((_, i) => i % 3 === 1 && mesh.colors[i]! > 0.3)).toBe(false);
  });

  it('Print mesh + 3MF / GLB / USDZ exports carry the painted colours', () => {
    const printMesh = buildPrintMesh({ parts: [paintedSphere()], voxelSizeMm: 0.9 });
    expect(printMesh.triangleCount).toBeGreaterThan(300);

    const threeMf = exportMesh('3mf', printMesh);
    const model = decoder.decode(readZip(threeMf.bytes).find((e) => e.name === '3D/3dmodel.model')?.data ?? new Uint8Array(0));
    const palette = [...model.matchAll(/<m:color color="#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})FF"\/>/g)].map(
      (m) => [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] as const,
    );
    expect(palette.some(([r, , b]) => r > 190 && b < 60)).toBe(true);
    expect(palette.some(([r, , b]) => b > 190 && r < 60)).toBe(true);
    // No flat clay orange (R≈200,G≈103,B≈56) leaked in: green stays low everywhere.
    expect(palette.every(([, g]) => g < 90)).toBe(true);

    const glb = exportMesh('glb', printMesh, { finish: 'matte' }).bytes;
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(decoder.decode(glb.subarray(20, 20 + jsonLen))) as {
      accessors: Array<{ bufferView: number; count: number }>;
      bufferViews: Array<{ byteOffset: number }>;
    };
    const col = json.accessors[2]!;
    const bin = 20 + jsonLen + 8 + json.bufferViews[col.bufferView]!.byteOffset;
    let red = 0;
    let blue = 0;
    for (let i = 0; i < col.count; i++) {
      const r = dv.getFloat32(bin + i * 12, true);
      const b = dv.getFloat32(bin + i * 12 + 8, true);
      if (r > 0.6 && b < 0.1) red++;
      if (b > 0.6 && r < 0.1) blue++;
    }
    expect(red).toBeGreaterThan(50);
    expect(blue).toBeGreaterThan(50);

    const usdz = exportMesh('usdz', printMesh, { finish: 'matte' });
    expect(usdz.bytes.byteLength).toBeGreaterThan(1000);
  });

  it('normals stay unit length and indexable after remesh', () => {
    const { mesh } = buildVoxelRemesh({ parts: [paintedSphere()], voxelSizeMm: 1.2, blendRadiusMm: 0 });
    const recomputed = recomputeAllNormals(mesh.positions, mesh.indices);
    for (let v = 0; v < mesh.positions.length / 3; v += 17) {
      const nl = Math.hypot(mesh.normals[v * 3]!, mesh.normals[v * 3 + 1]!, mesh.normals[v * 3 + 2]!);
      expect(nl).toBeGreaterThan(0.9);
      expect(nl).toBeLessThan(1.1);
      expect(recomputed[v * 3]! * mesh.normals[v * 3]! + recomputed[v * 3 + 1]! * mesh.normals[v * 3 + 1]! + recomputed[v * 3 + 2]! * mesh.normals[v * 3 + 2]!).toBeGreaterThan(0.5);
    }
  });
});
