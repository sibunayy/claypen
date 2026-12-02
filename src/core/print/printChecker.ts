// Printability checker: build-plate fit, watertight / manifold edges, floating islands, thin walls.
// Pure function over a `PrintMesh`; zero imports from three, react, or DOM APIs.

import type { PrintMesh } from './printMesh';
import { detectThinWalls, type SdfFn, type ThinWallOptions, type ThinWallReport } from './thinWalls';

export const DEFAULT_PLATE_SIZE_MM: readonly [number, number, number] = [100, 100, 100];

const FIT_TOLERANCE_MM = 1e-3;
/** Highlight buffers are built for the largest N islands only (the count still covers all). */
const MAX_DETAILED_ISLANDS = 64;

export interface PlateFitReport {
  readonly ok: boolean;
  /** Model [width (X), height (Y), depth (Z)] in mm. */
  readonly dimensionsMm: readonly [number, number, number];
  readonly plateSizeMm: readonly [number, number, number];
  /** Per-axis overshoot in mm (0 when it fits). */
  readonly overflowMm: readonly [number, number, number];
  readonly maxOverflowMm: number;
}

export interface WatertightReport {
  readonly ok: boolean;
  /** Undirected edges used by exactly one triangle. */
  readonly openEdgeCount: number;
  /** Undirected edges used by more than two triangles. */
  readonly nonManifoldEdgeCount: number;
  readonly edgeCount: number;
}

export interface FloatingIsland {
  readonly triangleCount: number;
  readonly vertexCount: number;
  /** Triangle indices (into `mesh.indices / 3`) so the viewport can highlight the island. */
  readonly triangleIndices: Uint32Array;
  /** Vertex indices (into the print mesh) of the island. */
  readonly vertexIndices: Uint32Array;
  /** Packed xyz (print space) of `vertexIndices`. */
  readonly positions: Float32Array;
  /** Packed triangle corners (print space, 9 floats per triangle) so the viewport can tint the piece. */
  readonly trianglePositions: Float32Array;
  readonly centroid: readonly [number, number, number];
  readonly minY: number;
  readonly maxY: number;
  /** True when the island touches the build plate (a separate piece, not literally floating). */
  readonly grounded: boolean;
}

export interface IslandReport {
  readonly ok: boolean;
  readonly componentCount: number;
  readonly floatingIslandCount: number;
  readonly islands: readonly FloatingIsland[];
  /** Triangle count of the main grounded body. */
  readonly mainTriangleCount: number;
  /** Vertex indices of the main grounded body (lets auto-fixes find the nearest bridge target). */
  readonly mainVertexIndices: Uint32Array;
}

export interface PrintReport {
  /** All four checks passed. */
  readonly ok: boolean;
  readonly isEmpty: boolean;
  readonly plateFit: PlateFitReport;
  readonly watertight: WatertightReport;
  readonly islands: IslandReport;
  readonly thinWalls: ThinWallReport;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly voxelSizeMm: number;
  /** Translation added to world coordinates to get the print-space positions in this report. */
  readonly offsetMm: readonly [number, number, number];
}

export interface PrintCheckOptions {
  readonly thinWalls?: ThinWallOptions;
}

// ---------------------------------------------------------------------------
// Build plate fit
// ---------------------------------------------------------------------------

export function checkPlateFit(
  mesh: PrintMesh,
  plateSizeMm: readonly [number, number, number] = DEFAULT_PLATE_SIZE_MM,
): PlateFitReport {
  const dims: [number, number, number] = [
    mesh.bounds.max[0] - mesh.bounds.min[0],
    mesh.bounds.max[1] - mesh.bounds.min[1],
    mesh.bounds.max[2] - mesh.bounds.min[2],
  ];
  const overflow: [number, number, number] = [
    Math.max(0, dims[0] - plateSizeMm[0]),
    Math.max(0, dims[1] - plateSizeMm[1]),
    Math.max(0, dims[2] - plateSizeMm[2]),
  ];
  const maxOverflowMm = Math.max(overflow[0], overflow[1], overflow[2]);
  return {
    ok: maxOverflowMm <= FIT_TOLERANCE_MM,
    dimensionsMm: dims,
    plateSizeMm: [plateSizeMm[0], plateSizeMm[1], plateSizeMm[2]],
    overflowMm: overflow,
    maxOverflowMm,
  };
}

