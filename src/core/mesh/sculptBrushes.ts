// Direct mesh brush kernels: Pull / Push, Smooth, Grab, Crease and soft stroke-accumulating Paint,
// all operating IN PLACE on an `EditableMesh` (+ its adjacency and spatial grid). No worker, no
// remesh: a dab touches only the vertices under the brush and refreshes only their 1-ring.
// Every kernel records first-touch values in a `StrokeDeltaRecorder` so a stroke can be rolled back
// instantly. Brush radii are in the mesh's LOCAL units. Zero imports from three, react, or DOM APIs.

import { recomputeLocalNormals, type MeshAdjacency } from './adjacency';
import type { EditableMesh } from './editableMesh';
import type { StrokeDeltaRecorder } from './meshDelta';
import { querySphereVertices, updateMovedVertices, type SpatialGrid } from './spatialGrid';

export type V3 = readonly [number, number, number];
export type CreaseProfile = 'v' | 'u';

/**
 * Pull / Push displacement per dab, as a fraction of the brush radius at full kernel strength. Calibrated
 * with the controller's strength curve (`strength^1.5 × pressure curve`): a stroke stamps ~5 overlapping
 * dabs over each vertex (spacing 0.2 × radius, quartic falloff), so a default-strength medium-pressure
 * Pencil stroke builds a ~8 % of radius ridge, a firm press ~25 %, a full-strength firm press tops out at
 * ~0.8 radius (soft saturation below), and the lowest Strength with a feather touch stays far below 0.01 mm.
 */
const PULL_PUSH_GAIN = 0.35;
/** Soft ceiling of a single Pull / Push dab (fraction of the brush radius). */
const PULL_PUSH_SATURATION = 0.15;
/** At grazing silhouettes the displacement direction leans this far toward the camera. */
const GRAZING_CAMERA_BLEND = 0.15;
/** `dot(normal, camera)` below this counts as grazing. */
const GRAZING_DOT = 0.35;
/** Vertices facing away from the surface under the brush (the far side of a thin part) are skipped. */
const FACING_MIN_DOT = 0.05;
/** Taubin smoothing: shrink step, then the slightly stronger inflate step. */
const TAUBIN_LAMBDA = 0.45;
const TAUBIN_MU = -0.47;
/**
 * One Taubin pair only removes ~15 % of a spike, so a dab is boosted. Calibrated for the gentler
 * strength curve: a default finger stroke relaxes a bump by ~half per pass, the lowest Strength
 * barely moves anything, and only a firm high-strength press smooths decisively.
 */
const SMOOTH_GAIN = 3;
/** How much of a stroke's remaining coverage one full-strength dab fills in. */
const PAINT_BUILDUP = 0.6;

// ---------------------------------------------------------------------------
// Shared scratch (kernels never allocate per vertex)
// ---------------------------------------------------------------------------

const hitIds: number[] = [];
let scratchW = new Float32Array(2048);
let scratchP = new Float32Array(6144);

function ensureScratch(vertexCount: number): void {
  if (scratchW.length < vertexCount) scratchW = new Float32Array(Math.max(vertexCount, scratchW.length * 2));
  if (scratchP.length < vertexCount * 3) scratchP = new Float32Array(Math.max(vertexCount * 3, scratchP.length * 2));
}

/** Quartic falloff `(1 − u²)²`; 0 at and beyond the rim. */
export function quarticFalloff(u: number): number {
  if (u >= 1) return 0;
  const t = 1 - u * u;
  return t * t;
}

function normalise3(x: number, y: number, z: number, out: [number, number, number], fallback: V3): void {
  const l = Math.hypot(x, y, z);
  if (l > 1e-12) {
    out[0] = x / l;
    out[1] = y / l;
    out[2] = z / l;
  } else {
    out[0] = fallback[0];
    out[1] = fallback[1];
    out[2] = fallback[2];
  }
}

function growBounds(mesh: EditableMesh, x: number, y: number, z: number): void {
  const { min, max } = mesh.bounds;
  if (x < min[0]) min[0] = x;
  if (y < min[1]) min[1] = y;
  if (z < min[2]) min[2] = z;
  if (x > max[0]) max[0] = x;
  if (y > max[1]) max[1] = y;
  if (z > max[2]) max[2] = z;
}

