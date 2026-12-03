// Pure 2D ear-clipping polygon triangulator (simple concave polygons + holes via bridge edges).
// Shared by `inflate2d.ts` (boundary cell pieces) and Phase 3 slice capping.
// Zero imports from three, react, or DOM APIs.
//
// Guarantees: every input vertex is used (collinear vertices are NEVER dropped, so neighbouring
// meshes that share them stay crack-free), output triangles are CCW, and degenerate input can
// never loop forever (a forced clip always makes progress).

export type EarPoint = readonly [number, number];

interface RingNode {
  /** Index into the concatenated vertex list (ring first, then each hole). */
  i: number;
  x: number;
  y: number;
  prev: RingNode;
  next: RingNode;
}

const EPS = 1e-12;
/** Polygons up to this size pick the best-quality ear at every step (O(n³) but tiny). */
const QUALITY_SEARCH_MAX = 24;

function signedArea(points: readonly EarPoint[]): number {
  let a = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const p = points[i]!;
    const q = points[j]!;
    a += (q[0] - p[0]) * (p[1] + q[1]);
  }
  // Trapezoid form of the shoelace sum: positive for CCW.
  return a * 0.5;
}

/** Links `points` into a circular list, oriented CCW (`ccw`) or CW (`!ccw`). */
function linkRing(points: readonly EarPoint[], offset: number, ccw: boolean): RingNode | null {
  const n = points.length;
  if (n < 3) return null;
  const forward = signedArea(points) > 0 === ccw;
  let first: RingNode | null = null;
  let last: RingNode | null = null;
  for (let k = 0; k < n; k++) {
    const src = forward ? k : n - 1 - k;
    const p = points[src]!;
    const node = { i: offset + src, x: p[0], y: p[1] } as RingNode;
    if (!first) first = node;
    if (last) {
      last.next = node;
      node.prev = last;
    }
    last = node;
  }
  if (!first || !last) return null;
  last.next = first;
  first.prev = last;
  return first;
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
}

function sameXY(a: RingNode, x: number, y: number): boolean {
  return a.x === x && a.y === y;
}

/** True when `p` lies strictly inside CCW triangle (a, b, c). */
function strictlyInside(p: RingNode, a: RingNode, b: RingNode, c: RingNode): boolean {
  if (sameXY(a, p.x, p.y) || sameXY(b, p.x, p.y) || sameXY(c, p.x, p.y)) return false;
  const d1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (d1 <= EPS) return false;
  const d2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  if (d2 <= EPS) return false;
  const d3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return d3 > EPS;
}

function earIsEmpty(ear: RingNode): boolean {
  const a = ear.prev;
  const c = ear.next;
  let p = c.next;
  while (p !== a) {
    if (strictlyInside(p, a, ear, c)) return false;
    p = p.next;
  }
  return true;
}

/** Triangle quality in (0, 1]: 4√3·area / Σ edge² (equilateral = 1, sliver → 0). */
function triQuality(a: RingNode, b: RingNode, c: RingNode): number {
  const area2 = cross(a.x, a.y, b.x, b.y, c.x, c.y);
  if (area2 <= EPS) return 0;
  const l2 =
    (b.x - a.x) ** 2 + (b.y - a.y) ** 2 + (c.x - b.x) ** 2 + (c.y - b.y) ** 2 + (a.x - c.x) ** 2 + (a.y - c.y) ** 2;
  return l2 > 0 ? (2 * Math.sqrt(3) * area2) / l2 : 0;
}

function removeNode(n: RingNode): void {
  n.prev.next = n.next;
  n.next.prev = n.prev;
}

// ---------------------------------------------------------------------------
// Hole bridging
// ---------------------------------------------------------------------------