// ---------------------------------------------------------------------------
// Watertight / manifold
// ---------------------------------------------------------------------------

/** Counts every undirected edge across all triangles (sorted-key run lengths, O(n log n)). */
export function checkWatertight(mesh: PrintMesh): WatertightReport {
  const triCount = mesh.indices.length / 3;
  if (triCount === 0) return { ok: true, openEdgeCount: 0, nonManifoldEdgeCount: 0, edgeCount: 0 };
  const stride = mesh.vertexCount + 1;
  const keys = new Float64Array(triCount * 3);
  let k = 0;
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3] ?? 0;
    const b = mesh.indices[t * 3 + 1] ?? 0;
    const c = mesh.indices[t * 3 + 2] ?? 0;
    keys[k++] = Math.min(a, b) * stride + Math.max(a, b);
    keys[k++] = Math.min(b, c) * stride + Math.max(b, c);
    keys[k++] = Math.min(c, a) * stride + Math.max(c, a);
  }
  keys.sort();

  let open = 0;
  let nonManifold = 0;
  let edges = 0;
  let i = 0;
  while (i < keys.length) {
    let j = i + 1;
    while (j < keys.length && keys[j] === keys[i]) j++;
    const uses = j - i;
    edges++;
    if (uses === 1) open++;
    else if (uses > 2) nonManifold++;
    i = j;
  }
  return {
    ok: open === 0 && nonManifold === 0,
    openEdgeCount: open,
    nonManifoldEdgeCount: nonManifold,
    edgeCount: edges,
  };
}

// ---------------------------------------------------------------------------
// Floating islands
// ---------------------------------------------------------------------------

function findRoot(parent: Int32Array, v: number): number {
  let x = v;
  while ((parent[x] ?? x) !== x) {
    const p = parent[x] ?? x;
    parent[x] = parent[p] ?? p; // path halving
    x = parent[x] ?? x;
  }
  return x;
}

const EMPTY_ISLANDS: IslandReport = {
  ok: true,
  componentCount: 0,
  floatingIslandCount: 0,
  islands: [],
  mainTriangleCount: 0,
  mainVertexIndices: new Uint32Array(0),
};

interface ComponentStats {
  root: number;
  triangles: number;
  minY: number;
  maxY: number;
}