/** After positions changed: 1-ring normals, spatial grid and (grown) bounds. */
function commitMoved(
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  grid: SpatialGrid,
  moved: ArrayLike<number> & Iterable<number>,
): void {
  const p = mesh.positions;
  for (let k = 0; k < moved.length; k++) {
    const v = moved[k]!;
    growBounds(mesh, p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!);
  }
  recomputeLocalNormals(p, mesh.indices, mesh.normals, adjacency, moved);
  updateMovedVertices(grid, p, mesh.indices, adjacency, moved);
}

/**
 * Weighted surface normal under a brush: `weights[k]` (quartic) per vertex in `ids`, restricted to
 * vertices facing the same way as the vertex nearest the centre (so a thin part's far side never
 * cancels or inherits the edit). Returns the number of vertices that survived the facing test.
 */
function gatherFacing(
  mesh: EditableMesh,
  ids: readonly number[],
  center: V3,
  radius: number,
  weightOf: (u: number) => number,
  outNormal: [number, number, number],
  outCentroid: [number, number, number],
): number {
  const p = mesh.positions;
  const nrm = mesh.normals;
  let nearest = -1;
  let nearestD2 = Infinity;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    const dx = p[v * 3]! - center[0];
    const dy = p[v * 3 + 1]! - center[1];
    const dz = p[v * 3 + 2]! - center[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < nearestD2) {
      nearestD2 = d2;
      nearest = v;
    }
  }
  if (nearest < 0) return 0;
  const rx = nrm[nearest * 3]!;
  const ry = nrm[nearest * 3 + 1]!;
  const rz = nrm[nearest * 3 + 2]!;

  let sx = 0;
  let sy = 0;
  let sz = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let wSum = 0;
  let kept = 0;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    const nx = nrm[v * 3]!;
    const ny = nrm[v * 3 + 1]!;
    const nz = nrm[v * 3 + 2]!;
    if (nx * rx + ny * ry + nz * rz < FACING_MIN_DOT) {
      scratchW[k] = 0;
      continue;
    }
    const dx = p[v * 3]! - center[0];
    const dy = p[v * 3 + 1]! - center[1];
    const dz = p[v * 3 + 2]! - center[2];
    const w = weightOf(Math.sqrt(dx * dx + dy * dy + dz * dz) / radius);
    scratchW[k] = w;
    if (w <= 0) continue;
    kept++;
    sx += nx * w;
    sy += ny * w;
    sz += nz * w;
    cx += p[v * 3]! * w;
    cy += p[v * 3 + 1]! * w;
    cz += p[v * 3 + 2]! * w;
    wSum += w;
  }
  if (kept === 0 || wSum <= 0) return 0;
  normalise3(sx, sy, sz, outNormal, [rx, ry, rz]);
  outCentroid[0] = cx / wSum;
  outCentroid[1] = cy / wSum;
  outCentroid[2] = cz / wSum;
  return kept;
}

/** Leans `n` up to 15 % toward the camera where the surface is seen edge-on. */
function blendGrazing(n: [number, number, number], cam: V3): void {
  const facing = n[0] * cam[0] + n[1] * cam[1] + n[2] * cam[2];
  const g = Math.max(0, Math.min(1, 1 - Math.abs(facing) / GRAZING_DOT));
  if (g <= 0) return;
  const side = facing >= 0 ? 1 : -1;
  const k = GRAZING_CAMERA_BLEND * g;
  normalise3(
    n[0] * (1 - k) + cam[0] * side * k,
    n[1] * (1 - k) + cam[1] * side * k,
    n[2] * (1 - k) + cam[2] * side * k,
    n,
    n,
  );
}

const _n: [number, number, number] = [0, 1, 0];
const _c: [number, number, number] = [0, 0, 0];

// ---------------------------------------------------------------------------
// Pull / Push
// ---------------------------------------------------------------------------

/**
 * One Pull (`sign = 1`) or Push (`sign = -1`) dab: moves the vertices under the brush along the
 * falloff-weighted surface normal. Pull also eases vertices toward the local mean plane so a drag
 * lays down a smooth clay strip instead of spikes. Returns the number of vertices moved.
 */
