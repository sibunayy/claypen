// Seam welding for chunked Surface Nets meshes.
// Zero imports from three, react, or DOM APIs.
//
// Every chunk computes the vertices of its halo cells from the SAME global integer lattice, so a
// seam vertex has a bit-identical position in both neighbouring chunks. Welding them through an
// open-addressing hash on the quantised position (0.1 µm grid) therefore stitches the whole
// scene into one indexed mesh with every interior edge shared by exactly two triangles.

import type { MeshedChunk } from '../mesher/surfaceNets';

export interface WeldedMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly partIds: Uint32Array;
  readonly indices: Uint32Array;
}

/** Quantisation step: positions closer than 0.1 µm are the same vertex. */
const QUANT = 10_000;

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/** Welds every chunk into a single indexed mesh, dropping triangles that collapse. */
export function weldChunks(chunks: readonly MeshedChunk[]): WeldedMesh {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const c of chunks) {
    totalVerts += c.positions.length / 3;
    totalIdx += c.indices.length;
  }
  if (totalVerts === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      partIds: new Uint32Array(0),
      indices: new Uint32Array(0),
    };
  }

  const tableSize = nextPow2(Math.max(16, totalVerts * 2));
  const mask = tableSize - 1;
  const table = new Int32Array(tableSize).fill(-1);
  const quant = new Int32Array(totalVerts * 3);
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const partIds = new Uint32Array(totalVerts);
  const indices = new Uint32Array(totalIdx);
  let vertCount = 0;
  let idxCount = 0;

  for (const chunk of chunks) {
    const local = chunk.positions.length / 3;
    const remap = new Uint32Array(local);
    for (let i = 0; i < local; i++) {
      const x = chunk.positions[i * 3] ?? 0;
      const y = chunk.positions[i * 3 + 1] ?? 0;
      const z = chunk.positions[i * 3 + 2] ?? 0;
      const qx = Math.round(x * QUANT);
      const qy = Math.round(y * QUANT);
      const qz = Math.round(z * QUANT);
      let slot = hash3(qx, qy, qz) & mask;
      let found = -1;
      for (;;) {
        const occupant = table[slot] ?? -1;
        if (occupant < 0) break;
        if (
          quant[occupant * 3] === qx &&
          quant[occupant * 3 + 1] === qy &&
          quant[occupant * 3 + 2] === qz
        ) {
          found = occupant;
          break;
        }
        slot = (slot + 1) & mask;
      }
      if (found < 0) {
        found = vertCount++;
        table[slot] = found;
        quant[found * 3] = qx;
        quant[found * 3 + 1] = qy;
        quant[found * 3 + 2] = qz;
        positions[found * 3] = x;
        positions[found * 3 + 1] = y;
        positions[found * 3 + 2] = z;
        normals[found * 3] = chunk.normals[i * 3] ?? 0;
        normals[found * 3 + 1] = chunk.normals[i * 3 + 1] ?? 1;
        normals[found * 3 + 2] = chunk.normals[i * 3 + 2] ?? 0;
        colors[found * 3] = chunk.colours[i * 3] ?? 0;
        colors[found * 3 + 1] = chunk.colours[i * 3 + 1] ?? 0;
        colors[found * 3 + 2] = chunk.colours[i * 3 + 2] ?? 0;
        partIds[found] = chunk.partIds[i] ?? 0;
      }
      remap[i] = found;
    }
    for (let t = 0; t < chunk.indices.length; t += 3) {
      const a = remap[chunk.indices[t] ?? 0] ?? 0;
      const b = remap[chunk.indices[t + 1] ?? 0] ?? 0;
      const c = remap[chunk.indices[t + 2] ?? 0] ?? 0;
      if (a === b || b === c || a === c) continue;
      indices[idxCount++] = a;
      indices[idxCount++] = b;
      indices[idxCount++] = c;
    }
  }

  return {
    positions: positions.slice(0, vertCount * 3),
    normals: normals.slice(0, vertCount * 3),
    colors: colors.slice(0, vertCount * 3),
    partIds: partIds.slice(0, vertCount),
    indices: indices.slice(0, idxCount),
  };
}