/** Union-Find over triangle vertex adjacency; the main body is the largest grounded component. */
export function findFloatingIslands(mesh: PrintMesh): IslandReport {
  const triCount = mesh.indices.length / 3;
  if (triCount === 0) return EMPTY_ISLANDS;
  const parent = new Int32Array(mesh.vertexCount);
  for (let v = 0; v < parent.length; v++) parent[v] = v;
  for (let t = 0; t < triCount; t++) {
    const ra = findRoot(parent, mesh.indices[t * 3] ?? 0);
    const rb = findRoot(parent, mesh.indices[t * 3 + 1] ?? 0);
    const rc = findRoot(parent, mesh.indices[t * 3 + 2] ?? 0);
    if (ra !== rb) parent[rb] = ra;
    const rr = findRoot(parent, ra);
    if (rc !== rr) parent[rc] = rr;
  }

  const stats = new Map<number, ComponentStats>();
  for (let t = 0; t < triCount; t++) {
    const root = findRoot(parent, mesh.indices[t * 3] ?? 0);
    let s = stats.get(root);
    if (!s) {
      s = { root, triangles: 0, minY: Infinity, maxY: -Infinity };
      stats.set(root, s);
    }
    s.triangles++;
    for (let k = 0; k < 3; k++) {
      const y = mesh.positions[(mesh.indices[t * 3 + k] ?? 0) * 3 + 1] ?? 0;
      if (y < s.minY) s.minY = y;
      if (y > s.maxY) s.maxY = y;
    }
  }

  const groundTol = Math.max(0.25, mesh.voxelSizeMm * 0.5);
  const all = [...stats.values()];
  const grounded = all.filter((s) => s.minY <= groundTol);
  const pool = grounded.length > 0 ? grounded : all;
  let main = pool[0];
  for (const s of pool) {
    if (!main) break;
    const better =
      grounded.length > 0 ? s.triangles > main.triangles : s.minY < main.minY;
    if (better) main = s;
  }
  if (!main) return EMPTY_ISLANDS;

  const mainRoot = main.root;
  const mainVerts = new Set<number>();
  for (let t = 0; t < triCount; t++) {
    if (findRoot(parent, mesh.indices[t * 3] ?? 0) !== mainRoot) continue;
    for (let k = 0; k < 3; k++) mainVerts.add(mesh.indices[t * 3 + k] ?? 0);
  }
  const others = all.filter((s) => s.root !== mainRoot).sort((a, b) => b.triangles - a.triangles);
  const islands: FloatingIsland[] = others.slice(0, MAX_DETAILED_ISLANDS).map((s) => {
    const triIdx: number[] = [];
    const vertSet = new Set<number>();
    for (let t = 0; t < triCount; t++) {
      if (findRoot(parent, mesh.indices[t * 3] ?? 0) !== s.root) continue;
      triIdx.push(t);
      for (let k = 0; k < 3; k++) vertSet.add(mesh.indices[t * 3 + k] ?? 0);
    }
    const vertexIndices = Uint32Array.from(vertSet);
    const positions = new Float32Array(vertexIndices.length * 3);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < vertexIndices.length; i++) {
      const v = vertexIndices[i] ?? 0;
      const x = mesh.positions[v * 3] ?? 0;
      const y = mesh.positions[v * 3 + 1] ?? 0;
      const z = mesh.positions[v * 3 + 2] ?? 0;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      cx += x;
      cy += y;
      cz += z;
    }
    const n = Math.max(1, vertexIndices.length);
    const trianglePositions = new Float32Array(triIdx.length * 9);
    for (let i = 0; i < triIdx.length; i++) {
      const t = triIdx[i] ?? 0;
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[t * 3 + k] ?? 0;
        trianglePositions[i * 9 + k * 3] = mesh.positions[v * 3] ?? 0;
        trianglePositions[i * 9 + k * 3 + 1] = mesh.positions[v * 3 + 1] ?? 0;
        trianglePositions[i * 9 + k * 3 + 2] = mesh.positions[v * 3 + 2] ?? 0;
      }
    }
    return {
      triangleCount: s.triangles,
      vertexCount: vertexIndices.length,
      triangleIndices: Uint32Array.from(triIdx),
      vertexIndices,
      positions,
      trianglePositions,
      centroid: [cx / n, cy / n, cz / n] as const,
      minY: s.minY,
      maxY: s.maxY,
      grounded: s.minY <= groundTol,
    };
  });

  return {
    ok: others.length === 0,
    componentCount: all.length,
    floatingIslandCount: others.length,
    islands,
    mainTriangleCount: main.triangles,
    mainVertexIndices: Uint32Array.from(mainVerts),
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Runs every printability check on a print mesh. `evaluateSdf` must be the field in PRINT space
 * (see `createPrintSpaceSdf`) so thin-wall probes land on the same surface the mesh was cut from.
 */
export function analyzePrintability(
  mesh: PrintMesh,
  evaluateSdf: SdfFn,
  plateSizeMm: readonly [number, number, number] = DEFAULT_PLATE_SIZE_MM,
  options: PrintCheckOptions = {},
): PrintReport {
  const isEmpty = mesh.triangleCount === 0;
  const plateFit = checkPlateFit(mesh, plateSizeMm);
  const watertight = checkWatertight(mesh);
  const islands = findFloatingIslands(mesh);
  const thinWalls = isEmpty
    ? {
        ok: true,
        minThicknessMm: null,
        thinVertexCount: 0,
        thinWallVertexIndices: new Uint32Array(0),
        thinWallPositions: new Float32Array(0),
        probedVertexCount: 0,
      }
    : detectThinWalls(mesh, evaluateSdf, options.thinWalls);
  return {
    ok: plateFit.ok && watertight.ok && islands.ok && thinWalls.ok,
    isEmpty,
    plateFit,
    watertight,
    islands,
    thinWalls,
    triangleCount: mesh.triangleCount,
    vertexCount: mesh.vertexCount,
    voxelSizeMm: mesh.voxelSizeMm,
    offsetMm: mesh.offsetMm,
  };
}