function segmentsProperlyCross(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Even-odd point-in-region across several loops. */
function insideLoops(x: number, y: number, loops: readonly RingNode[]): boolean {
  let inside = false;
  for (const start of loops) {
    let p = start;
    do {
      const q = p.next;
      if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
      p = q;
    } while (p !== start);
  }
  return inside;
}

function bridgeVisible(h: RingNode, o: RingNode, loops: readonly RingNode[]): boolean {
  for (const start of loops) {
    let p = start;
    do {
      const q = p.next;
      const touches =
        sameXY(p, h.x, h.y) || sameXY(q, h.x, h.y) || sameXY(p, o.x, o.y) || sameXY(q, o.x, o.y);
      if (!touches && segmentsProperlyCross(h.x, h.y, o.x, o.y, p.x, p.y, q.x, q.y)) return false;
      p = q;
    } while (p !== start);
  }
  return insideLoops((h.x + o.x) * 0.5, (h.y + o.y) * 0.5, loops);
}

function collect(start: RingNode): RingNode[] {
  const out: RingNode[] = [];
  let p = start;
  do {
    out.push(p);
    p = p.next;
  } while (p !== start);
  return out;
}

/** Splices `hole` (CW) into `outer` (CCW) through the shortest visible bridge edge. */
function bridgeHole(outer: RingNode, hole: RingNode, pending: readonly RingNode[]): RingNode {
  const loops = [outer, hole, ...pending];
  const outerNodes = collect(outer);
  const holeNodes = collect(hole);
  const pairs: Array<{ h: RingNode; o: RingNode; d: number }> = [];
  for (const h of holeNodes) {
    for (const o of outerNodes) pairs.push({ h, o, d: (h.x - o.x) ** 2 + (h.y - o.y) ** 2 });
  }
  pairs.sort((a, b) => a.d - b.d);
  let chosen = pairs[0];
  const limit = Math.min(pairs.length, 600);
  for (let k = 0; k < limit; k++) {
    const pair = pairs[k]!;
    if (bridgeVisible(pair.h, pair.o, loops)) {
      chosen = pair;
      break;
    }
  }
  if (!chosen) return outer;

  const { h, o } = chosen;
  const o2 = { i: o.i, x: o.x, y: o.y } as RingNode;
  const h2 = { i: h.i, x: h.x, y: h.y } as RingNode;
  const oNext = o.next;
  const hPrev = h.prev;
  o.next = h;
  h.prev = o;
  o2.next = oNext;
  oNext.prev = o2;
  h2.next = o2;
  o2.prev = h2;
  hPrev.next = h2;
  h2.prev = hPrev;
  return outer;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Triangulates a simple polygon `ring` (any winding) with optional `holes`. Returned indices
 * address the concatenation `[...ring, ...holes[0], ...holes[1], ...]`. Triangles are CCW.
 */
export function earclip2D(
  ring: readonly EarPoint[],
  holes: readonly (readonly EarPoint[])[] = [],
): Uint32Array {
  const outer = linkRing(ring, 0, true);
  if (!outer) return new Uint32Array(0);

  let offset = ring.length;
  const holeRings: RingNode[] = [];
  for (const h of holes) {
    const node = linkRing(h, offset, false);
    offset += h.length;
    if (node) holeRings.push(node);
  }

  // Leftmost holes first keeps bridges short and mostly non-nested.
  holeRings.sort((a, b) => Math.min(...collect(a).map((p) => p.x)) - Math.min(...collect(b).map((p) => p.x)));
  for (let k = 0; k < holeRings.length; k++) {
    bridgeHole(outer, holeRings[k]!, holeRings.slice(k + 1));
  }

  return clip(outer);
}

function clip(start: RingNode): Uint32Array {
  let count = 0;
  let p = start;
  do {
    count++;
    p = p.next;
  } while (p !== start);

  const tris: number[] = [];
  let cursor = start;
  const emit = (a: RingNode, b: RingNode, c: RingNode): void => {
    // Bridge duplicates share an index; such triangles are zero-area slivers by construction.
    if (a.i === b.i || b.i === c.i || a.i === c.i) return;
    tris.push(a.i, b.i, c.i);
  };

  while (count > 3) {
    let pick: RingNode | null = null;

    if (count <= QUALITY_SEARCH_MAX) {
      let best = 0;
      let n = cursor;
      for (let k = 0; k < count; k++, n = n.next) {
        const q = triQuality(n.prev, n, n.next);
        if (q > best && earIsEmpty(n)) {
          best = q;
          pick = n;
        }
      }
    } else {
      let n = cursor;
      for (let k = 0; k < count; k++, n = n.next) {
        if (cross(n.prev.x, n.prev.y, n.x, n.y, n.next.x, n.next.y) > EPS && earIsEmpty(n)) {
          pick = n;
          break;
        }
      }
    }

    if (!pick) {
      // No proper ear: prefer clipping a degenerate (collinear) vertex — it removes no area —
      // otherwise force the most convex vertex so the loop always terminates.
      let n = cursor;
      let bestCross = -Infinity;
      for (let k = 0; k < count; k++, n = n.next) {
        const c = cross(n.prev.x, n.prev.y, n.x, n.y, n.next.x, n.next.y);
        const score = Math.abs(c) <= EPS ? Infinity : c;
        if (score > bestCross) {
          bestCross = score;
          pick = n;
        }
      }
    }

    const ear = pick ?? cursor;
    emit(ear.prev, ear, ear.next);
    cursor = ear.next;
    removeNode(ear);
    count--;
  }

  if (count === 3) emit(cursor.prev, cursor, cursor.next);
  return Uint32Array.from(tris);
}
