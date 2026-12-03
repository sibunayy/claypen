// The editable triangle mesh every ClayPen part compiles to, plus small headless helpers.
// Zero imports from three, react, or DOM APIs.

import { hexToRgb } from '../geometry/colour';
import type { MeshAdjacency } from './adjacency';

export interface MeshBounds {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * Indexed triangle mesh in a part's LOCAL space (CCW winding, outward normals).
 * `colors` hold sRGB 0..1 per vertex (the finish / pick tint is applied at render time).
 * Arrays are mutable on purpose: the direct brush engine edits them in place.
 */
export interface EditableMesh {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  bounds: MeshBounds;
}

export function cloneEditableMesh(m: EditableMesh): EditableMesh {
  return {
    positions: m.positions.slice(),
    normals: m.normals.slice(),
    colors: m.colors.slice(),
    indices: m.indices.slice(),
    bounds: { min: [...m.bounds.min], max: [...m.bounds.max] },
  };
}

export function computeMeshBounds(positions: Float32Array): MeshBounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Area-weighted smooth vertex normals for the whole mesh. Writes into `outNormals` when given
 * (must hold `positions.length` floats), otherwise allocates. Degenerate vertices get +Y.
 */
export function recomputeAllNormals(
  positions: Float32Array,
  indices: Uint32Array,
  outNormals?: Float32Array,
): Float32Array {
  const out = outNormals ?? new Float32Array(positions.length);
  // Double-precision accumulation, in triangle order: bit-identical to `recomputeLocalNormals`,
  // so a local recompute after an undo equals a full rebuild exactly.
  const acc = new Float64Array(positions.length);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t]! * 3;
    const ib = indices[t + 1]! * 3;
    const ic = indices[t + 2]! * 3;
    const e1x = positions[ib]! - positions[ia]!;
    const e1y = positions[ib + 1]! - positions[ia + 1]!;
    const e1z = positions[ib + 2]! - positions[ia + 2]!;
    const e2x = positions[ic]! - positions[ia]!;
    const e2y = positions[ic + 1]! - positions[ia + 1]!;
    const e2z = positions[ic + 2]! - positions[ia + 2]!;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    acc[ia] = acc[ia]! + nx;
    acc[ia + 1] = acc[ia + 1]! + ny;
    acc[ia + 2] = acc[ia + 2]! + nz;
    acc[ib] = acc[ib]! + nx;
    acc[ib + 1] = acc[ib + 1]! + ny;
    acc[ib + 2] = acc[ib + 2]! + nz;
    acc[ic] = acc[ic]! + nx;
    acc[ic + 1] = acc[ic + 1]! + ny;
    acc[ic + 2] = acc[ic + 2]! + nz;
  }
  for (let i = 0; i + 2 < out.length; i += 3) {
    const nx = acc[i]!;
    const ny = acc[i + 1]!;
    const nz = acc[i + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-20) {
      out[i] = nx / len;
      out[i + 1] = ny / len;
      out[i + 2] = nz / len;
    } else {
      out[i] = 0;
      out[i + 1] = 1;
      out[i + 2] = 0;
    }
  }
  return out;
}

const FALLBACK_CLAY: readonly [number, number, number] = [0.784, 0.404, 0.22];

/** `vertexCount` copies of one sRGB colour (`#RRGGBB` or an `[r, g, b]` triple in 0..1). */
export function fillUniformColors(
  vertexCount: number,
  colour: string | readonly [number, number, number],
): Float32Array {
  const [r, g, b] = typeof colour === 'string' ? (hexToRgb(colour) ?? FALLBACK_CLAY) : colour;
  const out = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    out[i * 3] = r;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = b;
  }
  return out;
}

/**
 * One-ring cavity estimate per vertex: > 0 on crevices (neighbour centroid sits ABOVE the
 * surface along the normal), < 0 on ridges. Dimensionless-ish (mm-scaled, soft-clamped to ±1).
 */
export function computeVertexCavity(mesh: EditableMesh, adjacency: MeshAdjacency): Float32Array {
  const n = mesh.positions.length / 3;
  const out = new Float32Array(n);
  const offsets = adjacency.vertNeighborsOffsets;
  const list = adjacency.vertNeighbors;
  const p = mesh.positions;
  const nrm = mesh.normals;
  for (let v = 0; v < n; v++) {
    const start = offsets[v]!;
    const end = offsets[v + 1]!;
    const count = end - start;
    if (count === 0) continue;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let k = start; k < end; k++) {
      const w = list[k]! * 3;
      cx += p[w]!;
      cy += p[w + 1]!;
      cz += p[w + 2]!;
    }
    const o = v * 3;
    const lift =
      ((cx / count - p[o]!) * nrm[o]! +
        (cy / count - p[o + 1]!) * nrm[o + 1]! +
        (cz / count - p[o + 2]!) * nrm[o + 2]!);
    // Tanh-like soft clamp keeps a single noisy vertex from going black.
    out[v] = Math.max(-1, Math.min(1, lift * 1.5));
  }
  return out;
}

/**
 * Lightweight clay-form shading: darkens crevices and lightens ridges by up to `strength` using
 * the one-ring curvature estimate. Multiplies `mesh.colors` in place (one cheap pass, no
 * ambient-occlusion pass needed so sculpted form pops).
 */
export function applySubtleVertexCavity(
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  strength: number = 0.22,
): void {
  const cavity = computeVertexCavity(mesh, adjacency);
  const c = mesh.colors;
  for (let v = 0; v < cavity.length; v++) {
    const k = Math.max(0, 1 - cavity[v]! * strength);
    const o = v * 3;
    c[o] = Math.min(1, c[o]! * k);
    c[o + 1] = Math.min(1, c[o + 1]! * k);
    c[o + 2] = Math.min(1, c[o + 2]! * k);
  }
}
