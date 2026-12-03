// Fast, watertight, plump-by-default mesh generators for every ClayPen shape kind.
// Extents follow the SDF silhouette (so exports / print stay in step with the live mesh);
// every shape is a closed 2-manifold built in a few milliseconds.
// Zero imports from three, react, or DOM APIs.

import { rgbToHex, type Rgb } from '../geometry/colour';
import { sampleShapeContour, silhouetteLevel } from '../sdf/contour';
import { pupilWeight, resolveEyeGeometry } from '../sdf/eyes';
import { limbRadii } from '../sdf/limb';
import { evaluateShape2D, resolveSideProfile } from '../sdf/primitives';
import { sampleSmileArc, smileRadius } from '../sdf/smile';
import type { ShapeKind, ShapeParams } from '../sdf/types';
import {
  computeMeshBounds,
  fillUniformColors,
  recomputeAllNormals,
  type EditableMesh,
} from './editableMesh';
import { unitIcosphere } from './icosphere';
import { inflateContourToMesh } from './inflate2d';
import { buildTubeEditableMesh } from './tubeMesh';

/** Shape kinds this module can generate (imported / sculpted meshes come from the asset store). */
export type ProceduralKind = Exclude<ShapeKind, 'importedMesh' | 'sculptedMesh'>;

const ICOSPHERE_SUBDIV = 4;
const EYE_SUBDIV = 3;
const BOX_DIVISIONS = 12;
const LATHE_SEGMENTS = 40;
const LATHE_ROWS = 36;
const LIMB_RADIAL = 14;
const SMILE_RADIAL = 10;
const MIN_BEVEL_MM = 0.1;

function finish(positions: Float32Array, indices: Uint32Array, colors: Float32Array): EditableMesh {
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors,
    indices,
    bounds: computeMeshBounds(positions),
  };
}

/** Packs an sRGB triple into the `#rrggbb` the mesh core takes. */
export function colourHex(rgb: Rgb): string {
  return rgbToHex(rgb);
}

// ---------------------------------------------------------------------------
// Ellipsoids (circle, plus the building block for eyes)
// ---------------------------------------------------------------------------

/** Icosphere scaled to semi-axes (rx, ry) and per-hemisphere depths (rzFront for z ≥ 0, rzBack). */
export function buildEllipsoidMesh(
  rx: number,
  ry: number,
  rzFront: number,
  rzBack: number,
  colorHex: string,
  subdiv: number = ICOSPHERE_SUBDIV,
): EditableMesh {
  const unit = unitIcosphere(subdiv);
  const positions = new Float32Array(unit.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const z = unit.positions[i + 2]!;
    positions[i] = unit.positions[i]! * rx;
    positions[i + 1] = unit.positions[i + 1]! * ry;
    positions[i + 2] = z * (z >= 0 ? rzFront : rzBack);
  }
  return finish(positions, unit.indices.slice(), fillUniformColors(positions.length / 3, colorHex));
}

// ---------------------------------------------------------------------------
// Rounded box (spherified cube lattice)
// ---------------------------------------------------------------------------

/**
 * Closed rounded box with half extents (ex, ey, ezFront/ezBack) and edge radius `rr`. A
 * (N+1)³ cube lattice surface is pushed onto the rounded box: flat faces stay flat, edges and
 * corners become true spherical arcs. Denser near the edges where the curvature lives.
 */
