// Mesh topology diagnostics (watertightness / orientation). Zero imports from three, react, or DOM.

export interface MeshTopologyReport {
  /** Undirected edges used by exactly one triangle. */
  openEdges: number;
  /** Undirected edges used by 3+ triangles. */
  nonManifoldEdges: number;
  /** Directed edges used twice in the same direction (inconsistent winding). */
  inconsistentEdges: number;
  /** Zero-area (or repeated-index) triangles. */
  degenerateTriangles: number;
}

/** A closed, consistently wound manifold has all of the first three counts at 0. */
export function analyzeTopology(positions: Float32Array, indices: Uint32Array): MeshTopologyReport {
  const directed = new Map<number, number>();
  const undirected = new Map<number, number>();
  const stride = Math.floor(positions.length / 3) + 1;
  let degenerate = 0;

  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t]!;
    const b = indices[t + 1]!;
    const c = indices[t + 2]!;
    if (a === b || b === c || a === c) {
      degenerate++;
    } else {
      const ex = positions[b * 3]! - positions[a * 3]!;
      const ey = positions[b * 3 + 1]! - positions[a * 3 + 1]!;
      const ez = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
      const fx = positions[c * 3]! - positions[a * 3]!;
      const fy = positions[c * 3 + 1]! - positions[a * 3 + 1]!;
      const fz = positions[c * 3 + 2]! - positions[a * 3 + 2]!;
      const nx = ey * fz - ez * fy;
      const ny = ez * fx - ex * fz;
      const nz = ex * fy - ey * fx;
      if (nx * nx + ny * ny + nz * nz < 1e-18) degenerate++;
    }
    for (let k = 0; k < 3; k++) {
      const u = indices[t + k]!;
      const v = indices[t + ((k + 1) % 3)]!;
      if (u === v) continue;
      const dKey = u * stride + v;
      directed.set(dKey, (directed.get(dKey) ?? 0) + 1);
      const uKey = u < v ? u * stride + v : v * stride + u;
      undirected.set(uKey, (undirected.get(uKey) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of undirected.values()) {
    if (count === 1) openEdges++;
    else if (count > 2) nonManifoldEdges++;
  }
  let inconsistentEdges = 0;
  for (const count of directed.values()) if (count > 1) inconsistentEdges++;
  return { openEdges, nonManifoldEdges, inconsistentEdges, degenerateTriangles: degenerate };
}

/** Signed volume (positive when triangles wind outward around a closed surface). */
export function signedVolume(positions: Float32Array, indices: Uint32Array): number {
  let v = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t]! * 3;
    const b = indices[t + 1]! * 3;
    const c = indices[t + 2]! * 3;
    const ax = positions[a]!;
    const ay = positions[a + 1]!;
    const az = positions[a + 2]!;
    const bx = positions[b]!;
    const by = positions[b + 1]!;
    const bz = positions[b + 2]!;
    const cx = positions[c]!;
    const cy = positions[c + 1]!;
    const cz = positions[c + 2]!;
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}
