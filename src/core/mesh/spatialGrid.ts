// Uniform 3D spatial hash over a triangle mesh: fast ray picking (Amanatides–Woo DDA +
// Möller–Trumbore), sphere vertex queries for brushes, and incremental re-bucketing while
// vertices move. Zero imports from three, react, or DOM APIs.

import type { MeshAdjacency } from './adjacency';
import type { MeshBounds } from './editableMesh';

export type Vec3Tuple = [number, number, number];

export interface SpatialGrid {
  /** World/local min corner of cell (0, 0, 0). */
  readonly origin: Vec3Tuple;
  readonly cellSize: number;
  /** Cells per axis. */
  readonly dims: readonly [number, number, number];
  /** Vertex ids per cell (undefined = empty). */
  readonly vertCells: Array<number[] | undefined>;
  /** Triangle ids per cell: a triangle sits in every cell its bounding box overlaps. */
  readonly triCells: Array<number[] | undefined>;
  /** Current cell of every vertex. */
  readonly vertCell: Int32Array;
  /** Per triangle: min ix, iy, iz, max ix, iy, iz of the cells it was registered in. */
  readonly triRange: Int32Array;
  /** Visit stamps for de-duplicating triangles across cells. */
  readonly triStamp: Uint32Array;
  epoch: number;
}

export interface MeshRayHit {
  /** Ray parameter (in units of the `dir` passed in; not normalised by this function). */
  t: number;
  point: Vec3Tuple;
  /** Unit normal: smooth (interpolated) when vertex normals were supplied, else the face normal. */
  normal: Vec3Tuple;
  triIndex: number;
  /** Barycentric weights of the hit for the triangle's vertices (a, b, c). */
  barycentric: Vec3Tuple;
}

const MIN_CELL_MM = 2.5;
const CELL_DIVISIONS = 24;
const MAX_DIM = 96;

function cellIndex(grid: SpatialGrid, ix: number, iy: number, iz: number): number {
  return ix + grid.dims[0] * (iy + grid.dims[1] * iz);
}

function clampIdx(v: number, n: number): number {
  return v < 0 ? 0 : v >= n ? n - 1 : v;
}

function toCell(grid: SpatialGrid, v: number, axis: 0 | 1 | 2): number {
  return clampIdx(Math.floor((v - grid.origin[axis]) / grid.cellSize), grid.dims[axis]);
}

function removeFrom(list: number[] | undefined, id: number): void {
  if (!list) return;
  const at = list.indexOf(id);
  if (at < 0) return;
  const last = list.pop() as number;
  if (at < list.length) list[at] = last;
}

function pushInto(cells: Array<number[] | undefined>, cell: number, id: number): void {
  const list = cells[cell];
  if (list) list.push(id);
  else cells[cell] = [id];
}

function registerTriangle(
  grid: SpatialGrid,
  positions: Float32Array,
  indices: Uint32Array,
  t: number,
  out: Int32Array,
): void {
  const a = indices[t * 3]! * 3;
  const b = indices[t * 3 + 1]! * 3;
  const c = indices[t * 3 + 2]! * 3;
  for (let axis = 0 as 0 | 1 | 2; axis < 3; axis = (axis + 1) as 0 | 1 | 2) {
    const va = positions[a + axis]!;
    const vb = positions[b + axis]!;
    const vc = positions[c + axis]!;
    out[axis] = toCell(grid, Math.min(va, vb, vc), axis);
    out[3 + axis] = toCell(grid, Math.max(va, vb, vc), axis);
  }
}

function addTriangleCells(grid: SpatialGrid, t: number, r: Int32Array, base: number): void {
  for (let z = r[base + 2]!; z <= r[base + 5]!; z++) {
    for (let y = r[base + 1]!; y <= r[base + 4]!; y++) {
      for (let x = r[base]!; x <= r[base + 3]!; x++) {
        pushInto(grid.triCells, cellIndex(grid, x, y, z), t);
      }
    }
  }
}

function removeTriangleCells(grid: SpatialGrid, t: number, r: Int32Array, base: number): void {
  for (let z = r[base + 2]!; z <= r[base + 5]!; z++) {
    for (let y = r[base + 1]!; y <= r[base + 4]!; y++) {
      for (let x = r[base]!; x <= r[base + 3]!; x++) {
        removeFrom(grid.triCells[cellIndex(grid, x, y, z)], t);
      }
    }
  }
}