export function buildRoundedBoxMesh(
  ex: number,
  ey: number,
  ezFront: number,
  ezBack: number,
  rr: number,
  colorHex: string,
  divisions: number = BOX_DIVISIONS,
): EditableMesh {
  const N = Math.max(2, Math.floor(divisions));
  const ez = (ezFront + ezBack) * 0.5;
  const zShift = (ezFront - ezBack) * 0.5;
  const radius = Math.max(1e-3, Math.min(rr, Math.min(ex, ey, ez) * 0.98));
  const core: [number, number, number] = [ex - radius, ey - radius, ez - radius];
  const half: [number, number, number] = [ex, ey, ez];

  const lattice = new Int32Array((N + 1) ** 3).fill(-1);
  const positions: number[] = [];
  const warp = (i: number): number => Math.sin(((2 * i) / N - 1) * (Math.PI / 2));

  const vertexAt = (i: number, j: number, k: number): number => {
    const key = i + (N + 1) * (j + (N + 1) * k);
    const hit = lattice[key]!;
    if (hit >= 0) return hit;
    const p: [number, number, number] = [warp(i) * half[0], warp(j) * half[1], warp(k) * half[2]];
    const q0 = Math.max(-core[0], Math.min(core[0], p[0]));
    const q1 = Math.max(-core[1], Math.min(core[1], p[1]));
    const q2 = Math.max(-core[2], Math.min(core[2], p[2]));
    const nx = p[0] - q0;
    const ny = p[1] - q1;
    const nz = p[2] - q2;
    const l = Math.hypot(nx, ny, nz);
    const s = l > 1e-12 ? radius / l : 0;
    positions.push(q0 + nx * s, q1 + ny * s, q2 + nz * s + zShift);
    const id = positions.length / 3 - 1;
    lattice[key] = id;
    return id;
  };

  const tris: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const uAxis = (axis + 1) % 3;
    const vAxis = (axis + 2) % 3;
    for (let side = 0; side < 2; side++) {
      const fixed = side === 0 ? 0 : N;
      for (let a = 0; a < N; a++) {
        for (let b = 0; b < N; b++) {
          const at = (du: number, dv: number): number => {
            const c: [number, number, number] = [0, 0, 0];
            c[axis] = fixed;
            c[uAxis] = a + du;
            c[vAxis] = b + dv;
            return vertexAt(c[0], c[1], c[2]);
          };
          const v00 = at(0, 0);
          const v10 = at(1, 0);
          const v11 = at(1, 1);
          const v01 = at(0, 1);
          if (side === 1) tris.push(v00, v10, v11, v00, v11, v01);
          else tris.push(v00, v11, v10, v00, v01, v11);
        }
      }
    }
  }
  const pos = Float32Array.from(positions);
  return finish(pos, Uint32Array.from(tris), fillUniformColors(pos.length / 3, colorHex));
}

// ---------------------------------------------------------------------------
// Lathe (egg, drop, capsule): welded poles, round-ish cross-section
// ---------------------------------------------------------------------------

interface LatheRow {
  /** Position along the revolution axis. */
  t: number;
  /** Radius around the axis (0 on poles). */
  r: number;
}

/**
 * Surface of revolution about the Y axis; cross-sections are ellipses (X radius `r`, Z radius
 * `r·zScale`). First and last row must be poles (r ≈ 0): they weld into single vertices.
 */
export function buildLatheMesh(rows: readonly LatheRow[], zScale: number, colorHex: string, segments = LATHE_SEGMENTS): EditableMesh {
  const S = Math.max(6, segments);
  const positions: number[] = [];
  const starts: Array<{ start: number; single: boolean }> = [];
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k]!;
    const pole = k === 0 || k === rows.length - 1 || row.r < 1e-6;
    if (pole) {
      positions.push(0, row.t, 0);
      starts.push({ start: positions.length / 3 - 1, single: true });
    } else {
      const start = positions.length / 3;
      for (let j = 0; j < S; j++) {
        const a = (j / S) * Math.PI * 2;
        positions.push(row.r * Math.cos(a), row.t, row.r * Math.sin(a) * zScale);
      }
      starts.push({ start, single: false });
    }
  }
  const tris: number[] = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    const A = starts[k]!;
    const B = starts[k + 1]!;
    for (let j = 0; j < S; j++) {
      const j1 = (j + 1) % S;
      if (A.single && B.single) continue;
      if (A.single) tris.push(A.start, B.start + j, B.start + j1);
      else if (B.single) tris.push(A.start + j, B.start, A.start + j1);
      else tris.push(A.start + j, B.start + j, A.start + j1, A.start + j1, B.start + j, B.start + j1);
    }
  }
  const pos = Float32Array.from(positions);
  return finish(pos, Uint32Array.from(tris), fillUniformColors(pos.length / 3, colorHex));
}

/** Rotates a Y-axis lathe so its axis lies along X (proper rotation, orientation preserved). */
function rotateAxisToX(mesh: EditableMesh): EditableMesh {
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!;
    const y = p[i + 1]!;
    p[i] = y;
    p[i + 1] = -x;
  }
  mesh.normals = recomputeAllNormals(p, mesh.indices);
  mesh.bounds = computeMeshBounds(p);
  return mesh;
}

/** Cosine-clustered 0..1 sample (dense at both poles). */
function clustered(k: number, n: number): number {
  return (1 - Math.cos((Math.PI * k) / n)) / 2;
}

