// Inflates a closed 2D contour into a plump, watertight, spherical pillow of clay.
//
// Front (+Z) and back (-Z) shells use the exact spherical hemisphere profile
//   u = clamp(d / dMax, 0, 1),  z = ±H · (2u − u²)^γ     (γ = 0.5 → a circle of radius R becomes
//   a true sphere z = ±√(R² − r²)), sharing the z = 0 contour ring so there is no seam crack.
// Zero imports from three, react, or DOM APIs.

import { buildMeshAdjacency } from './adjacency';
import { resampleContour, triangulateContourGrid, type Pt } from './contourGrid';
import {
  computeMeshBounds,
  fillUniformColors,
  recomputeAllNormals,
  type EditableMesh,
} from './editableMesh';
import { unitIcosphere } from './icosphere';

export type Contour2D = readonly (readonly [number, number])[];

export interface InflateOptions {
  /** Dome height as a multiple of the inscribed radius (default 1 → spherical). */
  thicknessRatio?: number;
  /**
   * 0..1 profile roundness. 0.5 is the exact sphere profile (γ = 0.5); 0 → boxier pillow
   * (γ = 0.22); 1 → softer, pointier balloon (γ = 0.65). Default 0.5.
   */
  roundness?: number;
  colorHex: string;
  /** Interior grid spacing in mm (default: ~1/26 of the contour's largest extent). */
  targetSpacing?: number;
  /** Absolute +Z dome height in mm (overrides `thicknessRatio` on the front). */
  frontHeight?: number;
  /** Absolute −Z dome height in mm (overrides `thicknessRatio` on the back). */
  backHeight?: number;
}

const GAMMA_MIN = 0.22;
const GAMMA_SPHERE = 0.5;
const GAMMA_MAX = 0.65;
const CELLS_ACROSS = 26;
const RELAX_PASSES = 2;
const RELAX_LAMBDA = 0.45;
/** How much of the "uniform 3D arc length" warp is applied toward the rim (0 = none, 1 = full). */
const RIM_WARP = 0.65;

/** Roundness (0..1, 0.5 = sphere) → profile exponent γ ∈ [0.22, 0.65]. */
export function profileGamma(roundness: number): number {
  const r = Math.max(0, Math.min(1, roundness));
  return r <= 0.5
    ? GAMMA_MIN + (GAMMA_SPHERE - GAMMA_MIN) * (r / 0.5)
    : GAMMA_SPHERE + (GAMMA_MAX - GAMMA_SPHERE) * ((r - 0.5) / 0.5);
}

// ---------------------------------------------------------------------------
// 2D helpers
// ---------------------------------------------------------------------------

function signedArea(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

/** Cleans a raw contour: drops repeats / closing duplicate, forces CCW. */
function normaliseRing(contour: Contour2D): Pt[] {
  const out: Pt[] = [];
  for (const p of contour) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) out.push([p[0], p[1]]);
  }
  while (out.length > 1) {
    const f = out[0]!;
    const l = out[out.length - 1]!;
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-6) out.pop();
    else break;
  }
  if (out.length >= 3 && signedArea(out) < 0) out.reverse();
  return out;
}

interface RingDistance {
  d: number;
  qx: number;
  qy: number;
}

/** Nearest point on the closed polyline to (x, y). */
function nearestOnRing(ring: readonly Pt[], x: number, y: number, out: RingDistance): void {
  let best = Infinity;
  let bqx = 0;
  let bqy = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[i + 1 === n ? 0 : i + 1]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const l2 = ex * ex + ey * ey;
    let t = l2 > 1e-18 ? ((x - a[0]) * ex + (y - a[1]) * ey) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a[0] + ex * t;
    const qy = a[1] + ey * t;
    const d2 = (x - qx) * (x - qx) + (y - qy) * (y - qy);
    if (d2 < best) {
      best = d2;
      bqx = qx;
      bqy = qy;
    }
  }
  out.d = Math.sqrt(best);
  out.qx = bqx;
  out.qy = bqy;
}

function pointInRing(ring: readonly Pt[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Radius of the largest circle that fits inside `contour` (distance of the deepest interior
 * point to the boundary). Grid search + local hill-climb; exact enough for sizing domes.
 */
export function contourInscribedRadius(contour: Contour2D): number {
  const ring = normaliseRing(contour);
  if (ring.length < 3) return 0;
  return deepestPoint(ring).d;
}

function deepestPoint(ring: readonly Pt[]): { x: number; y: number; d: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const steps = 18;
  const tmp: RingDistance = { d: 0, qx: 0, qy: 0 };
  let bx = (minX + maxX) / 2;
  let by = (minY + maxY) / 2;
  let bd = -1;
  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i <= steps; i++) {
      const x = minX + ((maxX - minX) * i) / steps;
      const y = minY + ((maxY - minY) * j) / steps;
      if (!pointInRing(ring, x, y)) continue;
      nearestOnRing(ring, x, y, tmp);
      if (tmp.d > bd) {
        bd = tmp.d;
        bx = x;
        by = y;
      }
    }
  }
  let step = Math.max(maxX - minX, maxY - minY) / steps;
  for (let iter = 0; iter < 14; iter++) {
    let moved = false;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const x = bx + Math.cos(a) * step;
      const y = by + Math.sin(a) * step;
      if (!pointInRing(ring, x, y)) continue;
      nearestOnRing(ring, x, y, tmp);
      if (tmp.d > bd) {
        bd = tmp.d;
        bx = x;
        by = y;
        moved = true;
      }
    }
    if (!moved) step *= 0.5;
  }
  return { x: bx, y: by, d: Math.max(0, bd) };
}