/** Builds the grid. `cellSize = max(2.5, diag / 24)` mm; bounds are padded so edits can move out. */
export function buildSpatialGrid(
  positions: Float32Array,
  indices: Uint32Array,
  bounds: MeshBounds,
): SpatialGrid {
  const dx = bounds.max[0] - bounds.min[0];
  const dy = bounds.max[1] - bounds.min[1];
  const dz = bounds.max[2] - bounds.min[2];
  const diag = Math.hypot(dx, dy, dz);
  const cellSize = Math.max(MIN_CELL_MM, diag / CELL_DIVISIONS);
  const pad = Math.max(cellSize, diag * 0.2);

  const origin: Vec3Tuple = [bounds.min[0] - pad, bounds.min[1] - pad, bounds.min[2] - pad];
  const dims: [number, number, number] = [
    Math.min(MAX_DIM, Math.max(1, Math.ceil((dx + 2 * pad) / cellSize))),
    Math.min(MAX_DIM, Math.max(1, Math.ceil((dy + 2 * pad) / cellSize))),
    Math.min(MAX_DIM, Math.max(1, Math.ceil((dz + 2 * pad) / cellSize))),
  ];
  const cellCount = dims[0] * dims[1] * dims[2];
  const vertexCount = Math.floor(positions.length / 3);
  const triCount = Math.floor(indices.length / 3);

  const grid: SpatialGrid = {
    origin,
    cellSize,
    dims,
    vertCells: new Array<number[] | undefined>(cellCount),
    triCells: new Array<number[] | undefined>(cellCount),
    vertCell: new Int32Array(vertexCount),
    triRange: new Int32Array(triCount * 6),
    triStamp: new Uint32Array(triCount),
    epoch: 0,
  };

  for (let v = 0; v < vertexCount; v++) {
    const cell = cellIndex(
      grid,
      toCell(grid, positions[v * 3]!, 0),
      toCell(grid, positions[v * 3 + 1]!, 1),
      toCell(grid, positions[v * 3 + 2]!, 2),
    );
    grid.vertCell[v] = cell;
    pushInto(grid.vertCells, cell, v);
  }

  const scratch = new Int32Array(6);
  for (let t = 0; t < triCount; t++) {
    registerTriangle(grid, positions, indices, t, scratch);
    grid.triRange.set(scratch, t * 6);
    addTriangleCells(grid, t, grid.triRange, t * 6);
  }
  return grid;
}

// ---------------------------------------------------------------------------
// Raycast
// ---------------------------------------------------------------------------

/**
 * Closest FRONT-face hit along `origin + t·dir` (t ≥ 0). Front face = the winding the mesh uses
 * for outward normals, so a ray entering the clay from outside hits and one leaving does not.
 */
