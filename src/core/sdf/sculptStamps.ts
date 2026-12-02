// Brush stamps for the sculpt displacement field (Pull / Push / Smooth / Grab).
// Every stamp is pure: it returns a NEW field built with copy-on-write bricks, so only bricks
// under the brush are cloned and every other brick keeps its exact Float32Array reference.
// Zero imports from three, react, or DOM APIs. Sign convention: see sculptTypes.ts.

import type { Vec3 } from '../geometry/transforms';
import { aabbFromCentre, unionAABB, type AABB } from './aabb';
import { BrickEditor, clampDisplacement } from './sculptBricks';
import type { SculptEditResult, SculptFieldData } from './sculptTypes';

/** Millimetres of displacement per unit of (strength × radius) at the brush centre. */
const BUILD_GAIN = 0.28;
/** Fraction of the way each Smooth stamp relaxes a node toward its 6-neighbour mean. */
const SMOOTH_GAIN = 0.65;
/** Grab dipole amplitude multiplier (turns the dipole peak into ~0.7× the drag distance). */
const GRAB_GAIN = 2.5;
/** A single Grab step never drags further than this fraction of the brush radius. */
const MAX_GRAB_STEP_FRACTION = 0.75;
const AXIS_EPSILON = 1e-6;

interface NodeBox {
  readonly i0: number;
  readonly i1: number;
  readonly j0: number;
  readonly j1: number;
  readonly k0: number;
  readonly k1: number;
}

function nodeBox(c: Vec3, radius: number, voxel: number): NodeBox {
  return {
    i0: Math.ceil((c[0] - radius) / voxel),
    i1: Math.floor((c[0] + radius) / voxel),
    j0: Math.ceil((c[1] - radius) / voxel),
    j1: Math.floor((c[1] + radius) / voxel),
    k0: Math.ceil((c[2] - radius) / voxel),
    k1: Math.floor((c[2] + radius) / voxel),
  };
}

function inBox(b: NodeBox, i: number, j: number, k: number): boolean {
  return i >= b.i0 && i <= b.i1 && j >= b.j0 && j <= b.j1 && k >= b.k0 && k <= b.k1;
}

/** The stamp centre plus its X mirror (omitted when the centre sits on the symmetry plane). */
function stampCentres(centre: Vec3, mirrorX: boolean): Vec3[] {
  if (mirrorX && Math.abs(centre[0]) > AXIS_EPSILON) {
    return [centre, [-centre[0], centre[1], centre[2]]];
  }
  return [centre];
}

function stampDirtyBounds(centres: readonly Vec3[], radius: number, voxel: number): AABB {
  // +1 lattice step: trilinear sampling reaches one node beyond the last written node.
  let box = aabbFromCentre(centres[0] ?? [0, 0, 0], radius + voxel);
  for (let n = 1; n < centres.length; n++) {
    const c = centres[n];
    if (c) box = unionAABB(box, aabbFromCentre(c, radius + voxel));
  }
  return box;
}

/**
 * Visits each lattice node covered by ANY of the brush spheres exactly once, passing the largest
 * quartic falloff `(1 - u²)²` over the centres (so mirrored stamps near the axis never double up).
 */
function visitBrushNodes(
  centres: readonly Vec3[],
  radius: number,
  voxel: number,
  visit: (i: number, j: number, k: number, falloff: number) => void,
): void {
  const boxes = centres.map((c) => nodeBox(c, radius, voxel));
  const invR2 = 1 / (radius * radius);
  for (let c = 0; c < centres.length; c++) {
    const box = boxes[c];
    if (!box) continue;
    for (let k = box.k0; k <= box.k1; k++) {
      for (let j = box.j0; j <= box.j1; j++) {
        for (let i = box.i0; i <= box.i1; i++) {
          let skip = false;
          for (let p = 0; p < c; p++) {
            const prev = boxes[p];
            if (prev && inBox(prev, i, j, k)) {
              skip = true;
              break;
            }
          }
          if (skip) continue;
          let falloff = 0;
          for (let n = 0; n < centres.length; n++) {
            const ctr = centres[n];
            if (!ctr) continue;
            const dx = i * voxel - ctr[0];
            const dy = j * voxel - ctr[1];
            const dz = k * voxel - ctr[2];
            const u2 = (dx * dx + dy * dy + dz * dz) * invR2;
            if (u2 < 1) {
              const f = (1 - u2) * (1 - u2);
              if (f > falloff) falloff = f;
            }
          }
          if (falloff > 0) visit(i, j, k, falloff);
        }
      }
    }
  }
}

function isUsable(radius: number, strength: number): boolean {
  return Number.isFinite(radius) && Number.isFinite(strength) && radius > 0 && strength > 0;
}

function noEdit(field: SculptFieldData, centre: Vec3, radius: number): SculptEditResult {
  return { field, dirtyBounds: aabbFromCentre(centre, Math.max(0, radius) + field.voxelSize) };
}

/** Adds `sign × strength × radius × 0.28 × falloff` at each node (sign −1 = Pull, +1 = Push). */
function applyRadial(
  field: SculptFieldData,
  centre: Vec3,
  radius: number,
  strength: number,
  mirrorX: boolean,
  sign: -1 | 1,
): SculptEditResult {
  if (!isUsable(radius, strength)) return noEdit(field, centre, radius);
  const v = field.voxelSize;
  const centres = stampCentres(centre, mirrorX);
  const editor = new BrickEditor(field);
  const amplitude = sign * strength * radius * BUILD_GAIN;
  visitBrushNodes(centres, radius, v, (i, j, k, falloff) => {
    editor.add(i, j, k, amplitude * falloff);
  });
  return { field: editor.finish(), dirtyBounds: stampDirtyBounds(centres, radius, v) };
}