export function applyPullPushDab(
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  grid: SpatialGrid,
  centerLocal: V3,
  brushRadius: number,
  strength: number,
  sign: 1 | -1,
  cameraDirLocal: V3,
  recorder: StrokeDeltaRecorder,
): number {
  const ids = querySphereVertices(grid, mesh.positions, centerLocal, brushRadius, hitIds);
  if (ids.length === 0) return 0;
  ensureScratch(ids.length);
  const kept = gatherFacing(mesh, ids, centerLocal, brushRadius, quarticFalloff, _n, _c);
  if (kept === 0) return 0;
  blendGrazing(_n, cameraDirLocal);

  // Linear for gentle touches, softly saturating so a full-strength firm press tops out at ~0.15 radius
  // per dab (~0.8 radius per pass) instead of driving the clay through the model.
  const perDab = strength * PULL_PUSH_GAIN;
  const amount = sign * brushRadius * PULL_PUSH_SATURATION * Math.tanh(perDab / PULL_PUSH_SATURATION);
  const planar = sign > 0 ? 0.35 * strength : 0;
  const p = mesh.positions;
  let moved = 0;
  for (let k = 0; k < ids.length; k++) {
    const w = scratchW[k]!;
    if (w <= 0) continue;
    const v = ids[k]!;
    recorder.touch(mesh, v);
    let shift = amount * w;
    if (planar > 0) {
      // Height above the brush's mean plane: tall vertices are pressed back toward it.
      const h =
        (p[v * 3]! - _c[0]) * _n[0] + (p[v * 3 + 1]! - _c[1]) * _n[1] + (p[v * 3 + 2]! - _c[2]) * _n[2];
      shift -= h * planar * w * 0.5;
    }
    p[v * 3] = p[v * 3]! + _n[0] * shift;
    p[v * 3 + 1] = p[v * 3 + 1]! + _n[1] * shift;
    p[v * 3 + 2] = p[v * 3 + 2]! + _n[2] * shift;
    ids[moved++] = v; // compact the moved set in place
  }
  ids.length = moved;
  if (moved > 0) commitMoved(mesh, adjacency, grid, ids);
  return moved;
}

// ---------------------------------------------------------------------------
// Smooth
// ---------------------------------------------------------------------------

/**
 * One Smooth dab: two-pass Taubin relaxation (λ then μ, volume preserving) over the one-ring,
 * weighted by the brush falloff × strength. Works on any mesh - it is pure geometry.
 */
export function applySmoothDab(
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  grid: SpatialGrid,
  centerLocal: V3,
  brushRadius: number,
  strength: number,
  recorder: StrokeDeltaRecorder,
): number {
  const ids = querySphereVertices(grid, mesh.positions, centerLocal, brushRadius, hitIds);
  if (ids.length === 0) return 0;
  ensureScratch(ids.length);
  const p = mesh.positions;
  const offsets = adjacency.vertNeighborsOffsets;
  const list = adjacency.vertNeighbors;

  let count = 0;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    const dx = p[v * 3]! - centerLocal[0];
    const dy = p[v * 3 + 1]! - centerLocal[1];
    const dz = p[v * 3 + 2]! - centerLocal[2];
    const w = quarticFalloff(Math.sqrt(dx * dx + dy * dy + dz * dz) / brushRadius);
    if (w <= 0 || offsets[v + 1]! === offsets[v]!) continue;
    recorder.touch(mesh, v);
    ids[count] = v;
    scratchW[count] = Math.min(1, w * strength * SMOOTH_GAIN);
    count++;
  }
  ids.length = count;
  if (count === 0) return 0;

  for (const lambda of [TAUBIN_LAMBDA, TAUBIN_MU]) {
    // Compute every step from the pass-start positions, then apply (Jacobi style).
    for (let k = 0; k < count; k++) {
      const v = ids[k]!;
      const start = offsets[v]!;
      const end = offsets[v + 1]!;
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = start; j < end; j++) {
        const w = list[j]! * 3;
        ax += p[w]!;
        ay += p[w + 1]!;
        az += p[w + 2]!;
      }
      const n = end - start;
      const f = lambda * scratchW[k]!;
      scratchP[k * 3] = (ax / n - p[v * 3]!) * f;
      scratchP[k * 3 + 1] = (ay / n - p[v * 3 + 1]!) * f;
      scratchP[k * 3 + 2] = (az / n - p[v * 3 + 2]!) * f;
    }
    for (let k = 0; k < count; k++) {
      const v = ids[k]!;
      p[v * 3] = p[v * 3]! + scratchP[k * 3]!;
      p[v * 3 + 1] = p[v * 3 + 1]! + scratchP[k * 3 + 1]!;
      p[v * 3 + 2] = p[v * 3 + 2]! + scratchP[k * 3 + 2]!;
    }
  }
  commitMoved(mesh, adjacency, grid, ids);
  return count;
}

// ---------------------------------------------------------------------------
// Grab
// ---------------------------------------------------------------------------

