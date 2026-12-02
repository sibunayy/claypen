// Sparse chunked sculpt displacement field: sampling, bounds and worker (de)serialization.
// Zero imports from three, react, or DOM APIs.
//
// SIGN CONVENTION:  f_total(p) = f_base(p) + sampleSculptField(field, p)
//   negative delta  => Pull / Inflate  (surface moves OUTWARD)
//   positive delta  => Push / Carve    (surface moves INWARD)
//
// Storage: 8³ Float32Array bricks on a 2 mm lattice, allocated only where sculpted, plus compact
// analytical groove polylines. Stamps live in sculptStamps.ts and are copy-on-write so undo
// history shares every untouched brick by reference.

import { unionAABB, type AABB } from './aabb';
import { sampleGrooves } from './groove';
import { lookupBrick, nodeIndexInBrick, readNode } from './sculptBricks';
import {
  SCULPT_BRICK_SIZE,
  type SculptFieldData,
  type SerializedSculptField,
} from './sculptTypes';

export * from './sculptTypes';
export { addOrUpdateGroove, computeGrooveBounds, grooveDelta, sampleGrooves } from './groove';
export {
  applyGrabStamp,
  applyPullStamp,
  applyPushStamp,
  applySmoothStamp,
} from './sculptStamps';

const BRICK_SHIFT = 3;
const BRICK_MASK = SCULPT_BRICK_SIZE - 1;
const NONZERO_EPSILON = 1e-6;
/** Beyond this lattice coordinate int32 brick math would wrap, so treat the field as 0. */
const MAX_LATTICE_COORD = 1e8;

function sampleBricks(field: SculptFieldData, x: number, y: number, z: number): number {
  const inv = 1 / field.voxelSize;
  const gx = x * inv;
  const gy = y * inv;
  const gz = z * inv;
  if (
    !(Math.abs(gx) < MAX_LATTICE_COORD && Math.abs(gy) < MAX_LATTICE_COORD && Math.abs(gz) < MAX_LATTICE_COORD)
  ) {
    return 0;
  }

  const i0 = Math.floor(gx);
  const j0 = Math.floor(gy);
  const k0 = Math.floor(gz);
  const fx = gx - i0;
  const fy = gy - j0;
  const fz = gz - k0;

  const lx = i0 & BRICK_MASK;
  const ly = j0 & BRICK_MASK;
  const lz = k0 & BRICK_MASK;

  let c000: number;
  let c100: number;
  let c010: number;
  let c110: number;
  let c001: number;
  let c101: number;
  let c011: number;
  let c111: number;

  const last = BRICK_MASK;
  if (lx < last && ly < last && lz < last) {
    // All 8 lattice corners live in one brick: a single lookup and pure index arithmetic.
    const brick = lookupBrick(field.bricks, i0 >> BRICK_SHIFT, j0 >> BRICK_SHIFT, k0 >> BRICK_SHIFT);
    if (!brick) return 0;
    const base = nodeIndexInBrick(lx, ly, lz);
    const sy = SCULPT_BRICK_SIZE;
    const sz = SCULPT_BRICK_SIZE * SCULPT_BRICK_SIZE;
    c000 = brick[base] ?? 0;
    c100 = brick[base + 1] ?? 0;
    c010 = brick[base + sy] ?? 0;
    c110 = brick[base + sy + 1] ?? 0;
    c001 = brick[base + sz] ?? 0;
    c101 = brick[base + sz + 1] ?? 0;
    c011 = brick[base + sz + sy] ?? 0;
    c111 = brick[base + sz + sy + 1] ?? 0;
  } else {
    const b = field.bricks;
    c000 = readNode(b, i0, j0, k0);
    c100 = readNode(b, i0 + 1, j0, k0);
    c010 = readNode(b, i0, j0 + 1, k0);
    c110 = readNode(b, i0 + 1, j0 + 1, k0);
    c001 = readNode(b, i0, j0, k0 + 1);
    c101 = readNode(b, i0 + 1, j0, k0 + 1);
    c011 = readNode(b, i0, j0 + 1, k0 + 1);
    c111 = readNode(b, i0 + 1, j0 + 1, k0 + 1);
  }

  const c00 = c000 + (c100 - c000) * fx;
  const c10 = c010 + (c110 - c010) * fx;
  const c01 = c001 + (c101 - c001) * fx;
  const c11 = c011 + (c111 - c011) * fx;
  const c0 = c00 + (c10 - c00) * fy;
  const c1 = c01 + (c11 - c01) * fy;
  return c0 + (c1 - c0) * fz;
}

