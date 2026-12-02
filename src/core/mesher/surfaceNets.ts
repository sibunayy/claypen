import { computeGradient, evaluateDistance, evaluateScene } from '../sdf/evaluate';
import type { PaintFieldData } from '../sdf/paintField';
import { computeSculptBounds } from '../sdf/sculptField';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { ScenePart } from '../sdf/types';
import { writeNormalAt } from './normals';

/**
 * 16³ cells per chunk. Small enough for fast dirty-chunk remeshing in M4,
 * large enough to keep draw call counts low on iPad WebGL2.
 */
export const CHUNK_SIZE = 16;

/**
 * 2.5 mm coarse first-pass voxel size so the first live 3D clay lands in minimal ms.
 */
export const COARSE_VOXEL_SIZE = 2.5;

/**
 * 1.5 mm draft voxel size for interactive drags (~40–60 voxels across a 65 mm toy).
 */
export const DRAFT_VOXEL_SIZE = 1.5;

/**
 * 0.7 mm final voxel size for crisp studio preview when interaction settles.
 */
export const FINAL_VOXEL_SIZE = 0.7;

const GRID_CORNERS = CHUNK_SIZE + 2; // 18 corners per axis (16 cells + 1 halo cell)
const CELLS_PER_AXIS = CHUNK_SIZE + 1; // 17 cells per axis [0..16]
const TOTAL_CORNERS = GRID_CORNERS * GRID_CORNERS * GRID_CORNERS; // 5832
const TOTAL_CELLS = CELLS_PER_AXIS * CELLS_PER_AXIS * CELLS_PER_AXIS; // 4913

// Preallocated scratch buffers (safe inside single-threaded worker / vitest)
const _scalars = new Float32Array(TOTAL_CORNERS);
const _cellVertexIndex = new Int32Array(TOTAL_CELLS);
const _grad: [number, number, number] = [0, 0, 0];

// Cube corner offsets in bit order 0..7
const CUBE_DX = [0, 1, 0, 1, 0, 1, 0, 1] as const;
const CUBE_DY = [0, 0, 1, 1, 0, 0, 1, 1] as const;
const CUBE_DZ = [0, 0, 0, 0, 1, 1, 1, 1] as const;

// 12 edges of a unit cube as corner index pairs
const CUBE_EDGES: readonly [number, number][] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

export interface MeshedChunk {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colours: Float32Array;
  readonly cavity: Float32Array;
  readonly indices: Uint32Array;
  /** Per-vertex index into `partIdTable` (stable immutable ScenePart.id). */
  readonly partIds: Uint32Array;
}

/** True when the chunk's sampled region overlaps anything the sculpt field can displace. */
function chunkTouchesSculpt(
  sculptField: SculptFieldData | undefined,
  baseGx: number,
  baseGy: number,
  baseGz: number,
  voxelSize: number,
): boolean {
  if (!sculptField) return false;
  const box = computeSculptBounds(sculptField);
  if (!box) return false;
  const lo = -1 * voxelSize;
  const hi = (GRID_CORNERS + 1) * voxelSize;
  return (
    box.min[0] <= baseGx * voxelSize + hi && box.max[0] >= baseGx * voxelSize + lo &&
    box.min[1] <= baseGy * voxelSize + hi && box.max[1] >= baseGy * voxelSize + lo &&
    box.min[2] <= baseGz * voxelSize + hi && box.max[2] >= baseGz * voxelSize + lo
  );
}

function cornerIndex(sx: number, sy: number, sz: number): number {
  return sx + GRID_CORNERS * (sy + GRID_CORNERS * sz);
}

function cellIndex(lx: number, ly: number, lz: number): number {
  return lx + CELLS_PER_AXIS * (ly + CELLS_PER_AXIS * lz);
}

/**
 * Generates a seamless Surface Nets mesh for chunk `(cx, cy, cz)` in global integer cell coordinates.
 * Returns `null` if the chunk contains no surface crossings.
 */
