// Sparse per-vertex edit records for direct mesh brushes: instant stroke rollback and exact
// undo / redo that touches only the vertices a stroke changed.
// Zero imports from three, react, or DOM APIs.

import { recomputeLocalNormals, type MeshAdjacency } from './adjacency';
import { computeMeshBounds, type EditableMesh } from './editableMesh';
import { updateMovedVertices, type SpatialGrid } from './spatialGrid';

export type DeltaChannel = 'position' | 'color';

/** The vertices a stroke changed on ONE channel, with their values before and after. */
export interface MeshDelta {
  readonly partId: string;
  readonly channel: DeltaChannel;
  /** Ascending vertex ids. */
  readonly indices: Uint32Array;
  /** 3 floats per index: the values before the stroke. */
  readonly before: Float32Array;
  /** 3 floats per index: the values after the stroke. */
  readonly after: Float32Array;
}

function channelArray(mesh: EditableMesh, channel: DeltaChannel): Float32Array {
  return channel === 'position' ? mesh.positions : mesh.colors;
}

/**
 * Remembers each vertex's value the FIRST time a stroke touches it. Brush kernels call `touch`
 * before writing; `rollback` then restores everything in O(touched vertices).
 */
export class StrokeDeltaRecorder {
  private readonly slotOf = new Map<number, number>();
  private order: number[] = [];
  private initial = new Float32Array(768);

  constructor(readonly channel: DeltaChannel) {}

  /** Number of distinct vertices touched so far. */
  get count(): number {
    return this.order.length;
  }

  has(vertex: number): boolean {
    return this.slotOf.has(vertex);
  }

  /** Records `vertex`'s current value if this stroke has not touched it yet. */
  touch(mesh: EditableMesh, vertex: number): void {
    if (this.slotOf.has(vertex)) return;
    const slot = this.order.length;
    if ((slot + 1) * 3 > this.initial.length) {
      const bigger = new Float32Array(this.initial.length * 2);
      bigger.set(this.initial);
      this.initial = bigger;
    }
    const src = channelArray(mesh, this.channel);
    this.initial[slot * 3] = src[vertex * 3]!;
    this.initial[slot * 3 + 1] = src[vertex * 3 + 1]!;
    this.initial[slot * 3 + 2] = src[vertex * 3 + 2]!;
    this.slotOf.set(vertex, slot);
    this.order.push(vertex);
  }

  /** Writes the stroke-start value of `vertex` into `out`; false when it was never touched. */
  initialOf(vertex: number, out: [number, number, number]): boolean {
    const slot = this.slotOf.get(vertex);
    if (slot === undefined) return false;
    out[0] = this.initial[slot * 3]!;
    out[1] = this.initial[slot * 3 + 1]!;
    out[2] = this.initial[slot * 3 + 2]!;
    return true;
  }

  /**
   * Restores every touched vertex to its stroke-start value (positions: also normals, bounds and
   * the spatial grid when those caches are given). Returns the restored vertex ids.
   */
  rollback(mesh: EditableMesh, adjacency?: MeshAdjacency | null, grid?: SpatialGrid | null): number[] {
    const dst = channelArray(mesh, this.channel);
    for (let slot = 0; slot < this.order.length; slot++) {
      const v = this.order[slot]!;
      dst[v * 3] = this.initial[slot * 3]!;
      dst[v * 3 + 1] = this.initial[slot * 3 + 1]!;
      dst[v * 3 + 2] = this.initial[slot * 3 + 2]!;
    }
    const restored = this.order;
    if (this.channel === 'position' && restored.length > 0) {
      refreshPositionCaches(mesh, adjacency ?? null, grid ?? null, restored);
    }
    this.reset();
    return restored;
  }

  /**
   * Ends the stroke: a sparse before / after record of what actually changed (vertices that
   * ended up where they started are dropped), or null when nothing changed.
   */
  finalize(mesh: EditableMesh, partId: string = ''): MeshDelta | null {
    const src = channelArray(mesh, this.channel);
    const changed: number[] = [];
    for (let slot = 0; slot < this.order.length; slot++) {
      const v = this.order[slot]!;
      if (
        src[v * 3] !== this.initial[slot * 3] ||
        src[v * 3 + 1] !== this.initial[slot * 3 + 1] ||
        src[v * 3 + 2] !== this.initial[slot * 3 + 2]
      ) {
        changed.push(slot);
      }
    }
    if (changed.length === 0) {
      this.reset();
      return null;
    }
    changed.sort((a, b) => this.order[a]! - this.order[b]!);
    const indices = new Uint32Array(changed.length);
    const before = new Float32Array(changed.length * 3);
    const after = new Float32Array(changed.length * 3);
    for (let k = 0; k < changed.length; k++) {
      const slot = changed[k]!;
      const v = this.order[slot]!;
      indices[k] = v;
      before[k * 3] = this.initial[slot * 3]!;
      before[k * 3 + 1] = this.initial[slot * 3 + 1]!;
      before[k * 3 + 2] = this.initial[slot * 3 + 2]!;
      after[k * 3] = src[v * 3]!;
      after[k * 3 + 1] = src[v * 3 + 1]!;
      after[k * 3 + 2] = src[v * 3 + 2]!;
    }
    this.reset();
    return { partId, channel: this.channel, indices, before, after };
  }

  reset(): void {
    this.slotOf.clear();
    this.order = [];
  }
}

/** Normals, bounds and the spatial grid after `moved` vertices changed position. */
export function refreshPositionCaches(
  mesh: EditableMesh,
  adjacency: MeshAdjacency | null,
  grid: SpatialGrid | null,
  moved: Iterable<number>,
): void {
  if (adjacency) {
    recomputeLocalNormals(mesh.positions, mesh.indices, mesh.normals, adjacency, moved);
    if (grid) updateMovedVertices(grid, mesh.positions, mesh.indices, adjacency, moved);
  }
  mesh.bounds = computeMeshBounds(mesh.positions);
}

/**
 * Applies a delta's `before` (undo) or `after` (redo) values. Position deltas also refresh the
 * 1-ring normals, the bounds and the spatial grid; colour deltas touch nothing else.
 */
export function applyMeshDelta(
  mesh: EditableMesh,
  adjacency: MeshAdjacency | null,
  grid: SpatialGrid | null,
  delta: MeshDelta,
  direction: 'undo' | 'redo',
): void {
  const values = direction === 'undo' ? delta.before : delta.after;
  const dst = channelArray(mesh, delta.channel);
  for (let k = 0; k < delta.indices.length; k++) {
    const v = delta.indices[k]!;
    dst[v * 3] = values[k * 3]!;
    dst[v * 3 + 1] = values[k * 3 + 1]!;
    dst[v * 3 + 2] = values[k * 3 + 2]!;
  }
  if (delta.channel === 'position') refreshPositionCaches(mesh, adjacency, grid, delta.indices);
}