/** Vertical extent of a 2D field's `level` contour along x = 0. */
function axisExtent(sdf: (x: number, y: number) => number, level: number, dir: 1 | -1, step: number): number {
  let inside = 0;
  let outside = step * dir;
  for (let i = 0; i < 48 && sdf(0, outside) <= level; i++) {
    inside = outside;
    outside += step * dir * 1.6;
  }
  for (let i = 0; i < 26; i++) {
    const mid = (inside + outside) * 0.5;
    if (sdf(0, mid) <= level) inside = mid;
    else outside = mid;
  }
  return inside;
}

/** Half-width of the 2D field's `level` contour at height `y` (bisection along +x). */
function rowHalfWidth(sdf: (x: number, y: number) => number, level: number, y: number, reach: number): number {
  if (sdf(0, y) > level) return 0;
  let lo = 0;
  let hi = reach;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (sdf(mid, y) <= level) lo = mid;
    else hi = mid;
  }
  return lo;
}

function buildSdfLathe(
  shape: 'egg' | 'drop',
  params: ShapeParams,
  zRadius: number,
  colorHex: string,
): EditableMesh {
  const sdf = (x: number, y: number): number => evaluateShape2D(shape, x, y, params);
  const level = silhouetteLevel(shape, params);
  const h = params.height ?? params.radius;
  const reach = (params.radius + h) * 1.5 + params.roundness + 3;
  const step = Math.max(params.radius, h, 1) * 0.25;
  const yTop = axisExtent(sdf, level, 1, step);
  const yBot = axisExtent(sdf, level, -1, step);
  if (yTop - yBot < 1e-3) {
    // Degenerate parameters: fall back to a plain sphere so the part still renders.
    const r = Math.max(params.radius + Math.max(0, params.roundness), 0.5);
    return buildEllipsoidMesh(r, r, zRadius, zRadius, colorHex);
  }

  const rows: LatheRow[] = [{ t: yBot, r: 0 }];
  let widest = 0;
  for (let k = 1; k < LATHE_ROWS; k++) {
    const y = yBot + (yTop - yBot) * clustered(k, LATHE_ROWS);
    const r = rowHalfWidth(sdf, level, y, reach);
    widest = Math.max(widest, r);
    rows.push({ t: y, r });
  }
  rows.push({ t: yTop, r: 0 });
  return buildLatheMesh(rows, widest > 1e-6 ? zRadius / widest : 1, colorHex);
}

function buildCapsuleMesh(params: ShapeParams, zRadius: number, colorHex: string): EditableMesh {
  const bevel = Math.max(0, params.roundness);
  const ry = params.radius + bevel;
  const halfLen = Math.max(0, params.height ?? params.radius);
  const rows: LatheRow[] = [];
  const K = 8;
  for (let k = 0; k <= K; k++) {
    const phi = (Math.PI / 2) * (1 - k / K); // pole → equator
    rows.push({ t: -halfLen - ry * Math.sin(phi), r: k === 0 ? 0 : ry * Math.cos(phi) });
  }
  const mids = Math.min(10, Math.max(0, Math.ceil((2 * halfLen) / Math.max(ry, 0.5)) - 1));
  for (let m = 1; m <= mids; m++) rows.push({ t: -halfLen + (2 * halfLen * m) / (mids + 1), r: ry });
  for (let k = K; k >= 0; k--) {
    if (k === K && halfLen < 1e-6) continue; // zero-length body: the two equators coincide
    const phi = (Math.PI / 2) * (1 - k / K);
    rows.push({ t: halfLen + ry * Math.sin(phi), r: k === 0 ? 0 : ry * Math.cos(phi) });
  }
  return rotateAxisToX(buildLatheMesh(rows, ry > 1e-6 ? zRadius / ry : 1, colorHex));
}

// ---------------------------------------------------------------------------
// Eyes
// ---------------------------------------------------------------------------

function buildEyesMesh(params: ShapeParams, colour: Rgb): EditableMesh {
  const g = resolveEyeGeometry(params);
  const unit = unitIcosphere(EYE_SUBDIV);
  const per = unit.positions.length / 3;
  const positions = new Float32Array(unit.positions.length * 2);
  const colors = new Float32Array(unit.positions.length * 2);
  const indices = new Uint32Array(unit.indices.length * 2);
  indices.set(unit.indices, 0);
  for (let i = 0; i < unit.indices.length; i++) indices[unit.indices.length + i] = unit.indices[i]! + per;

  for (let eye = 0; eye < 2; eye++) {
    const cx = (eye === 0 ? -1 : 1) * g.spacing * 0.5;
    for (let v = 0; v < per; v++) {
      const o = (eye * per + v) * 3;
      const x = cx + unit.positions[v * 3]! * g.radius;
      const y = unit.positions[v * 3 + 1]! * g.radius;
      const z = g.centreZ + unit.positions[v * 3 + 2]! * g.depth;
      positions[o] = x;
      positions[o + 1] = y;
      positions[o + 2] = z;
      const w = pupilWeight(params, x, y, z);
      const pupil = params.pupilColour;
      colors[o] = pupil ? colour[0] + (pupil[0] - colour[0]) * w : colour[0];
      colors[o + 1] = pupil ? colour[1] + (pupil[1] - colour[1]) * w : colour[1];
      colors[o + 2] = pupil ? colour[2] + (pupil[2] - colour[2]) * w : colour[2];
    }
  }
  return finish(positions, indices, colors);
}