/** Pull / Inflate: clay grows OUTWARD (negative SDF delta) with a smooth quartic falloff. */
export function applyPullStamp(
  field: SculptFieldData,
  center: Vec3,
  radius: number,
  strength: number,
  mirrorX: boolean,
): SculptEditResult {
  return applyRadial(field, center, radius, strength, mirrorX, -1);
}

/** Push / Carve: clay is pressed INWARD (positive SDF delta) with a smooth quartic falloff. */
export function applyPushStamp(
  field: SculptFieldData,
  center: Vec3,
  radius: number,
  strength: number,
  mirrorX: boolean,
): SculptEditResult {
  return applyRadial(field, center, radius, strength, mirrorX, 1);
}

/**
 * Smooth: relaxes the stored displacement toward the mean of its 6 lattice neighbours
 * (weight `strength × falloff × 0.65`). Reads come from the pre-stamp snapshot so the result does
 * not depend on traversal order.
 */
export function applySmoothStamp(
  field: SculptFieldData,
  center: Vec3,
  radius: number,
  strength: number,
  mirrorX: boolean,
): SculptEditResult {
  if (!isUsable(radius, strength)) return noEdit(field, center, radius);
  const v = field.voxelSize;
  const centres = stampCentres(center, mirrorX);
  const editor = new BrickEditor(field);
  visitBrushNodes(centres, radius, v, (i, j, k, falloff) => {
    const old = editor.readSource(i, j, k);
    const mean =
      (editor.readSource(i - 1, j, k) +
        editor.readSource(i + 1, j, k) +
        editor.readSource(i, j - 1, k) +
        editor.readSource(i, j + 1, k) +
        editor.readSource(i, j, k - 1) +
        editor.readSource(i, j, k + 1)) /
      6;
    const weight = Math.min(1, strength * falloff * SMOOTH_GAIN);
    const next = old + (mean - old) * weight;
    if (next !== old) editor.set(i, j, k, next);
  });
  return { field: editor.finish(), dirtyBounds: stampDirtyBounds(centres, radius, v) };
}

/**
 * Grab: drags a soft sphere of clay from `from` toward `to`. Implemented as a dipole delta
 * `-gain × strength × |move| × (offset·moveDir / r) × falloff`: negative (clay grows) ahead of the
 * drag, positive (clay is removed) behind it, which advects a local bulge along the move.
 * The step length is capped at 0.75 × radius and every node is clamped to ±MAX so rapid drags
 * stay stable. With `mirrorX` both endpoints are reflected across X = 0.
 */
export function applyGrabStamp(
  field: SculptFieldData,
  from: Vec3,
  to: Vec3,
  radius: number,
  strength: number,
  mirrorX: boolean,
): SculptEditResult {
  if (!isUsable(radius, strength)) return noEdit(field, from, radius);
  const v = field.voxelSize;

  const onAxis = Math.abs(from[0]) <= AXIS_EPSILON;
  // A drag that starts ON the symmetry plane can only move symmetrically in Y/Z, so drop X.
  const moveX = mirrorX && onAxis ? 0 : to[0] - from[0];
  const move: Vec3 = [moveX, to[1] - from[1], to[2] - from[2]];
  const rawLen = Math.hypot(move[0], move[1], move[2]);
  if (!Number.isFinite(rawLen) || rawLen < 1e-6) return noEdit(field, from, radius);

  const moveLen = Math.min(rawLen, radius * MAX_GRAB_STEP_FRACTION);
  const dir: Vec3 = [move[0] / rawLen, move[1] / rawLen, move[2] / rawLen];
  const dirs: Vec3[] = [dir];
  const centres = stampCentres(from, mirrorX);
  if (centres.length > 1) dirs.push([-dir[0], dir[1], dir[2]]);

  const editor = new BrickEditor(field);
  const invR = 1 / radius;
  const invR2 = invR * invR;
  const amplitude = GRAB_GAIN * strength * moveLen;

  // Each mirrored dipole is its own drag, so evaluate them independently (they sum, symmetrically).
  const boxes = centres.map((c) => nodeBox(c, radius, v));

  for (let c = 0; c < centres.length; c++) {
    const box = boxes[c];
    const ctr = centres[c];
    const d = dirs[c];
    if (!box || !ctr || !d) continue;
    for (let k = box.k0; k <= box.k1; k++) {
      for (let j = box.j0; j <= box.j1; j++) {
        for (let i = box.i0; i <= box.i1; i++) {
          const ox = i * v - ctr[0];
          const oy = j * v - ctr[1];
          const oz = k * v - ctr[2];
          const u2 = (ox * ox + oy * oy + oz * oz) * invR2;
          if (u2 >= 1) continue;
          const w = (1 - u2) * (1 - u2);
          const along = (ox * d[0] + oy * d[1] + oz * d[2]) * invR;
          editor.add(i, j, k, clampDisplacement(-amplitude * along * w));
        }
      }
    }
  }

  return { field: editor.finish(), dirtyBounds: stampDirtyBounds(centres, radius, v) };
}