export function raycastMesh(
  grid: SpatialGrid,
  positions: Float32Array,
  indices: Uint32Array,
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  vertexNormals?: Float32Array,
): MeshRayHit | null {
  // Ray vs padded grid box.
  let tEnter = 0;
  let tExit = Infinity;
  for (let axis = 0 as 0 | 1 | 2; axis < 3; axis = (axis + 1) as 0 | 1 | 2) {
    const o = origin[axis];
    const d = dir[axis];
    const lo = grid.origin[axis];
    const hi = lo + grid.dims[axis] * grid.cellSize;
    if (Math.abs(d) < 1e-14) {
      if (o < lo || o > hi) return null;
    } else {
      let t0 = (lo - o) / d;
      let t1 = (hi - o) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) return null;
    }
  }

  const px = origin[0] + dir[0] * tEnter;
  const py = origin[1] + dir[1] * tEnter;
  const pz = origin[2] + dir[2] * tEnter;
  let ix = toCell(grid, px, 0);
  let iy = toCell(grid, py, 1);
  let iz = toCell(grid, pz, 2);

  const stepX = dir[0] > 0 ? 1 : -1;
  const stepY = dir[1] > 0 ? 1 : -1;
  const stepZ = dir[2] > 0 ? 1 : -1;
  const cs = grid.cellSize;
  const nextBoundary = (i: number, step: number, axis: 0 | 1 | 2): number =>
    grid.origin[axis] + (step > 0 ? i + 1 : i) * cs;
  const tDeltaX = Math.abs(dir[0]) < 1e-14 ? Infinity : cs / Math.abs(dir[0]);
  const tDeltaY = Math.abs(dir[1]) < 1e-14 ? Infinity : cs / Math.abs(dir[1]);
  const tDeltaZ = Math.abs(dir[2]) < 1e-14 ? Infinity : cs / Math.abs(dir[2]);
  let tMaxX = Math.abs(dir[0]) < 1e-14 ? Infinity : (nextBoundary(ix, stepX, 0) - origin[0]) / dir[0];
  let tMaxY = Math.abs(dir[1]) < 1e-14 ? Infinity : (nextBoundary(iy, stepY, 1) - origin[1]) / dir[1];
  let tMaxZ = Math.abs(dir[2]) < 1e-14 ? Infinity : (nextBoundary(iz, stepZ, 2) - origin[2]) / dir[2];

  grid.epoch++;
  if (grid.epoch >= 0xfffffff0) {
    grid.triStamp.fill(0);
    grid.epoch = 1;
  }
  const epoch = grid.epoch;

  let bestT = Infinity;
  let bestTri = -1;
  let bestU = 0;
  let bestV = 0;
  const dx = dir[0];
  const dy = dir[1];
  const dz = dir[2];
  const [nx, ny, nz] = grid.dims;

  for (;;) {
    const list = grid.triCells[ix + nx * (iy + ny * iz)];
    if (list) {
      for (let k = 0; k < list.length; k++) {
        const t = list[k]!;
        if (grid.triStamp[t] === epoch) continue;
        grid.triStamp[t] = epoch;
        const a = indices[t * 3]! * 3;
        const b = indices[t * 3 + 1]! * 3;
        const c = indices[t * 3 + 2]! * 3;
        const ax = positions[a]!;
        const ay = positions[a + 1]!;
        const az = positions[a + 2]!;
        const e1x = positions[b]! - ax;
        const e1y = positions[b + 1]! - ay;
        const e1z = positions[b + 2]! - az;
        const e2x = positions[c]! - ax;
        const e2y = positions[c + 1]! - ay;
        const e2z = positions[c + 2]! - az;
        // pvec = dir × e2
        const pvx = dy * e2z - dz * e2y;
        const pvy = dz * e2x - dx * e2z;
        const pvz = dx * e2y - dy * e2x;
        const det = e1x * pvx + e1y * pvy + e1z * pvz;
        if (det < 1e-12) continue; // back-facing or parallel
        const inv = 1 / det;
        const tvx = origin[0] - ax;
        const tvy = origin[1] - ay;
        const tvz = origin[2] - az;
        const u = (tvx * pvx + tvy * pvy + tvz * pvz) * inv;
        if (u < 0 || u > 1) continue;
        const qvx = tvy * e1z - tvz * e1y;
        const qvy = tvz * e1x - tvx * e1z;
        const qvz = tvx * e1y - tvy * e1x;
        const v = (dx * qvx + dy * qvy + dz * qvz) * inv;
        if (v < 0 || u + v > 1) continue;
        const tHit = (e2x * qvx + e2y * qvy + e2z * qvz) * inv;
        if (tHit >= 0 && tHit < bestT) {
          bestT = tHit;
          bestTri = t;
          bestU = u;
          bestV = v;
        }
      }
    }

    const tCell = Math.min(tMaxX, tMaxY, tMaxZ);
    if (bestT <= tCell) break;
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      ix += stepX;
      if (ix < 0 || ix >= nx) break;
      tMaxX += tDeltaX;
    } else if (tMaxY <= tMaxZ) {
      iy += stepY;
      if (iy < 0 || iy >= ny) break;
      tMaxY += tDeltaY;
    } else {
      iz += stepZ;
      if (iz < 0 || iz >= nz) break;
      tMaxZ += tDeltaZ;
    }
    if (tCell > tExit + 1e-9) break;
  }

  if (bestTri < 0) return null;

  const ia = indices[bestTri * 3]!;
  const ib = indices[bestTri * 3 + 1]!;
  const ic = indices[bestTri * 3 + 2]!;
  const wa = 1 - bestU - bestV;
  const point: Vec3Tuple = [
    origin[0] + dx * bestT,
    origin[1] + dy * bestT,
    origin[2] + dz * bestT,
  ];

  let normal: Vec3Tuple;
  if (vertexNormals) {
    const sx = vertexNormals[ia * 3]! * wa + vertexNormals[ib * 3]! * bestU + vertexNormals[ic * 3]! * bestV;
    const sy =
      vertexNormals[ia * 3 + 1]! * wa + vertexNormals[ib * 3 + 1]! * bestU + vertexNormals[ic * 3 + 1]! * bestV;
    const sz =
      vertexNormals[ia * 3 + 2]! * wa + vertexNormals[ib * 3 + 2]! * bestU + vertexNormals[ic * 3 + 2]! * bestV;
    const l = Math.hypot(sx, sy, sz);
    normal = l > 1e-12 ? [sx / l, sy / l, sz / l] : faceNormal(positions, ia, ib, ic);
  } else {
    normal = faceNormal(positions, ia, ib, ic);
  }
  return { t: bestT, point, normal, triIndex: bestTri, barycentric: [wa, bestU, bestV] };
}

