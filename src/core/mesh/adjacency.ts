// Compact CSR mesh adjacency + local (incremental) normal recomputation.
// Zero imports from three, react, or DOM APIs.

/**
 * Vertex → incident triangles and vertex → one-ring neighbours in CSR form.
 * The triangle table is built eagerly (cheap); the neighbour table is built lazily on first use
 * because many callers (raycast, local normals) never need it.
 */
export class MeshAdjacency {
  readonly vertexCount: number;
  readonly triangleCount: number;
  /** `vertToTris[vertToTrisOffsets[v] .. vertToTrisOffsets[v + 1])` = triangles touching `v`. */
  readonly vertToTrisOffsets: Uint32Array;
  readonly vertToTris: Uint32Array;

  private readonly indices: Uint32Array;
  private neighborOffsets: Uint32Array | null = null;
  private neighborList: Uint32Array | null = null;

  // Scratch for `recomputeLocalNormals` (allocated once per adjacency, reused across calls).
  private touchedStamp: Uint32Array | null = null;
  private touchedList: Uint32Array | null = null;
  private epoch = 0;

  constructor(vertexCount: number, indices: Uint32Array) {
    this.vertexCount = vertexCount;
    this.indices = indices;
    const triCount = Math.floor(indices.length / 3);
    this.triangleCount = triCount;

    const offsets = new Uint32Array(vertexCount + 1);
    for (let i = 0; i < triCount * 3; i++) {
      const v = indices[i]!;
      offsets[v + 1] = offsets[v + 1]! + 1;
    }
    for (let v = 0; v < vertexCount; v++) offsets[v + 1] = offsets[v + 1]! + offsets[v]!;
    const fill = offsets.slice(0, vertexCount);
    const tris = new Uint32Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const v = indices[t * 3 + k]!;
        const at = fill[v]!;
        tris[at] = t;
        fill[v] = at + 1;
      }
    }
    this.vertToTrisOffsets = offsets;
    this.vertToTris = tris;
  }

  /** Offsets into `vertNeighbors` (length `vertexCount + 1`). Built on first access. */
  get vertNeighborsOffsets(): Uint32Array {
    this.ensureNeighbors();
    return this.neighborOffsets as Uint32Array;
  }

  /** Unique one-ring neighbour vertex ids, grouped per vertex. Built on first access. */
  get vertNeighbors(): Uint32Array {
    this.ensureNeighbors();
    return this.neighborList as Uint32Array;
  }

  private ensureNeighbors(): void {
    if (this.neighborOffsets && this.neighborList) return;
    const n = this.vertexCount;
    const indices = this.indices;
    const stamp = new Int32Array(n).fill(-1);
    const counts = new Uint32Array(n + 1);

    // Pass 1: count unique neighbours per vertex.
    for (let v = 0; v < n; v++) {
      let c = 0;
      for (let k = this.vertToTrisOffsets[v]!; k < this.vertToTrisOffsets[v + 1]!; k++) {
        const t = this.vertToTris[k]!;
        for (let j = 0; j < 3; j++) {
          const w = indices[t * 3 + j]!;
          if (w !== v && stamp[w] !== v) {
            stamp[w] = v;
            c++;
          }
        }
      }
      counts[v + 1] = c;
    }
    for (let v = 0; v < n; v++) counts[v + 1] = counts[v + 1]! + counts[v]!;

    // Pass 2: fill.
    stamp.fill(-1);
    const list = new Uint32Array(counts[n]!);
    for (let v = 0; v < n; v++) {
      let at = counts[v]!;
      for (let k = this.vertToTrisOffsets[v]!; k < this.vertToTrisOffsets[v + 1]!; k++) {
        const t = this.vertToTris[k]!;
        for (let j = 0; j < 3; j++) {
          const w = indices[t * 3 + j]!;
          if (w !== v && stamp[w] !== v) {
            stamp[w] = v;
            list[at++] = w;
          }
        }
      }
    }
    this.neighborOffsets = counts;
    this.neighborList = list;
  }

  /** @internal scratch accessor for `recomputeLocalNormals`. */
  acquireScratch(): { stamp: Uint32Array; list: Uint32Array; epoch: number } {
    if (!this.touchedStamp || !this.touchedList) {
      this.touchedStamp = new Uint32Array(this.vertexCount);
      this.touchedList = new Uint32Array(this.vertexCount);
    }
    this.epoch++;
    if (this.epoch >= 0xfffffff0) {
      this.touchedStamp.fill(0);
      this.epoch = 1;
    }
    return { stamp: this.touchedStamp, list: this.touchedList, epoch: this.epoch };
  }
}

/** Builds CSR adjacency (`< 2 ms` for 20k vertices). */
export function buildMeshAdjacency(vertexCount: number, indices: Uint32Array): MeshAdjacency {
  return new MeshAdjacency(vertexCount, indices);
}

/**
 * Recomputes area-weighted vertex normals ONLY around `dirtyVertices`: every triangle incident to
 * a dirty vertex changed, so every vertex of those triangles (the "touched" ring) gets a fresh
 * normal summed over ALL of its incident triangles. Untouched normals are never read or written.
 * Returns the number of vertices whose normal was rewritten.
 */
export function recomputeLocalNormals(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float32Array,
  adjacency: MeshAdjacency,
  dirtyVertices: Iterable<number>,
): number {
  const { stamp, list, epoch } = adjacency.acquireScratch();
  const offsets = adjacency.vertToTrisOffsets;
  const tris = adjacency.vertToTris;
  let touched = 0;

  for (const v of dirtyVertices) {
    if (v < 0 || v >= adjacency.vertexCount) continue;
    for (let k = offsets[v]!; k < offsets[v + 1]!; k++) {
      const t = tris[k]!;
      for (let j = 0; j < 3; j++) {
        const w = indices[t * 3 + j]!;
        if (stamp[w] !== epoch) {
          stamp[w] = epoch;
          list[touched++] = w;
        }
      }
    }
  }

  for (let n = 0; n < touched; n++) {
    const w = list[n]!;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let k = offsets[w]!; k < offsets[w + 1]!; k++) {
      const t3 = tris[k]! * 3;
      const a = indices[t3]! * 3;
      const b = indices[t3 + 1]! * 3;
      const c = indices[t3 + 2]! * 3;
      const e1x = positions[b]! - positions[a]!;
      const e1y = positions[b + 1]! - positions[a + 1]!;
      const e1z = positions[b + 2]! - positions[a + 2]!;
      const e2x = positions[c]! - positions[a]!;
      const e2y = positions[c + 1]! - positions[a + 1]!;
      const e2z = positions[c + 2]! - positions[a + 2]!;
      // Unnormalised cross product = 2 × area × face normal (area weighting for free).
      nx += e1y * e2z - e1z * e2y;
      ny += e1z * e2x - e1x * e2z;
      nz += e1x * e2y - e1y * e2x;
    }
    const len = Math.hypot(nx, ny, nz);
    const o = w * 3;
    if (len > 1e-20) {
      normals[o] = nx / len;
      normals[o + 1] = ny / len;
      normals[o + 2] = nz / len;
    } else {
      normals[o] = 0;
      normals[o + 1] = 1;
      normals[o + 2] = 0;
    }
  }
  return touched;
}