// ---------------------------------------------------------------------------
// Contour pillows (freehand, star, heart, triangle, moon)
// ---------------------------------------------------------------------------

function buildInflatedMesh(shape: ProceduralKind, params: ShapeParams, colorHex: string): EditableMesh {
  const profile = resolveSideProfile(params);
  const bevel = Math.max(0, params.roundness);
  const contour =
    shape === 'freehand' ? (params.contour ?? []) : sampleShapeContour(shape, params);
  // Parametric silhouettes already include the bevel offset; the dome reaches at least bevel + ε.
  const floor = shape === 'freehand' ? MIN_BEVEL_MM : bevel + MIN_BEVEL_MM;
  const front = Math.max(profile.front, floor);
  const back = Math.max(profile.back, floor);
  const mean = (front + back) * 0.5;
  // Roundness (mm) → 0..0.5 profile roundness: bevel ≥ dome height gives the exact sphere profile.
  const round01 = 0.5 * Math.max(0, Math.min(1, bevel / Math.max(mean, 1e-3)));
  return inflateContourToMesh(contour, {
    colorHex,
    roundness: round01,
    frontHeight: front,
    backHeight: back,
  });
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Compiles a procedural shape to a watertight `EditableMesh` in the part's local space.
 * Returns `null` for kinds that come from the asset store (`importedMesh`, `sculptedMesh`).
 */
export function buildProceduralMesh(
  shape: ShapeKind,
  params: ShapeParams,
  colour: Rgb,
): EditableMesh | null {
  const hex = colourHex(colour);
  const bevel = Math.max(0, params.roundness);
  const profile = resolveSideProfile(params);
  const zFront = Math.max(bevel + MIN_BEVEL_MM, profile.front);
  const zBack = Math.max(bevel + MIN_BEVEL_MM, profile.back);

  switch (shape) {
    case 'circle': {
      const r = params.radius + bevel;
      return buildEllipsoidMesh(r, r, zFront, zBack, hex);
    }
    case 'roundedBox': {
      const ex = params.radius;
      const ey = params.height ?? params.radius;
      const ezF = Math.max(profile.front, MIN_BEVEL_MM);
      const ezB = Math.max(profile.back, MIN_BEVEL_MM);
      const smallest = Math.min(ex, ey, (ezF + ezB) * 0.5);
      const rr = Math.max(bevel, smallest * 0.12, 0.4);
      return buildRoundedBoxMesh(ex, ey, ezF, ezB, rr, hex);
    }
    case 'egg':
    case 'drop':
      return buildSdfLathe(shape, params, (zFront + zBack) * 0.5, hex);
    case 'capsule':
      return buildCapsuleMesh(params, (zFront + zBack) * 0.5, hex);
    case 'freehand':
    case 'star':
    case 'heart':
    case 'triangle':
    case 'moon':
      return buildInflatedMesh(shape, params, hex);
    case 'limb': {
      const { r0, r1 } = limbRadii(params);
      return buildTubeEditableMesh(params.spine ?? [], r0, r1, LIMB_RADIAL, hex, false, {
        flatCaps: params.roundCaps === false,
      });
    }
    case 'pipe': {
      const r = Math.max(0.05, params.pipeRadius ?? params.radius);
      const end = Math.max(0.05, params.pipeEndRadius ?? r);
      return buildTubeEditableMesh(params.pipePoints ?? [], r, end, LIMB_RADIAL, hex, params.pipeClosed === true);
    }
    case 'eyes':
      return buildEyesMesh(params, colour);
    case 'smile': {
      const r = smileRadius(params);
      return buildTubeEditableMesh(sampleSmileArc(params), r, r, SMILE_RADIAL, hex);
    }
    case 'importedMesh':
    case 'sculptedMesh':
      return null;
  }
}