function faceNormal(positions: Float32Array, ia: number, ib: number, ic: number): Vec3Tuple {
  const a = ia * 3;
  const b = ib * 3;
  const c = ic * 3;
  const e1x = positions[b]! - positions[a]!;
  const e1y = positions[b + 1]! - positions[a + 1]!;
  const e1z = positions[b + 2]! - positions[a + 2]!;
  const e2x = positions[c]! - positions[a]!;
  const e2y = positions[c + 1]! - positions[a + 1]!;
  const e2z = positions[c + 2]! - positions[a + 2]!;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-20 ? [nx / l, ny / l, nz / l] : [0, 1, 0];
}

// ---------------------------------------------------------------------------
// Queries & incremental updates
// ---------------------------------------------------------------------------

/** Ids of every vertex within `radius` of `center` (exact test, cell-accelerated). */
export function querySphereVertices(
  grid: SpatialGrid,
  positions: Float32Array,
  center: readonly [number, number, number],
  radius: number,
  out: number[] = [],
): number[] {
  out.length = 0;
  const r2 = radius * radius;
  const x0 = toCell(grid, center[0] - radius, 0);
  const x1 = toCell(grid, center[0] + radius, 0);
  const y0 = toCell(grid, center[1] - radius, 1);
  const y1 = toCell(grid, center[1] + radius, 1);
  const z0 = toCell(grid, center[2] - radius, 2);
  const z1 = toCell(grid, center[2] + radius, 2);
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const list = grid.vertCells[cellIndex(grid, x, y, z)];
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const v = list[k]!;
          const dx = positions[v * 3]! - center[0];
          const dy = positions[v * 3 + 1]! - center[1];
          const dz = positions[v * 3 + 2]! - center[2];
          if (dx * dx + dy * dy + dz * dz <= r2) out.push(v);
        }
      }
    }
  }
  return out;
}

/**
 * Re-buckets only what moved: each moved vertex hops cells when needed, and every triangle
 * touching a moved vertex has its cell range refreshed. Cost scales with the edit, not the mesh.
 */
export function updateMovedVertices(
  grid: SpatialGrid,
  positions: Float32Array,
  indices: Uint32Array,
  adjacency: MeshAdjacency,
  movedVertices: Iterable<number>,
): void {
  grid.epoch++;
  if (grid.epoch >= 0xfffffff0) {
    grid.triStamp.fill(0);
    grid.epoch = 1;
  }
  const epoch = grid.epoch;
  const scratch = new Int32Array(6);

  for (const v of movedVertices) {
    if (v < 0 || v >= grid.vertCell.length) continue;
    const next = cellIndex(
      grid,
      toCell(grid, positions[v * 3]!, 0),
      toCell(grid, positions[v * 3 + 1]!, 1),
      toCell(grid, positions[v * 3 + 2]!, 2),
    );
    const prev = grid.vertCell[v]!;
    if (next !== prev) {
      removeFrom(grid.vertCells[prev], v);
      pushInto(grid.vertCells, next, v);
      grid.vertCell[v] = next;
    }

    for (let k = adjacency.vertToTrisOffsets[v]!; k < adjacency.vertToTrisOffsets[v + 1]!; k++) {
      const t = adjacency.vertToTris[k]!;
      if (grid.triStamp[t] === epoch) continue;
      grid.triStamp[t] = epoch;
      registerTriangle(grid, positions, indices, t, scratch);
      const base = t * 6;
      let same = true;
      for (let i = 0; i < 6; i++) {
        if (grid.triRange[base + i] !== scratch[i]) {
          same = false;
          break;
        }
      }
      if (same) continue;
      removeTriangleCells(grid, t, grid.triRange, base);
      grid.triRange.set(scratch, base);
      addTriangleCells(grid, t, grid.triRange, base);
    }
  }
}