/** Vertices captured at pointer-down with their start positions and smooth weights. */
export interface GrabSession {
  readonly indices: Uint32Array;
  /** 3 floats per captured vertex: the position at pointer-down. */
  readonly pos0: Float32Array;
  readonly weights: Float32Array;
  /** 0 = follows `deltaLocal`, 1 = follows `mirrorDeltaLocal` (the X-mirrored twin side). */
  readonly side: Uint8Array;
  readonly strength: number;
}

/**
 * Captures every vertex within `radiusLocal` of `hitLocal` (and of `mirroredHitLocal` when Mirror X
 * is on) with quartic weights. The set is fixed for the whole drag, so it never drops clay when the
 * pointer leaves the model.
 */
export function beginGrabSession(
  mesh: EditableMesh,
  grid: SpatialGrid,
  hitLocal: V3,
  radiusLocal: number,
  strength: number,
  mirroredHitLocal?: V3 | null,
): GrabSession {
  const p = mesh.positions;
  const best = new Map<number, { w: number; side: 0 | 1 }>();
  const gather = (center: V3, side: 0 | 1): void => {
    const ids = querySphereVertices(grid, p, center, radiusLocal, []);
    for (const v of ids) {
      const dx = p[v * 3]! - center[0];
      const dy = p[v * 3 + 1]! - center[1];
      const dz = p[v * 3 + 2]! - center[2];
      const w = quarticFalloff(Math.sqrt(dx * dx + dy * dy + dz * dz) / radiusLocal);
      if (w <= 0) continue;
      const prev = best.get(v);
      if (!prev || w > prev.w) best.set(v, { w, side });
    }
  };
  gather(hitLocal, 0);
  if (mirroredHitLocal) gather(mirroredHitLocal, 1);

  const n = best.size;
  const indices = new Uint32Array(n);
  const pos0 = new Float32Array(n * 3);
  const weights = new Float32Array(n);
  const side = new Uint8Array(n);
  let k = 0;
  for (const [v, info] of best) {
    indices[k] = v;
    pos0[k * 3] = p[v * 3]!;
    pos0[k * 3 + 1] = p[v * 3 + 1]!;
    pos0[k * 3 + 2] = p[v * 3 + 2]!;
    weights[k] = info.w;
    side[k] = info.side;
    k++;
  }
  return { indices, pos0, weights, side, strength };
}

/**
 * Sets `pos[v] = pos0[v] + delta · w · strength` for every captured vertex (absolute from the
 * drag start, so no drift). `delta` is the total camera-plane drag in mesh-local units.
 */
export function applyGrabDelta(
  session: GrabSession,
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  grid: SpatialGrid,
  deltaLocal: V3,
  mirrorDeltaLocal: V3 | null,
  recorder: StrokeDeltaRecorder,
): number {
  const p = mesh.positions;
  const { indices, pos0, weights, side, strength } = session;
  const md = mirrorDeltaLocal ?? deltaLocal;
  for (let k = 0; k < indices.length; k++) {
    const v = indices[k]!;
    recorder.touch(mesh, v);
    const d = side[k] === 1 ? md : deltaLocal;
    const f = weights[k]! * strength;
    p[v * 3] = pos0[k * 3]! + d[0] * f;
    p[v * 3 + 1] = pos0[k * 3 + 1]! + d[1] * f;
    p[v * 3 + 2] = pos0[k * 3 + 2]! + d[2] * f;
  }
  commitMoved(mesh, adjacency, grid, indices as unknown as ArrayLike<number> & Iterable<number>);
  return indices.length;
}

// ---------------------------------------------------------------------------
// Crease (groove)
// ---------------------------------------------------------------------------

/** V = sharp `(1 − u)²`, U = soft `½(1 + cos πu)`; 0 at u ≥ 1. */
export function creaseProfile(profile: CreaseProfile, u: number): number {
  if (u >= 1) return 0;
  if (profile === 'v') {
    const t = 1 - u;
    return t * t;
  }
  return 0.5 * (1 + Math.cos(Math.PI * u));
}

/**
 * One Crease dab along the segment `p0 → p1`: pinches vertices toward the line AND presses them in
 * along −normal with the chosen profile. `depth` is the full groove depth; each dab applies the
 * share of it that this segment covers, so overlapping dabs along a stroke sum to ≈ `depth`.
 */
