// Slice tool input: the screen-space cut line, and the exact world / local cutting plane it defines.
//
//  - `SliceGesture` tracks one drag (start A, end B in client px); the overlay renders it.
//  - `buildCutPlane` turns A / B into a world plane through the camera (perspective) or along the
//    view direction (orthographic). Pure maths, unit-tested; no three.js.
//  - `planeToLocal` carries that plane into a part's local mesh space through its 4x4 matrix.

import { create } from 'zustand';
import type { Vec3 } from '../core/geometry/transforms';

/** A drag shorter than this (CSS px) is a tap / accident: nothing is cut. */
export const SLICE_MIN_DRAG_PX = 12;

export interface SliceDraft {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

interface SliceDraftStore {
  draft: SliceDraft | null;
  set: (draft: SliceDraft | null) => void;
}

/** Tiny store the overlay subscribes to; only the SVG re-renders while the line moves. */
export const useSliceDraft = create<SliceDraftStore>((set) => ({
  draft: null,
  set: (draft) => set({ draft }),
}));

export function draftLength(d: SliceDraft): number {
  return Math.hypot(d.bx - d.ax, d.by - d.ay);
}

/** One drag from pointer-down to pointer-up. */
export class SliceGesture {
  private a: [number, number] | null = null;
  private b: [number, number] | null = null;

  get active(): boolean {
    return this.a !== null;
  }

  begin(x: number, y: number): void {
    this.a = [x, y];
    this.b = [x, y];
    useSliceDraft.getState().set({ ax: x, ay: y, bx: x, by: y });
  }

  move(x: number, y: number): void {
    if (!this.a) return;
    this.b = [x, y];
    useSliceDraft.getState().set({ ax: this.a[0], ay: this.a[1], bx: x, by: y });
  }

  /** Finishes the drag; returns the line when it is long enough to cut with, else null. */
  end(commit: boolean): SliceDraft | null {
    const a = this.a;
    const b = this.b;
    this.a = null;
    this.b = null;
    useSliceDraft.getState().set(null);
    if (!commit || !a || !b) return null;
    const draft: SliceDraft = { ax: a[0], ay: a[1], bx: b[0], by: b[1] };
    return draftLength(draft) >= SLICE_MIN_DRAG_PX ? draft : null;
  }
}

export interface CutPlaneInput {
  readonly orthographic: boolean;
  /** Camera ray origin + unit direction through the line's start (A) and end (B). */
  readonly originA: Vec3;
  readonly dirA: Vec3;
  readonly originB: Vec3;
  readonly dirB: Vec3;
  /** Unit direction the camera looks along. */
  readonly forward: Vec3;
}

/** `dot(normal, p) - offset >= 0` is the KEPT side. */
export interface CutPlane {
  readonly normal: Vec3;
  readonly offset: number;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(v: Vec3): Vec3 | null {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

/**
 * World cutting plane for a drag from A to B.
 *  - Perspective: `N = normalize(rA × rB)` through the camera position.
 *  - Orthographic: `N = normalize(forward × (wB − wA))` through `wA`.
 * With the default orientation the RIGHT-hand side of the A→B drag (as seen on screen) is kept and
 * the left side is cut away; `flip` swaps them.
 */
export function buildCutPlane(input: CutPlaneInput, flip: boolean): CutPlane | null {
  let n: Vec3 | null;
  let through: Vec3;
  if (input.orthographic) {
    const span: Vec3 = [
      input.originB[0] - input.originA[0],
      input.originB[1] - input.originA[1],
      input.originB[2] - input.originA[2],
    ];
    n = unit(cross(input.forward, span));
    through = input.originA;
  } else {
    n = unit(cross(input.dirA, input.dirB));
    through = input.originA;
  }
  if (!n) return null;
  const sign = flip ? -1 : 1;
  const normal: Vec3 = [n[0] * sign, n[1] * sign, n[2] * sign];
  return { normal, offset: normal[0] * through[0] + normal[1] * through[1] + normal[2] * through[2] };
}

/**
 * Carries a world plane into a part's local space. `matrix` is the part's column-major 4x4
 * local→world matrix (`THREE.Matrix4.elements`): `x_w = L·x_l + t`, so the local plane is
 * `(Lᵀ·N)·x_l = offset − N·t`. The returned normal is NOT normalised (the slicer handles that).
 */
export function planeToLocal(plane: CutPlane, matrix: ArrayLike<number>): CutPlane {
  const m = (i: number): number => matrix[i] ?? 0;
  const [nx, ny, nz] = plane.normal;
  const normal: Vec3 = [
    nx * m(0) + ny * m(1) + nz * m(2),
    nx * m(4) + ny * m(5) + nz * m(6),
    nx * m(8) + ny * m(9) + nz * m(10),
  ];
  return { normal, offset: plane.offset - (nx * m(12) + ny * m(13) + nz * m(14)) };
}

/**
 * Screen-space half-plane polygon (client px) for the area that will be removed: the LEFT side of
 * A→B (right side when `flip`), extended far past `bounds` so it always covers to the pane edge.
 */
export function removedSidePolygon(
  d: SliceDraft,
  flip: boolean,
  bounds: { readonly width: number; readonly height: number },
): Array<[number, number]> {
  const dx = d.bx - d.ax;
  const dy = d.by - d.ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];
  const ux = dx / len;
  const uy = dy / len;
  // Left of the drag in y-down screen coordinates.
  const side = flip ? -1 : 1;
  const lx = uy * side;
  const ly = -ux * side;
  const reach = (bounds.width + bounds.height) * 2;
  return [
    [d.ax - ux * reach, d.ay - uy * reach],
    [d.bx + ux * reach, d.by + uy * reach],
    [d.bx + ux * reach + lx * reach, d.by + uy * reach + ly * reach],
    [d.ax - ux * reach + lx * reach, d.ay - uy * reach + ly * reach],
  ];
}
