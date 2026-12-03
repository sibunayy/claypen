// Triangulates the inside of a closed CCW 2D contour with a uniform grid:
//  - cells fully inside become two triangles,
//  - cells crossed by the contour are clipped to the contour and ear-clipped per piece,
// so the result is watertight, boundary-conforming and evenly sized (no sliver band).
// Zero imports from three, react, or DOM APIs.

import { earclip2D, type EarPoint } from './earclip2d';

export type Pt = readonly [number, number];

export interface GridTriangulation {
  /** XY (2 doubles per vertex). Boundary vertices come first (ids 0 .. boundaryCount - 1). */
  xy: Float64Array;
  boundaryCount: number;
  /** Total vertex count (boundary + interior grid vertices). */
  vertexCount: number;
  /** CCW triangle indices. */
  indices: Uint32Array;
}

// ---------------------------------------------------------------------------
// Contour resampling (corner preserving)
// ---------------------------------------------------------------------------

const CORNER_COS = Math.cos((40 * Math.PI) / 180);

/**
 * Even arc-length resampling of a closed ring at `spacing`, keeping sharp corners (turn > 40°)
 * exactly so star tips / heart cusps / triangle corners survive.
 */
export function resampleContour(ring: readonly Pt[], spacing: number): Pt[] {
  const n = ring.length;
  if (n < 3) return ring.map((p) => [p[0], p[1]] as Pt);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    cum[i + 1] = cum[i]! + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cum[n]!;
  if (total < 1e-9) return ring.map((p) => [p[0], p[1]] as Pt);

  const corners: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n]!;
    const c = ring[i]!;
    const q = ring[(i + 1) % n]!;
    const ax = c[0] - p[0];
    const ay = c[1] - p[1];
    const bx = q[0] - c[0];
    const by = q[1] - c[1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < 1e-12 || lb < 1e-12) continue;
    if ((ax * bx + ay * by) / (la * lb) < CORNER_COS) corners.push(i);
  }
  if (corners.length === 0) corners.push(0);

  const pointAt = (arc: number): Pt => {
    const a = ((arc % total) + total) % total;
    // Binary search on cumulative length.
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid]! <= a) lo = mid;
      else hi = mid - 1;
    }
    const p = ring[lo]!;
    const q = ring[(lo + 1) % n]!;
    const seg = cum[lo + 1]! - cum[lo]!;
    const t = seg > 1e-12 ? (a - cum[lo]!) / seg : 0;
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  };

  const out: Pt[] = [];
  const runCount = corners.length;
  for (let r = 0; r < runCount; r++) {
    const startIdx = corners[r]!;
    const endIdx = corners[(r + 1) % runCount]!;
    const startArc = cum[startIdx]!;
    let endArc = cum[endIdx]!;
    if (endArc <= startArc) endArc += total;
    const runLen = endArc - startArc;
    const segs = Math.max(1, Math.round(runLen / Math.max(spacing, 1e-6)));
    for (let k = 0; k < segs; k++) out.push(pointAt(startArc + (runLen * k) / segs));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Grid clipping
// ---------------------------------------------------------------------------

/**
 * A "chord" is an interior edge joining two rim vertices that are not ring neighbours. Front and
 * back shells would both use it (4 triangles on one edge), so each chord gets an interior
 * midpoint vertex — the shells then separate cleanly and the mesh stays 2-manifold.
 */
function splitRimChords(
  tris: number[],
  B: number,
  gridXY: number[],
  ax: readonly number[],
  ay: readonly number[],
): void {
  const isRimNeighbour = (u: number, v: number): boolean => {
    const d = Math.abs(u - v);
    return d === 1 || d === B - 1;
  };
  const coordX = (id: number): number => (id < B ? ax[id]! : gridXY[(id - B) * 2]!);
  const coordY = (id: number): number => (id < B ? ay[id]! : gridXY[(id - B) * 2 + 1]!);

  for (let guard = 0; guard < 4096; guard++) {
    let found = -1;
    let edge = 0;
    for (let t = 0; t < tris.length && found < 0; t += 3) {
      for (let k = 0; k < 3; k++) {
        const u = tris[t + k]!;
        const v = tris[t + ((k + 1) % 3)]!;
        if (u < B && v < B && !isRimNeighbour(u, v)) {
          found = t;
          edge = k;
          break;
        }
      }
    }
    if (found < 0) return;

    const u = tris[found + edge]!;
    const v = tris[found + ((edge + 1) % 3)]!;
    const w = tris[found + ((edge + 2) % 3)]!;

    // Twin triangle holds the reversed edge (v → u).
    let twin = -1;
    let twinEdge = 0;
    for (let t = 0; t < tris.length && twin < 0; t += 3) {
      if (t === found) continue;
      for (let k = 0; k < 3; k++) {
        if (tris[t + k] === v && tris[t + ((k + 1) % 3)] === u) {
          twin = t;
          twinEdge = k;
          break;
        }
      }
    }

    const m = B + gridXY.length / 2;
    gridXY.push((coordX(u) + coordX(v)) * 0.5, (coordY(u) + coordY(v)) * 0.5);

    // (u, v, w) → (u, m, w) + (m, v, w)
    tris[found + ((edge + 1) % 3)] = m;
    tris.push(m, v, w);
    if (twin >= 0) {
      const x = tris[twin + ((twinEdge + 2) % 3)]!;
      // (v, u, x) → (v, m, x) + (m, u, x)
      tris[twin + ((twinEdge + 1) % 3)] = m;
      tris.push(m, u, x);
    }
  }
}

interface Crossing {
  t: number;
  kind: 1 | 2;
  gi: number;
  gj: number;
  x: number;
  y: number;
}

interface Chain {
  ids: number[];
  entryPos: number;
  exitPos: number;
  cell: number;
}

/**
 * Grid-clips the interior of `ring` (CCW, simple, no repeated closing point) at `spacing`.
 * Returns `null` when the contour does not cross any grid line (spacing too coarse).
 */
export function triangulateContourGrid(ring: readonly Pt[], spacing: number): GridTriangulation | null {
  const n = ring.length;
  if (n < 3 || spacing <= 0) return null;
  const s = spacing;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  // Odd offsets keep the contour from ever sitting exactly on a grid line.
  const ox = minX - s * 1.0713;
  const oy = minY - s * 1.0391;
  const nx = Math.ceil((maxX - ox) / s) + 2;
  const ny = Math.ceil((maxY - oy) / s) + 2;
  if (nx < 3 || ny < 3 || nx * ny > 250_000) return null;

  // ---- Augmented ring: ring vertices + every grid-line crossing, in ring order ----------
  const ax: number[] = [];
  const ay: number[] = [];
  const kind: number[] = [];
  const gI: number[] = [];
  const gJ: number[] = [];

  for (let k = 0; k < n; k++) {
    const a = ring[k]!;
    const b = ring[(k + 1) % n]!;
    ax.push(a[0]);
    ay.push(a[1]);
    kind.push(0);
    gI.push(0);
    gJ.push(0);

    const crossings: Crossing[] = [];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    if (dx !== 0) {
      const i0 = Math.floor((Math.min(a[0], b[0]) - ox) / s) + 1;
      const i1 = Math.floor((Math.max(a[0], b[0]) - ox) / s);
      for (let i = i0; i <= i1; i++) {
        const x = ox + i * s;
        const t = (x - a[0]) / dx;
        const y = a[1] + dy * t;
        crossings.push({ t, kind: 1, gi: i, gj: Math.floor((y - oy) / s), x, y });
      }
    }
    if (dy !== 0) {
      const j0 = Math.floor((Math.min(a[1], b[1]) - oy) / s) + 1;
      const j1 = Math.floor((Math.max(a[1], b[1]) - oy) / s);
      for (let j = j0; j <= j1; j++) {
        const y = oy + j * s;
        const t = (y - a[1]) / dy;
        const x = a[0] + dx * t;
        crossings.push({ t, kind: 2, gi: Math.floor((x - ox) / s), gj: j, x, y });
      }
    }
    crossings.sort((p, q) => p.t - q.t);
    for (const c of crossings) {
      ax.push(c.x);
      ay.push(c.y);
      kind.push(c.kind);
      gI.push(c.gi);
      gJ.push(c.gj);
    }
  }
  const B = ax.length;

  // ---- Inside flags via horizontal-line crossings (parity) -----------------------------
  const rows: number[][] = Array.from({ length: ny }, () => []);
  let firstCrossing = -1;
  for (let k = 0; k < B; k++) {
    if (kind[k] !== 0 && firstCrossing < 0) firstCrossing = k;
    if (kind[k] === 2) rows[gJ[k]!]?.push(ax[k]!);
  }
  if (firstCrossing < 0) return null;
  for (const r of rows) r.sort((p, q) => p - q);
  const isInside = (i: number, j: number): boolean => {
    const row = rows[j];
    if (!row) return false;
    const x = ox + i * s;
    let c = 0;
    for (let k = 0; k < row.length && row[k]! < x; k++) c++;
    return (c & 1) === 1;
  };

  // ---- Grid vertex ids (assigned on demand) -------------------------------------------
  const gridId = new Int32Array(nx * ny).fill(-1);
  const gridXY: number[] = [];
  const gid = (i: number, j: number): number => {
    const key = i + nx * j;
    let id = gridId[key]!;
    if (id < 0) {
      id = B + gridXY.length / 2;
      gridId[key] = id;
      gridXY.push(ox + i * s, oy + j * s);
    }
    return id;
  };

  // ---- Split the augmented ring into per-cell chains ------------------------------------
  const cellOfSegment = (i0: number, i1: number): number => {
    const mx = (ax[i0]! + ax[i1]!) * 0.5;
    const my = (ay[i0]! + ay[i1]!) * 0.5;
    return Math.floor((mx - ox) / s) + nx * Math.floor((my - oy) / s);
  };

  const posOf = (idx: number, cell: number): number => {
    const ci = cell % nx;
    const cj = (cell - ci) / nx;
    const x0 = ox + ci * s;
    const y0 = oy + cj * s;
    if (kind[idx] === 2) {
      if (gJ[idx] === cj) return (ax[idx]! - x0) / s;
      if (gJ[idx] === cj + 1) return 2 + (1 - (ax[idx]! - x0) / s);
    } else {
      if (gI[idx] === ci + 1) return 1 + (ay[idx]! - y0) / s;
      if (gI[idx] === ci) return 3 + (1 - (ay[idx]! - y0) / s);
    }
    return NaN;
  };

  const chains: Chain[] = [];
  const chainsByCell = new Map<number, number[]>();
  let cursor = firstCrossing;
  let guard = 0;
  do {
    const ids: number[] = [cursor];
    let next = (cursor + 1) % B;
    while (kind[next] === 0) {
      ids.push(next);
      next = (next + 1) % B;
      if (++guard > B * 4) return null;
    }
    ids.push(next);
    const cell = cellOfSegment(ids[0]!, ids[1]!);
    const chain: Chain = {
      ids,
      cell,
      entryPos: posOf(ids[0]!, cell),
      exitPos: posOf(ids[ids.length - 1]!, cell),
    };
    chains.push(chain);
    const list = chainsByCell.get(cell);
    if (list) list.push(chains.length - 1);
    else chainsByCell.set(cell, [chains.length - 1]);
    cursor = next;
  } while (cursor !== firstCrossing);

  // ---- Triangles ----------------------------------------------------------------------
  const tris: number[] = [];
  const cornerOf = (cell: number, k: number): number => {
    const ci = cell % nx;
    const cj = (cell - ci) / nx;
    const kk = ((k % 4) + 4) % 4;
    return gid(ci + (kk === 1 || kk === 2 ? 1 : 0), cj + (kk >= 2 ? 1 : 0));
  };
  const coord = (id: number): EarPoint => {
    if (id < B) return [ax[id]!, ay[id]!];
    const g = (id - B) * 2;
    return [gridXY[g]!, gridXY[g + 1]!];
  };

  for (let cj = 0; cj < ny - 1; cj++) {
    for (let ci = 0; ci < nx - 1; ci++) {
      const cell = ci + nx * cj;
      const here = chainsByCell.get(cell);
      if (!here) {
        if (isInside(ci, cj) && isInside(ci + 1, cj) && isInside(ci + 1, cj + 1) && isInside(ci, cj + 1)) {
          const c0 = gid(ci, cj);
          const c1 = gid(ci + 1, cj);
          const c2 = gid(ci + 1, cj + 1);
          const c3 = gid(ci, cj + 1);
          if (((ci + cj) & 1) === 0) tris.push(c0, c1, c2, c0, c2, c3);
          else tris.push(c0, c1, c3, c1, c2, c3);
        }
        continue;
      }

      // Crossings on this cell's border, sorted CCW.
      const items: Array<{ pos: number; chain: number; entry: boolean }> = [];
      let valid = true;
      for (const ch of here) {
        const c = chains[ch]!;
        if (Number.isNaN(c.entryPos) || Number.isNaN(c.exitPos)) valid = false;
        items.push({ pos: c.entryPos, chain: ch, entry: true }, { pos: c.exitPos, chain: ch, entry: false });
      }
      if (!valid) continue;
      items.sort((p, q) => p.pos - q.pos);

      const visited = new Set<number>();
      for (const startChain of here) {
        if (visited.has(startChain)) continue;
        const loop: number[] = [];
        let cur = startChain;
        let ok = true;
        let steps = 0;
        do {
          visited.add(cur);
          const chain = chains[cur]!;
          for (const id of chain.ids) loop.push(id);

          // Next border crossing after this exit, going CCW.
          let at = items.findIndex((it) => it.chain === cur && !it.entry);
          const exitPos = chain.exitPos;
          at = (at + 1) % items.length;
          const nextItem = items[at]!;
          if (!nextItem.entry) {
            ok = false;
            break;
          }
          let target = nextItem.pos;
          if (target <= exitPos) target += 4;
          for (let k = Math.floor(exitPos) + 1; k < target; k++) loop.push(cornerOf(cell, k));
          cur = nextItem.chain;
          if (++steps > here.length + 1) {
            ok = false;
            break;
          }
        } while (cur !== startChain);
        if (!ok || loop.length < 3) continue;

        const pts = loop.map(coord);
        const local = earclip2D(pts);
        for (let k = 0; k < local.length; k++) tris.push(loop[local[k]!]!);
      }
    }
  }

  splitRimChords(tris, B, gridXY, ax, ay);

  const gridCount = gridXY.length / 2;
  const xy = new Float64Array((B + gridCount) * 2);
  for (let k = 0; k < B; k++) {
    xy[k * 2] = ax[k]!;
    xy[k * 2 + 1] = ay[k]!;
  }
  xy.set(gridXY, B * 2);
  return { xy, boundaryCount: B, vertexCount: B + gridCount, indices: Uint32Array.from(tris) };
}