export function applyCreaseDab(
  mesh: EditableMesh,
  adjacency: MeshAdjacency,
  grid: SpatialGrid,
  p0Local: V3,
  p1Local: V3,
  brushRadius: number,
  strength: number,
  depth: number,
  profile: CreaseProfile,
  cameraDirLocal: V3,
  recorder: StrokeDeltaRecorder,
): number {
  const sx = p1Local[0] - p0Local[0];
  const sy = p1Local[1] - p0Local[1];
  const sz = p1Local[2] - p0Local[2];
  const segLen = Math.hypot(sx, sy, sz);
  const mid: V3 = [
    (p0Local[0] + p1Local[0]) * 0.5,
    (p0Local[1] + p1Local[1]) * 0.5,
    (p0Local[2] + p1Local[2]) * 0.5,
  ];
  const ids = querySphereVertices(grid, mesh.positions, mid, brushRadius + segLen * 0.5, hitIds);
  if (ids.length === 0) return 0;
  ensureScratch(ids.length);

  const p = mesh.positions;
  const len2 = segLen * segLen;
  const stepFactor = segLen < 1e-6 ? 0.35 : Math.min(1, segLen / (2 * brushRadius));

  // Per-vertex distance to the segment → profile weight; reuse the facing logic via a closure.
  const weightOfVertex = (v: number): number => {
    const t = len2 > 1e-12
      ? Math.max(
          0,
          Math.min(
            1,
            ((p[v * 3]! - p0Local[0]) * sx + (p[v * 3 + 1]! - p0Local[1]) * sy + (p[v * 3 + 2]! - p0Local[2]) * sz) / len2,
          ),
        )
      : 0;
    const qx = p0Local[0] + sx * t;
    const qy = p0Local[1] + sy * t;
    const qz = p0Local[2] + sz * t;
    const d = Math.hypot(p[v * 3]! - qx, p[v * 3 + 1]! - qy, p[v * 3 + 2]! - qz);
    return creaseProfile(profile, d / brushRadius);
  };

  // Reference normal: the vertex nearest the segment midpoint.
  let nearest = -1;
  let nearestD2 = Infinity;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    const dx = p[v * 3]! - mid[0];
    const dy = p[v * 3 + 1]! - mid[1];
    const dz = p[v * 3 + 2]! - mid[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < nearestD2) {
      nearestD2 = d2;
      nearest = v;
    }
  }
  const nrm = mesh.normals;
  const rx = nrm[nearest * 3]!;
  const ry = nrm[nearest * 3 + 1]!;
  const rz = nrm[nearest * 3 + 2]!;

  let ax = 0;
  let ay = 0;
  let az = 0;
  let count = 0;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    if (nrm[v * 3]! * rx + nrm[v * 3 + 1]! * ry + nrm[v * 3 + 2]! * rz < FACING_MIN_DOT) {
      scratchW[k] = 0;
      continue;
    }
    const w = weightOfVertex(v);
    scratchW[k] = w;
    if (w <= 0) continue;
    ax += nrm[v * 3]! * w;
    ay += nrm[v * 3 + 1]! * w;
    az += nrm[v * 3 + 2]! * w;
    count++;
  }
  if (count === 0) return 0;
  normalise3(ax, ay, az, _n, [rx, ry, rz]);
  blendGrazing(_n, cameraDirLocal);

  const inward = depth * strength * stepFactor;
  const pinch = Math.min(0.5, 0.45 * strength) * stepFactor;
  let moved = 0;
  for (let k = 0; k < ids.length; k++) {
    const w = scratchW[k]!;
    if (w <= 0) continue;
    const v = ids[k]!;
    recorder.touch(mesh, v);
    const px = p[v * 3]!;
    const py = p[v * 3 + 1]!;
    const pz = p[v * 3 + 2]!;
    // Closest point on the segment, then its tangential offset (pinch toward the line).
    const t = len2 > 1e-12
      ? Math.max(0, Math.min(1, ((px - p0Local[0]) * sx + (py - p0Local[1]) * sy + (pz - p0Local[2]) * sz) / len2))
      : 0;
    let lx = p0Local[0] + sx * t - px;
    let ly = p0Local[1] + sy * t - py;
    let lz = p0Local[2] + sz * t - pz;
    const along = lx * _n[0] + ly * _n[1] + lz * _n[2];
    lx -= along * _n[0];
    ly -= along * _n[1];
    lz -= along * _n[2];
    p[v * 3] = px + lx * pinch * w - _n[0] * inward * w;
    p[v * 3 + 1] = py + ly * pinch * w - _n[1] * inward * w;
    p[v * 3 + 2] = pz + lz * pinch * w - _n[2] * inward * w;
    ids[moved++] = v;
  }
  ids.length = moved;
  if (moved > 0) commitMoved(mesh, adjacency, grid, ids);
  return moved;
}