/**
 * Displacement (mm) to ADD to the base SDF at a world point: trilinear brick interpolation
 * (missing bricks = 0) plus the analytical groove carve.
 */
export function sampleSculptField(field: SculptFieldData, x: number, y: number, z: number): number {
  if (field.bricks.size === 0 && field.grooves.length === 0) return 0;
  let total = field.bricks.size > 0 ? sampleBricks(field, x, y, z) : 0;
  if (field.grooves.length > 0) total += sampleGrooves(field.grooves, x, y, z);
  return total;
}

const boundsCache = new WeakMap<SculptFieldData, AABB | null>();

function computeBrickBounds(field: SculptFieldData): AABB | null {
  const v = field.voxelSize;
  let minI = Infinity;
  let minJ = Infinity;
  let minK = Infinity;
  let maxI = -Infinity;
  let maxJ = -Infinity;
  let maxK = -Infinity;

  for (const [key, brick] of field.bricks) {
    const parts = key.split(',');
    const bx = Number(parts[0]);
    const by = Number(parts[1]);
    const bz = Number(parts[2]);
    if (!Number.isFinite(bx + by + bz)) continue;
    for (let lz = 0; lz < SCULPT_BRICK_SIZE; lz++) {
      for (let ly = 0; ly < SCULPT_BRICK_SIZE; ly++) {
        for (let lx = 0; lx < SCULPT_BRICK_SIZE; lx++) {
          const val = brick[nodeIndexInBrick(lx, ly, lz)] ?? 0;
          if (val > NONZERO_EPSILON || val < -NONZERO_EPSILON) {
            const i = bx * SCULPT_BRICK_SIZE + lx;
            const j = by * SCULPT_BRICK_SIZE + ly;
            const k = bz * SCULPT_BRICK_SIZE + lz;
            if (i < minI) minI = i;
            if (j < minJ) minJ = j;
            if (k < minK) minK = k;
            if (i > maxI) maxI = i;
            if (j > maxJ) maxJ = j;
            if (k > maxK) maxK = k;
          }
        }
      }
    }
  }
  if (!Number.isFinite(minI)) return null;
  // Trilinear sampling is non-zero up to one lattice step beyond the outermost non-zero node.
  return {
    min: [(minI - 1) * v, (minJ - 1) * v, (minK - 1) * v],
    max: [(maxI + 1) * v, (maxJ + 1) * v, (maxK + 1) * v],
  };
}

/**
 * Tight world AABB of everything the field can perturb (non-zero lattice nodes + grooves), or
 * `null` when empty. Used so pulled-out clay is never clipped by stale mesher bounds.
 */
export function computeSculptBounds(field: SculptFieldData): AABB | null {
  if (field.bricks.size === 0 && field.grooves.length === 0) return null;
  const cached = boundsCache.get(field);
  if (cached !== undefined) return cached;

  let box: AABB | null = field.bricks.size > 0 ? computeBrickBounds(field) : null;
  for (const g of field.grooves) {
    box = box ? unionAABB(box, g.bounds) : g.bounds;
  }
  boundsCache.set(field, box);
  return box;
}

// ---------------------------------------------------------------------------
// Worker serialization
// ---------------------------------------------------------------------------

/**
 * Flattens a field into plain structured-clone data. By default each brick is COPIED so the
 * main-thread immutable bricks (shared with undo history) can never be neutered by a transfer.
 * Pass `{ copy: false }` when the result goes straight into `postMessage` WITHOUT a transfer list
 * (structured clone copies for you).
 */
export function serializeSculptField(
  field: SculptFieldData,
  options: { readonly copy?: boolean } = {},
): SerializedSculptField {
  const copy = options.copy ?? true;
  const bricks: Array<{ key: string; data: Float32Array }> = [];
  for (const [key, data] of field.bricks) {
    bricks.push({ key, data: copy ? data.slice() : data });
  }
  return { voxelSize: field.voxelSize, bricks, grooves: field.grooves };
}

export function deserializeSculptField(serialized: SerializedSculptField): SculptFieldData {
  const bricks = new Map<string, Float32Array>();
  for (const b of serialized.bricks) bricks.set(b.key, b.data);
  return { voxelSize: serialized.voxelSize, bricks, grooves: serialized.grooves };
}