export function meshSurfaceNetsChunk(
  parts: readonly ScenePart[],
  partIdToIndex: ReadonlyMap<string, number>,
  cx: number,
  cy: number,
  cz: number,
  voxelSize: number,
  sculptField?: SculptFieldData,
  paintField?: PaintFieldData,
): MeshedChunk | null {
  const baseGx = cx * CHUNK_SIZE;
  const baseGy = cy * CHUNK_SIZE;
  const baseGz = cz * CHUNK_SIZE;

  // 0. Fast 3×3×3 coarse empty-chunk skip (27 samples vs 5,832)
  // Sub-cube half-diagonal is 4 * sqrt(3) * voxelSize ≈ 6.93 * voxelSize; use 8.0 for safety.
  // The skip assumes a 1-Lipschitz field, which sculpt displacement is NOT, so chunks that touch
  // the sculpt field's bounds skip this shortcut and are always sampled in full.
  const sculpting = chunkTouchesSculpt(sculptField, baseGx, baseGy, baseGz, voxelSize);
  const skipThreshold = 8.0 * voxelSize;
  let coarseAllPos = !sculpting;
  let coarseAllNeg = !sculpting;
  for (let czIdx = 0; czIdx <= 16 && !sculpting; czIdx += 8) {
    const wz = (baseGz + czIdx) * voxelSize;
    for (let cyIdx = 0; cyIdx <= 16; cyIdx += 8) {
      const wy = (baseGy + cyIdx) * voxelSize;
      for (let cxIdx = 0; cxIdx <= 16; cxIdx += 8) {
        const wx = (baseGx + cxIdx) * voxelSize;
        const d = evaluateDistance(parts, wx, wy, wz, sculptField);
        if (d <= skipThreshold) coarseAllPos = false;
        if (d >= -skipThreshold) coarseAllNeg = false;
        if (!coarseAllPos && !coarseAllNeg) break;
      }
      if (!coarseAllPos && !coarseAllNeg) break;
    }
    if (!coarseAllPos && !coarseAllNeg) break;
  }
  if (coarseAllPos || coarseAllNeg) {
    return null;
  }

  // 1. Sample 18³ scalar field at global integer corner coordinates
  let hasNeg = false;
  let hasPos = false;
  for (let sz = 0; sz < GRID_CORNERS; sz++) {
    const wz = (baseGz + sz) * voxelSize;
    for (let sy = 0; sy < GRID_CORNERS; sy++) {
      const wy = (baseGy + sy) * voxelSize;
      const rowOffset = GRID_CORNERS * (sy + GRID_CORNERS * sz);
      for (let sx = 0; sx < GRID_CORNERS; sx++) {
        const wx = (baseGx + sx) * voxelSize;
        const d = evaluateDistance(parts, wx, wy, wz, sculptField);
        _scalars[rowOffset + sx] = d;
        if (d < 0) hasNeg = true;
        else hasPos = true;
      }
    }
  }

  if (!hasNeg || !hasPos) {
    return null;
  }

  _cellVertexIndex.fill(-1);

  // Growable typed arrays (sized generously for a single 16³ chunk, trimmed on output)
  let vertCap = 512;
  let posBuf = new Float32Array(vertCap * 3);
  let normBuf = new Float32Array(vertCap * 3);
  let colBuf = new Float32Array(vertCap * 3);
  let cavBuf = new Float32Array(vertCap);
  let partBuf = new Uint32Array(vertCap);
  let vertCount = 0;

  const ensureVertCap = () => {
    if (vertCount < vertCap) return;
    vertCap *= 2;
    const nextPos = new Float32Array(vertCap * 3);
    nextPos.set(posBuf);
    posBuf = nextPos;
    const nextNorm = new Float32Array(vertCap * 3);
    nextNorm.set(normBuf);
    normBuf = nextNorm;
    const nextCol = new Float32Array(vertCap * 3);
    nextCol.set(colBuf);
    colBuf = nextCol;
    const nextCav = new Float32Array(vertCap);
    nextCav.set(cavBuf);
    cavBuf = nextCav;
    const nextPart = new Uint32Array(vertCap);
    nextPart.set(partBuf);
    partBuf = nextPart;
  };

  const hasGroundedBase = parts.some((p) => p.flattenBaseY === 0);

  // 2. Compute 1 vertex per active cell in [0..16]³ using global coordinates
  const cornerD = new Float32Array(8);
  for (let lz = 0; lz < CELLS_PER_AXIS; lz++) {
    const gz = baseGz + lz;
    for (let ly = 0; ly < CELLS_PER_AXIS; ly++) {
      const gy = baseGy + ly;
      for (let lx = 0; lx < CELLS_PER_AXIS; lx++) {
        const gx = baseGx + lx;

        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const dx = CUBE_DX[c] ?? 0;
          const dy = CUBE_DY[c] ?? 0;
          const dz = CUBE_DZ[c] ?? 0;
          const val = _scalars[cornerIndex(lx + dx, ly + dy, lz + dz)] ?? 0;
          cornerD[c] = val;
          if (val < 0) mask |= 1 << c;
        }

        if (mask === 0 || mask === 255) continue;

        // Average edge crossings inside the cell
        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let crossCount = 0;

        for (let e = 0; e < 12; e++) {
          const edge = CUBE_EDGES[e];
          if (!edge) continue;
          const c0 = edge[0];
          const c1 = edge[1];
          const d0 = cornerD[c0] ?? 0;
          const d1 = cornerD[c1] ?? 0;
          if ((d0 < 0) === (d1 < 0)) continue;

          const denom = d0 - d1;
          const t = Math.abs(denom) > 1e-8 ? d0 / denom : 0.5;
          const x0 = CUBE_DX[c0] ?? 0;
          const y0 = CUBE_DY[c0] ?? 0;
          const z0 = CUBE_DZ[c0] ?? 0;
          const x1 = CUBE_DX[c1] ?? 0;
          const y1 = CUBE_DY[c1] ?? 0;
          const z1 = CUBE_DZ[c1] ?? 0;

          sumX += x0 + (x1 - x0) * t;
          sumY += y0 + (y1 - y0) * t;
          sumZ += z0 + (z1 - z0) * t;
          crossCount++;
        }

        if (crossCount === 0) continue;

        const invC = 1 / crossCount;
        let wx = (gx + sumX * invC) * voxelSize;
        let wy = (gy + sumY * invC) * voxelSize;
        let wz = (gz + sumZ * invC) * voxelSize;

        // Clamp bounds strictly inside this cell to prevent cross-cell inversion or sliver triangles
        const minWx = (gx + 0.02) * voxelSize;
        const maxWx = (gx + 0.98) * voxelSize;
        const minWy = (gy + 0.02) * voxelSize;
        const maxWy = (gy + 0.98) * voxelSize;
        const minWz = (gz + 0.02) * voxelSize;
        const maxWz = (gz + 0.98) * voxelSize;

        // 2 Newton projection steps onto the zero isosurface: p -= f(p) * normalize(∇f(p))
        for (let step = 0; step < 2; step++) {
          const f = evaluateDistance(parts, wx, wy, wz, sculptField);
          if (!Number.isFinite(f)) break;
          computeGradient(parts, wx, wy, wz, _grad, undefined, sculptField);
          const gLen = Math.hypot(_grad[0], _grad[1], _grad[2]);
          if (gLen > 1e-4 && Number.isFinite(gLen)) {
            const invG = 1 / gLen;
            wx = Math.max(minWx, Math.min(maxWx, wx - f * _grad[0] * invG));
            wy = Math.max(minWy, Math.min(maxWy, wy - f * _grad[1] * invG));
            wz = Math.max(minWz, Math.min(maxWz, wz - f * _grad[2] * invG));
          }
        }

        if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
          wx = (gx + 0.5) * voxelSize;
          wy = (gy + 0.5) * voxelSize;
          wz = (gz + 0.5) * voxelSize;
        }

        // Clamp any slightly-negative base projection cleanly to Y = 0
        if (hasGroundedBase && wy < 0) {
          wy = 0;
        }

        ensureVertCap();
        const vIdx = vertCount++;
        _cellVertexIndex[cellIndex(lx, ly, lz)] = vIdx;

        const v3 = vIdx * 3;
        posBuf[v3] = wx;
        posBuf[v3 + 1] = wy;
        posBuf[v3 + 2] = wz;

        writeNormalAt(parts, wx, wy, wz, normBuf, v3, sculptField);

        const evalRes = evaluateScene(parts, wx, wy, wz, sculptField, paintField);
        colBuf[v3] = Number.isFinite(evalRes.r) ? evalRes.r : 0.78;
        colBuf[v3 + 1] = Number.isFinite(evalRes.g) ? evalRes.g : 0.4;
        colBuf[v3 + 2] = Number.isFinite(evalRes.b) ? evalRes.b : 0.22;

        // Cavity is computed seamlessly across the built mesh in chunkManager
        cavBuf[vIdx] = 0;
        partBuf[vIdx] = partIdToIndex.get(evalRes.dominantPartId) ?? 0;
      }
    }
  }

  if (vertCount === 0) {
    return null;
  }

  // 3. Emit quads for every owned sign-changing grid edge
  let idxCap = vertCount * 6;
  let idxBuf = new Uint32Array(idxCap);
  let idxCount = 0;

  const minArea2 = 1e-6 * voxelSize * voxelSize;

  const emitTri = (a: number, b: number, c: number) => {
    const a3 = a * 3;
    const b3 = b * 3;
    const c3 = c * 3;
    const abx = (posBuf[b3] ?? 0) - (posBuf[a3] ?? 0);
    const aby = (posBuf[b3 + 1] ?? 0) - (posBuf[a3 + 1] ?? 0);
    const abz = (posBuf[b3 + 2] ?? 0) - (posBuf[a3 + 2] ?? 0);
    const acx = (posBuf[c3] ?? 0) - (posBuf[a3] ?? 0);
    const acy = (posBuf[c3 + 1] ?? 0) - (posBuf[a3 + 1] ?? 0);
    const acz = (posBuf[c3 + 2] ?? 0) - (posBuf[a3 + 2] ?? 0);
    const cxp = aby * acz - abz * acy;
    const cyp = abz * acx - abx * acz;
    const czp = abx * acy - aby * acx;
    if (cxp * cxp + cyp * cyp + czp * czp <= minArea2) return;
    idxBuf[idxCount++] = a;
    idxBuf[idxCount++] = b;
    idxBuf[idxCount++] = c;
  };

  const emitQuad = (v0: number, v1: number, v2: number, v3: number, flip: boolean) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (idxCount + 6 > idxCap) {
      idxCap *= 2;
      const next = new Uint32Array(idxCap);
      next.set(idxBuf);
      idxBuf = next;
    }
    if (!flip) {
      emitTri(v0, v1, v2);
      emitTri(v0, v2, v3);
    } else {
      emitTri(v0, v2, v1);
      emitTri(v0, v3, v2);
    }
  };

  // X-edges: lx in [0..15], ly in [1..16], lz in [1..16]
  for (let lz = 1; lz <= CHUNK_SIZE; lz++) {
    for (let ly = 1; ly <= CHUNK_SIZE; ly++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const d0 = _scalars[cornerIndex(lx, ly, lz)] ?? 0;
        const d1 = _scalars[cornerIndex(lx + 1, ly, lz)] ?? 0;
        if ((d0 < 0) === (d1 < 0)) continue;

        const v0 = _cellVertexIndex[cellIndex(lx, ly - 1, lz - 1)] ?? -1;
        const v1 = _cellVertexIndex[cellIndex(lx, ly, lz - 1)] ?? -1;
        const v2 = _cellVertexIndex[cellIndex(lx, ly, lz)] ?? -1;
        const v3 = _cellVertexIndex[cellIndex(lx, ly - 1, lz)] ?? -1;
        emitQuad(v0, v1, v2, v3, d0 >= 0);
      }
    }
  }

  // Y-edges: lx in [1..16], ly in [0..15], lz in [1..16]
  for (let lz = 1; lz <= CHUNK_SIZE; lz++) {
    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      for (let lx = 1; lx <= CHUNK_SIZE; lx++) {
        const d0 = _scalars[cornerIndex(lx, ly, lz)] ?? 0;
        const d1 = _scalars[cornerIndex(lx, ly + 1, lz)] ?? 0;
        if ((d0 < 0) === (d1 < 0)) continue;

        const v0 = _cellVertexIndex[cellIndex(lx - 1, ly, lz - 1)] ?? -1;
        const v1 = _cellVertexIndex[cellIndex(lx - 1, ly, lz)] ?? -1;
        const v2 = _cellVertexIndex[cellIndex(lx, ly, lz)] ?? -1;
        const v3 = _cellVertexIndex[cellIndex(lx, ly, lz - 1)] ?? -1;
        emitQuad(v0, v1, v2, v3, d0 >= 0);
      }
    }
  }

  // Z-edges: lx in [1..16], ly in [1..16], lz in [0..15]
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let ly = 1; ly <= CHUNK_SIZE; ly++) {
      for (let lx = 1; lx <= CHUNK_SIZE; lx++) {
        const d0 = _scalars[cornerIndex(lx, ly, lz)] ?? 0;
        const d1 = _scalars[cornerIndex(lx, ly, lz + 1)] ?? 0;
        if ((d0 < 0) === (d1 < 0)) continue;

        const v0 = _cellVertexIndex[cellIndex(lx - 1, ly - 1, lz)] ?? -1;
        const v1 = _cellVertexIndex[cellIndex(lx, ly - 1, lz)] ?? -1;
        const v2 = _cellVertexIndex[cellIndex(lx, ly, lz)] ?? -1;
        const v3 = _cellVertexIndex[cellIndex(lx - 1, ly, lz)] ?? -1;
        emitQuad(v0, v1, v2, v3, d0 >= 0);
      }
    }
  }

  if (idxCount === 0) {
    return null;
  }

  // Compact away any active cells not referenced by emitted quads (e.g. outer halo-only cells)
  const remap = new Int32Array(vertCount);
  remap.fill(-1);
  let usedVerts = 0;
  for (let i = 0; i < idxCount; i++) {
    const oldV = idxBuf[i] ?? 0;
    if (remap[oldV] === -1) {
      remap[oldV] = usedVerts++;
    }
    idxBuf[i] = remap[oldV] ?? 0;
  }

  const finalPos = new Float32Array(usedVerts * 3);
  const finalNorm = new Float32Array(usedVerts * 3);
  const finalCol = new Float32Array(usedVerts * 3);
  const finalCav = new Float32Array(usedVerts);
  const finalPart = new Uint32Array(usedVerts);

  for (let oldV = 0; oldV < vertCount; oldV++) {
    const newV = remap[oldV] ?? -1;
    if (newV < 0) continue;
    const o3 = oldV * 3;
    const n3 = newV * 3;
    finalPos[n3] = posBuf[o3] ?? 0;
    finalPos[n3 + 1] = posBuf[o3 + 1] ?? 0;
    finalPos[n3 + 2] = posBuf[o3 + 2] ?? 0;

    finalNorm[n3] = normBuf[o3] ?? 0;
    finalNorm[n3 + 1] = normBuf[o3 + 1] ?? 0;
    finalNorm[n3 + 2] = normBuf[o3 + 2] ?? 0;

    finalCol[n3] = colBuf[o3] ?? 0;
    finalCol[n3 + 1] = colBuf[o3 + 1] ?? 0;
    finalCol[n3 + 2] = colBuf[o3 + 2] ?? 0;

    finalCav[newV] = cavBuf[oldV] ?? 0;
    finalPart[newV] = partBuf[oldV] ?? 0;
  }

  return {
    key: `${cx},${cy},${cz}`,
    cx,
    cy,
    cz,
    positions: finalPos,
    normals: finalNorm,
    colours: finalCol,
    cavity: finalCav,
    indices: idxBuf.slice(0, idxCount),
    partIds: finalPart,
  };
}