// ---------------------------------------------------------------------------
// Paint
// ---------------------------------------------------------------------------

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const _init: [number, number, number] = [0, 0, 0];

/**
 * One Paint dab with natural stroke-alpha accumulation. `strokeAlphaMap` (one per stroke) holds
 * each vertex's coverage so far; a dab raises it by `(1 − prev) · dabAlpha · 0.6` up to `opacity`,
 * and the colour is `lerp(colour at stroke start, target, coverage)`. A drag therefore builds soft,
 * even coverage (no stamp blotches, no instant 100 %), and a new stroke glazes on top of the last.
 * `softness` 0 = crisp edge … 1 = broad airbrush feather. Returns vertices painted.
 */
export function applyPaintDab(
  mesh: EditableMesh,
  grid: SpatialGrid,
  centerLocal: V3,
  brushRadius: number,
  colorRgb: V3,
  opacity: number,
  softness: number,
  strokeAlphaMap: Map<number, number>,
  recorder: StrokeDeltaRecorder,
): number {
  const ids = querySphereVertices(grid, mesh.positions, centerLocal, brushRadius, hitIds);
  if (ids.length === 0) return 0;
  const p = mesh.positions;
  const nrm = mesh.normals;
  const colors = mesh.colors;
  const ceiling = Math.max(0, Math.min(1, opacity));
  const edge = (1 - Math.max(0, Math.min(1, softness))) * 0.9;

  let nearest = -1;
  let nearestD2 = Infinity;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    const dx = p[v * 3]! - centerLocal[0];
    const dy = p[v * 3 + 1]! - centerLocal[1];
    const dz = p[v * 3 + 2]! - centerLocal[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < nearestD2) {
      nearestD2 = d2;
      nearest = v;
    }
  }
  const rx = nrm[nearest * 3]!;
  const ry = nrm[nearest * 3 + 1]!;
  const rz = nrm[nearest * 3 + 2]!;

  let painted = 0;
  for (let k = 0; k < ids.length; k++) {
    const v = ids[k]!;
    if (nrm[v * 3]! * rx + nrm[v * 3 + 1]! * ry + nrm[v * 3 + 2]! * rz < FACING_MIN_DOT) continue;
    const dx = p[v * 3]! - centerLocal[0];
    const dy = p[v * 3 + 1]! - centerLocal[1];
    const dz = p[v * 3 + 2]! - centerLocal[2];
    const u = Math.sqrt(dx * dx + dy * dy + dz * dz) / brushRadius;
    if (u >= 1) continue;
    const falloff = 1 - smoothstep(edge, 1, u);
    const dabAlpha = falloff * ceiling;
    if (dabAlpha <= 1e-4) continue;

    recorder.touch(mesh, v);
    const prev = strokeAlphaMap.get(v) ?? 0;
    const next = Math.min(ceiling, prev + (1 - prev) * dabAlpha * PAINT_BUILDUP);
    if (next <= prev) continue;
    strokeAlphaMap.set(v, next);
    recorder.initialOf(v, _init);
    colors[v * 3] = _init[0] + (colorRgb[0] - _init[0]) * next;
    colors[v * 3 + 1] = _init[1] + (colorRgb[1] - _init[1]) * next;
    colors[v * 3 + 2] = _init[2] + (colorRgb[2] - _init[2]) * next;
    painted++;
  }
  return painted;
}

// ---------------------------------------------------------------------------
// Stroke sub-stepping
// ---------------------------------------------------------------------------

/**
 * Points to dab when the brush moves `p0 → p1`: evenly spaced no further apart than `spacing`
 * (0.20 × radius), ending exactly on `p1`, `p0` itself excluded (it was already dabbed). Fast Pencil
 * drags are therefore continuous lines, never disconnected taps. `maxSteps` bounds absurd jumps.
 */
export function interpolateStrokeSteps(p0: V3, p1: V3, spacing: number, maxSteps: number = 12): Array<[number, number, number]> {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  const d = Math.hypot(dx, dy, dz);
  if (!(d > 1e-6)) return [];
  if (!(spacing > 0)) return [[p1[0], p1[1], p1[2]]];
  const n = Math.min(Math.max(1, maxSteps), Math.max(1, Math.ceil(d / spacing)));
  const out: Array<[number, number, number]> = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push([p0[0] + dx * t, p0[1] + dy * t, p0[2] + dz * t]);
  }
  return out;
}
