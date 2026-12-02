// Marching-squares iso-contour tracer for 2D scalar fields (used to turn parametric 2D SDF
// shapes into editable freehand contours). Zero imports from three, react, or DOM APIs.

import type { Vec2 } from './transforms';

/**
 * Traces the closed zero-level (`field(x, y) === level`) contours of `field` on a regular grid.
 * Interior is `field < level`. Open chains that leave the grid are discarded, so pass bounds
 * that comfortably enclose the shape. Crossing points are keyed by grid edge, which makes the
 * segment linking exact (no float matching).
 */
export function traceIsoContours(
  field: (x: number, y: number) => number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  cell: number,
  level: number = 0,
): Vec2[][] {
  const nx = Math.max(2, Math.ceil((maxX - minX) / cell) + 1);
  const ny = Math.max(2, Math.ceil((maxY - minY) / cell) + 1);
  const values = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      values[j * nx + i] = field(minX + i * cell, minY + j * cell) - level;
    }
  }
  const val = (i: number, j: number): number => values[j * nx + i] ?? 1;

  // Edge keys: horizontal edge (i,j)-(i+1,j) = 2*(j*nx+i); vertical edge (i,j)-(i,j+1) = 2*(j*nx+i)+1
  const hKey = (i: number, j: number): number => 2 * (j * nx + i);
  const vKey = (i: number, j: number): number => 2 * (j * nx + i) + 1;

  const adjacency = new Map<number, number[]>();
  const link = (a: number, b: number): void => {
    const la = adjacency.get(a);
    if (la) la.push(b);
    else adjacency.set(a, [b]);
    const lb = adjacency.get(b);
    if (lb) lb.push(a);
    else adjacency.set(b, [a]);
  };

  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const v00 = val(i, j);
      const v10 = val(i + 1, j);
      const v11 = val(i + 1, j + 1);
      const v01 = val(i, j + 1);
      const idx =
        (v00 < 0 ? 1 : 0) | (v10 < 0 ? 2 : 0) | (v11 < 0 ? 4 : 0) | (v01 < 0 ? 8 : 0);
      if (idx === 0 || idx === 15) continue;

      const bottom = hKey(i, j);
      const top = hKey(i, j + 1);
      const left = vKey(i, j);
      const right = vKey(i + 1, j);
      const centreInside = (v00 + v10 + v11 + v01) * 0.25 < 0;

      switch (idx) {
        case 1:
        case 14:
          link(left, bottom);
          break;
        case 2:
        case 13:
          link(bottom, right);
          break;
        case 3:
        case 12:
          link(left, right);
          break;
        case 4:
        case 11:
          link(right, top);
          break;
        case 6:
        case 9:
          link(bottom, top);
          break;
        case 7:
        case 8:
          link(left, top);
          break;
        case 5:
          if (centreInside) {
            link(bottom, right);
            link(left, top);
          } else {
            link(left, bottom);
            link(right, top);
          }
          break;
        case 10:
          if (centreInside) {
            link(left, bottom);
            link(right, top);
          } else {
            link(bottom, right);
            link(left, top);
          }
          break;
        default:
          break;
      }
    }
  }

  const pointOf = (key: number): Vec2 => {
    const horizontal = key % 2 === 0;
    const flat = Math.floor(key / 2);
    const i = flat % nx;
    const j = Math.floor(flat / nx);
    const a = val(i, j);
    if (horizontal) {
      const b = val(i + 1, j);
      const t = a / (a - b || 1e-12);
      return [minX + (i + t) * cell, minY + j * cell];
    }
    const b = val(i, j + 1);
    const t = a / (a - b || 1e-12);
    return [minX + i * cell, minY + (j + t) * cell];
  };

  const visited = new Set<number>();
  const loops: Vec2[][] = [];
  for (const [startKey, startNeighbours] of adjacency) {
    if (visited.has(startKey) || startNeighbours.length !== 2) continue;
    const loop: Vec2[] = [];
    let prev = -1;
    let cur = startKey;
    let closed = false;
    for (let guard = 0; guard < adjacency.size + 2; guard++) {
      visited.add(cur);
      loop.push(pointOf(cur));
      const nb = adjacency.get(cur);
      if (!nb || nb.length !== 2) break;
      const next: number | undefined = nb[0] === prev ? nb[1] : nb[0];
      if (next === undefined) break;
      if (next === startKey) {
        closed = true;
        break;
      }
      prev = cur;
      cur = next;
    }
    if (closed && loop.length >= 3) loops.push(loop);
  }
  return loops;
}
