// Sparse brick storage primitives: lattice node reads and a copy-on-write brick editor.
// Zero imports from three, react, or DOM APIs.

import {
  brickKey,
  MAX_SCULPT_DISPLACEMENT,
  SCULPT_BRICK_SIZE,
  SCULPT_BRICK_VOLUME,
  type SculptFieldData,
} from './sculptTypes';

const BRICK_SHIFT = 3; // log2(SCULPT_BRICK_SIZE)
const BRICK_MASK = SCULPT_BRICK_SIZE - 1;
const ZERO_EPSILON = 1e-6;

// Single-entry lookup cache: meshing samples neighbouring points back-to-back, so almost every
// lookup hits the same brick and we skip building a string key. Bricks maps are immutable once a
// field is published, so keying on map identity is safe.
let _cacheMap: ReadonlyMap<string, Float32Array> | null = null;
let _cacheBx = 0;
let _cacheBy = 0;
let _cacheBz = 0;
let _cacheBrick: Float32Array | undefined;

/** Brick containing integer lattice coords, or `undefined` when that region is untouched. */
export function lookupBrick(
  bricks: ReadonlyMap<string, Float32Array>,
  bx: number,
  by: number,
  bz: number,
): Float32Array | undefined {
  if (_cacheMap === bricks && _cacheBx === bx && _cacheBy === by && _cacheBz === bz) {
    return _cacheBrick;
  }
  const brick = bricks.get(brickKey(bx, by, bz));
  _cacheMap = bricks;
  _cacheBx = bx;
  _cacheBy = by;
  _cacheBz = bz;
  _cacheBrick = brick;
  return brick;
}

export function nodeIndexInBrick(lx: number, ly: number, lz: number): number {
  return lx + SCULPT_BRICK_SIZE * (ly + SCULPT_BRICK_SIZE * lz);
}

/** Displacement at integer lattice node (i, j, k); missing bricks evaluate to 0. */
export function readNode(
  bricks: ReadonlyMap<string, Float32Array>,
  i: number,
  j: number,
  k: number,
): number {
  const brick = lookupBrick(bricks, i >> BRICK_SHIFT, j >> BRICK_SHIFT, k >> BRICK_SHIFT);
  if (!brick) return 0;
  return brick[nodeIndexInBrick(i & BRICK_MASK, j & BRICK_MASK, k & BRICK_MASK)] ?? 0;
}

export function clampDisplacement(v: number): number {
  return v > MAX_SCULPT_DISPLACEMENT
    ? MAX_SCULPT_DISPLACEMENT
    : v < -MAX_SCULPT_DISPLACEMENT
      ? -MAX_SCULPT_DISPLACEMENT
      : v;
}

function isBrickEmpty(brick: Float32Array): boolean {
  for (let n = 0; n < SCULPT_BRICK_VOLUME; n++) {
    const v = brick[n];
    if (v !== undefined && (v > ZERO_EPSILON || v < -ZERO_EPSILON)) return false;
  }
  return true;
}

/**
 * Copy-on-write editor. The source field is never mutated: a brick is cloned the first time it is
 * written, every other brick keeps its exact `Float32Array` reference (structural sharing), and
 * the brick MAP itself is a fresh shallow copy so the old field stays a valid undo target.
 */
export class BrickEditor {
  private readonly working: Map<string, Float32Array>;
  private readonly owned = new Set<string>();
  private curBrick: Float32Array | null = null;
  private curBx = Number.NaN;
  private curBy = Number.NaN;
  private curBz = Number.NaN;

  constructor(private readonly source: SculptFieldData) {
    this.working = new Map(source.bricks);
  }

  /** Reads from the ORIGINAL (pre-edit) field — a stable snapshot for Jacobi-style smoothing. */
  readSource(i: number, j: number, k: number): number {
    return readNode(this.source.bricks, i, j, k);
  }

  private writable(bx: number, by: number, bz: number): Float32Array {
    if (this.curBrick && bx === this.curBx && by === this.curBy && bz === this.curBz) {
      return this.curBrick;
    }
    const key = brickKey(bx, by, bz);
    let brick = this.working.get(key);
    if (!this.owned.has(key)) {
      brick = brick ? brick.slice() : new Float32Array(SCULPT_BRICK_VOLUME);
      this.working.set(key, brick);
      this.owned.add(key);
    }
    if (!brick) throw new Error('unreachable: brick allocation failed');
    this.curBrick = brick;
    this.curBx = bx;
    this.curBy = by;
    this.curBz = bz;
    return brick;
  }

  /** Current (possibly already edited) value at a node. */
  read(i: number, j: number, k: number): number {
    return readNode(this.working, i, j, k);
  }

  set(i: number, j: number, k: number, value: number): void {
    const brick = this.writable(i >> BRICK_SHIFT, j >> BRICK_SHIFT, k >> BRICK_SHIFT);
    brick[nodeIndexInBrick(i & BRICK_MASK, j & BRICK_MASK, k & BRICK_MASK)] = clampDisplacement(value);
  }

  add(i: number, j: number, k: number, delta: number): void {
    const brick = this.writable(i >> BRICK_SHIFT, j >> BRICK_SHIFT, k >> BRICK_SHIFT);
    const idx = nodeIndexInBrick(i & BRICK_MASK, j & BRICK_MASK, k & BRICK_MASK);
    brick[idx] = clampDisplacement((brick[idx] ?? 0) + delta);
  }

  get touchedBrickCount(): number {
    return this.owned.size;
  }

  /** Publishes the edited field. Bricks that decayed to all-zero are dropped to keep the field sparse. */
  finish(): SculptFieldData {
    if (this.owned.size === 0) return this.source;
    for (const key of this.owned) {
      const brick = this.working.get(key);
      if (brick && isBrickEmpty(brick)) this.working.delete(key);
    }
    this.curBrick = null;
    return { voxelSize: this.source.voxelSize, bricks: this.working, grooves: this.source.grooves };
  }
}