// ---------------------------------------------------------------------------
// Inflation
// ---------------------------------------------------------------------------

function fallbackSphere(ring: readonly Pt[], colorHex: string): EditableMesh {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
  const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
  const r = Math.max(0.5, Number.isFinite(minX) ? Math.max(maxX - minX, maxY - minY) / 2 : 1);
  const unit = unitIcosphere(3);
  const positions = new Float32Array(unit.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = cx + unit.positions[i]! * r;
    positions[i + 1] = cy + unit.positions[i + 1]! * r;
    positions[i + 2] = unit.positions[i + 2]! * r;
  }
  const indices = unit.indices.slice();
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: fillUniformColors(positions.length / 3, colorHex),
    indices,
    bounds: computeMeshBounds(positions),
  };
}

/** Arc-length table of the profile curve (d, z) used to spread vertices evenly in 3D. */
function buildArcTable(dMax: number, height: number, gamma: number, steps: number): Float64Array {
  const cum = new Float64Array(steps + 1);
  let pd = 0;
  let pz = 0;
  for (let k = 1; k <= steps; k++) {
    const u = k / steps;
    const d = u * dMax;
    const z = height * Math.pow(Math.max(0, 2 * u - u * u), gamma);
    cum[k] = cum[k - 1]! + Math.hypot(d - pd, z - pz);
    pd = d;
    pz = z;
  }
  return cum;
}

/** Inverse of the arc table: the distance-from-rim whose arc length equals `arc`. */
function distanceForArc(cum: Float64Array, dMax: number, arc: number): number {
  const steps = cum.length - 1;
  if (arc <= 0) return 0;
  if (arc >= cum[steps]!) return dMax;
  let lo = 0;
  let hi = steps;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= arc) lo = mid;
    else hi = mid;
  }
  const span = cum[hi]! - cum[lo]!;
  const t = span > 1e-12 ? (arc - cum[lo]!) / span : 0;
  return ((lo + t) / steps) * dMax;
}

/**
 * Inflates `contour2D` (closed, any winding, in mm) into a watertight pillow mesh in the XY
 * plane centred on the contour, domes along ±Z.
 */
export function inflateContourToMesh(contour2D: Contour2D, options: InflateOptions): EditableMesh {
  const ring0 = normaliseRing(contour2D);
  if (ring0.length < 3 || Math.abs(signedArea(ring0)) < 1e-6) return fallbackSphere(ring0, options.colorHex);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring0) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const extent = Math.max(maxX - minX, maxY - minY);
  let spacing = Math.max(options.targetSpacing ?? extent / CELLS_ACROSS, extent / 90, 1e-3);

  // ---- 2D triangulation (retry finer when the contour is too small for the grid) ---------
  let ring: Pt[] = ring0;
  let grid = null as ReturnType<typeof triangulateContourGrid>;
  for (let attempt = 0; attempt < 4 && !grid; attempt++) {
    ring = resampleContour(ring0, spacing * 0.9);
    const candidate = ring.length >= 3 ? triangulateContourGrid(ring, spacing) : null;
    if (candidate && candidate.vertexCount > candidate.boundaryCount) grid = candidate;
    else spacing *= 0.5;
  }
  if (!grid) return fallbackSphere(ring0, options.colorHex);

  const B = grid.boundaryCount;
  const I = grid.vertexCount - B;
  const xy = grid.xy;

  // ---- Distances to the rim for interior vertices --------------------------------------
  const dist = new Float64Array(I);
  const qxs = new Float64Array(I);
  const qys = new Float64Array(I);
  const tmp: RingDistance = { d: 0, qx: 0, qy: 0 };
  let dMax = 0;
  for (let k = 0; k < I; k++) {
    nearestOnRing(ring, xy[(B + k) * 2]!, xy[(B + k) * 2 + 1]!, tmp);
    dist[k] = tmp.d;
    qxs[k] = tmp.qx;
    qys[k] = tmp.qy;
    if (tmp.d > dMax) dMax = tmp.d;
  }
  dMax = Math.max(dMax, deepestPoint(ring).d);
  if (dMax < 1e-6) return fallbackSphere(ring0, options.colorHex);

  // ---- Profile ------------------------------------------------------------------------------
  const gamma = profileGamma(options.roundness ?? 0.5);
  const ratio = options.thicknessRatio ?? 1;
  const heightFront = Math.max(1e-3, options.frontHeight ?? dMax * ratio);
  const heightBack = Math.max(1e-3, options.backHeight ?? heightFront);
  const arcTable = buildArcTable(dMax, Math.max(heightFront, heightBack), gamma, 48);
  const arcTotal = arcTable[arcTable.length - 1]!;

  const px = new Float64Array(I);
  const py = new Float64Array(I);
  const profile = new Float64Array(I);
  for (let k = 0; k < I; k++) {
    const x = xy[(B + k) * 2]!;
    const y = xy[(B + k) * 2 + 1]!;
    const d = dist[k]!;
    const u0 = Math.min(1, d / dMax);
    const dEven = distanceForArc(arcTable, dMax, u0 * arcTotal);
    const dNew = d + RIM_WARP * (dEven - d);
    if (d > 1e-9) {
      const move = (d - dNew) / d;
      px[k] = x + (qxs[k]! - x) * move;
      py[k] = y + (qys[k]! - y) * move;
    } else {
      px[k] = x;
      py[k] = y;
    }
    const u = Math.min(1, Math.max(0, dNew / dMax));
    profile[k] = Math.pow(Math.max(0, 2 * u - u * u), gamma);
  }

  // ---- Assemble front + back shells (boundary ring shared at z = 0) ---------------------------
  const vertexCount = B + 2 * I;
  const positions = new Float32Array(vertexCount * 3);
  for (let k = 0; k < B; k++) {
    positions[k * 3] = xy[k * 2]!;
    positions[k * 3 + 1] = xy[k * 2 + 1]!;
    positions[k * 3 + 2] = 0;
  }
  for (let k = 0; k < I; k++) {
    const f = (B + k) * 3;
    const b = (B + I + k) * 3;
    positions[f] = px[k]!;
    positions[f + 1] = py[k]!;
    positions[f + 2] = heightFront * profile[k]!;
    positions[b] = px[k]!;
    positions[b + 1] = py[k]!;
    positions[b + 2] = -heightBack * profile[k]!;
  }

  const front = grid.indices;
  const indices = new Uint32Array(front.length * 2);
  indices.set(front, 0);
  const backId = (v: number): number => (v < B ? v : v + I);
  for (let t = 0; t < front.length; t += 3) {
    indices[front.length + t] = backId(front[t]!);
    indices[front.length + t + 1] = backId(front[t + 2]!);
    indices[front.length + t + 2] = backId(front[t + 1]!);
  }

  relaxInterior(positions, indices, B, I);

  const normals = recomputeAllNormals(positions, indices);
  return {
    positions,
    normals,
    colors: fillUniformColors(vertexCount, options.colorHex),
    indices,
    bounds: computeMeshBounds(positions),
  };
}

/**
 * Tangential Laplacian relaxation of the interior shell vertices: evens triangle sizes without
 * pulling vertices off the surface (the normal component of every step is removed).
 */
function relaxInterior(positions: Float32Array, indices: Uint32Array, B: number, I: number): void {
  const vertexCount = B + 2 * I;
  const adjacency = buildMeshAdjacency(vertexCount, indices);
  const offsets = adjacency.vertNeighborsOffsets;
  const list = adjacency.vertNeighbors;
  const normals = new Float32Array(positions.length);
  const next = new Float32Array(positions.length);

  for (let pass = 0; pass < RELAX_PASSES; pass++) {
    recomputeAllNormals(positions, indices, normals);
    next.set(positions);
    for (let v = B; v < vertexCount; v++) {
      const start = offsets[v]!;
      const end = offsets[v + 1]!;
      const count = end - start;
      if (count === 0) continue;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let k = start; k < end; k++) {
        const w = list[k]! * 3;
        cx += positions[w]!;
        cy += positions[w + 1]!;
        cz += positions[w + 2]!;
      }
      const o = v * 3;
      let dx = cx / count - positions[o]!;
      let dy = cy / count - positions[o + 1]!;
      let dz = cz / count - positions[o + 2]!;
      const along = dx * normals[o]! + dy * normals[o + 1]! + dz * normals[o + 2]!;
      dx -= along * normals[o]!;
      dy -= along * normals[o + 1]!;
      dz -= along * normals[o + 2]!;
      next[o] = positions[o]! + dx * RELAX_LAMBDA;
      next[o + 1] = positions[o + 1]! + dy * RELAX_LAMBDA;
      next[o + 2] = positions[o + 2]! + dz * RELAX_LAMBDA;
    }
    positions.set(next);
  }
}
