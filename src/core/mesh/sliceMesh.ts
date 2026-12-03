// Watertight plane slicer (Nomad-style Trim / Split). Cuts an `EditableMesh` with a plane, keeps
// whole triangles on each side, splits the straddling ones with exact linear interpolation of
// position, normal and colour, then caps the open cut with flat, correctly wound triangles
// (outer loops + hole loops, ear-clipped), so every piece stays a closed solid.
// Zero imports from three, react, or DOM APIs.

import { earclip2D } from './earclip2d';
import { computeMeshBounds, type EditableMesh } from './editableMesh';

export type SliceMode = 'trim' | 'split';
type V3 = readonly [number, number, number];

export interface SliceResult {
  /** The side with `dot(normal, p) - offset >= 0`, capped flat; `null` when nothing is left there. */
  kept: EditableMesh | null;
  /** The opposite side (only built for `split`); `null` for `trim` or when nothing is left there. */
  discarded: EditableMesh | null;
}

/** |s| below this (mm) snaps to the plane so a vertex that grazes it never makes sliver triangles. */
const SNAP = 1e-5;
/** Loop vertices closer than 0.1 µm are the same point (loop chaining across duplicated vertices). */
const QUANT = 1e4;
const KEY_STRIDE = 67_108_864; // 2^26 ids per axis of the packed directed-edge key

function normalize(v: V3): [number, number, number] | null {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

interface PlaneLoop {
  /** Canonical point ids around the loop, in boundary-edge direction. */
  readonly ids: number[];
}

interface Side {
  readonly tris: number[];
}

/**
 * Slices `mesh` (local space) with the plane `dot(normalLocal, p) = offsetLocal`.
 * `normalLocal` need not be unit length. Vertices with `s >= 0` are on the kept side.
 * `trim` builds only the kept piece; `split` also builds the discarded piece. When the plane misses
 * the mesh the original object comes back untouched (`kept === mesh`, or `kept === null` with the
 * whole mesh on the discarded side for `split`).
 */
export function sliceMeshByPlane(
  mesh: EditableMesh,
  normalLocal: V3,
  offsetLocal: number,
  mode: SliceMode,
): SliceResult {
  const nUnit = normalize(normalLocal);
  const vertexCount = mesh.positions.length / 3;
  if (!nUnit || vertexCount === 0 || mesh.indices.length < 3) return { kept: mesh, discarded: null };
  const len = Math.hypot(normalLocal[0], normalLocal[1], normalLocal[2]);
  const offset = offsetLocal / len;
  const [nx, ny, nz] = nUnit;

  // ---- 1. Signed distance per vertex (snapped) -----------------------------------------------
  const s = new Float64Array(vertexCount);
  let minS = Infinity;
  let maxS = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    let d = mesh.positions[i * 3]! * nx + mesh.positions[i * 3 + 1]! * ny + mesh.positions[i * 3 + 2]! * nz - offset;
    if (Math.abs(d) < SNAP) d = 0;
    s[i] = d;
    if (d < minS) minS = d;
    if (d > maxS) maxS = d;
  }
  // Plane misses the mesh completely (or only touches it): nothing to cut.
  if (minS >= 0) return { kept: mesh, discarded: null };
  if (maxS < 0) return mode === 'split' ? { kept: null, discarded: mesh } : { kept: null, discarded: null };

  // ---- 2. Work vertices (originals first, then intersection points) --------------------------
  const wp: number[] = Array.from(mesh.positions);
  const wn: number[] = Array.from(mesh.normals);
  const wc: number[] = Array.from(mesh.colors);
  const onPlane: boolean[] = new Array<boolean>(vertexCount);
  for (let i = 0; i < vertexCount; i++) onPlane[i] = s[i] === 0;
  const edgeCache = new Map<number, number>();

  const cut = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * vertexCount + hi;
    const cached = edgeCache.get(key);
    if (cached !== undefined) return cached;
    const slo = s[lo]!;
    const shi = s[hi]!;
    const t = slo / (slo - shi);
    const idx = wp.length / 3;
    for (let k = 0; k < 3; k++) {
      const pa = wp[lo * 3 + k]!;
      wp.push(pa + (wp[hi * 3 + k]! - pa) * t);
    }
    const nxv = wn[lo * 3]! + (wn[hi * 3]! - wn[lo * 3]!) * t;
    const nyv = wn[lo * 3 + 1]! + (wn[hi * 3 + 1]! - wn[lo * 3 + 1]!) * t;
    const nzv = wn[lo * 3 + 2]! + (wn[hi * 3 + 2]! - wn[lo * 3 + 2]!) * t;
    const nl = Math.hypot(nxv, nyv, nzv);
    if (nl > 1e-12) wn.push(nxv / nl, nyv / nl, nzv / nl);
    else wn.push(nx, ny, nz);
    for (let k = 0; k < 3; k++) {
      const ca = wc[lo * 3 + k]!;
      wc.push(ca + (wc[hi * 3 + k]! - ca) * t);
    }
    onPlane.push(true);
    edgeCache.set(key, idx);
    return idx;
  };

  // ---- 3. Classify / clip every triangle ------------------------------------------------------
  const kept: Side = { tris: [] };
  const disc: Side = { tris: [] };
  const wantDiscarded = mode === 'split';
  const poly: number[] = [];

  const clipInto = (side: Side, keepPositive: boolean, v0: number, v1: number, v2: number): void => {
    poly.length = 0;
    const ring = [v0, v1, v2];
    for (let k = 0; k < 3; k++) {
      const cur = ring[k]!;
      const nxt = ring[(k + 1) % 3]!;
      const sc = s[cur]!;
      const sn = s[nxt]!;
      const inside = keepPositive ? sc >= 0 : sc <= 0;
      if (inside) poly.push(cur);
      if ((sc < 0 && sn > 0) || (sc > 0 && sn < 0)) poly.push(cut(cur, nxt));
    }
    for (let k = 1; k + 1 < poly.length; k++) side.tris.push(poly[0]!, poly[k]!, poly[k + 1]!);
  };

  const triCount = Math.floor(mesh.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3]!;
    const b = mesh.indices[t * 3 + 1]!;
    const c = mesh.indices[t * 3 + 2]!;
    const sa = s[a]!;
    const sb = s[b]!;
    const sc = s[c]!;
    const anyPos = sa > 0 || sb > 0 || sc > 0;
    const anyNeg = sa < 0 || sb < 0 || sc < 0;
    if (!anyNeg) {
      kept.tris.push(a, b, c); // on / above the plane (a fully coplanar triangle belongs to kept)
    } else if (!anyPos) {
      if (wantDiscarded) disc.tris.push(a, b, c);
    } else {
      clipInto(kept, true, a, b, c);
      if (wantDiscarded) clipInto(disc, false, a, b, c);
    }
  }

  // ---- 4. Cut loops from the kept side's open plane edges --------------------------------------
  const canonIds = new Map<string, number>();
  const canonOf: number[] = []; // work-vertex index of the first vertex seen at each canonical id
  const canonByWork = new Map<number, number>();
  const canon = (w: number): number => {
    const hit = canonByWork.get(w);
    if (hit !== undefined) return hit;
    const key = `${Math.round(wp[w * 3]! * QUANT)},${Math.round(wp[w * 3 + 1]! * QUANT)},${Math.round(wp[w * 3 + 2]! * QUANT)}`;
    let id = canonIds.get(key);
    if (id === undefined) {
      id = canonOf.length;
      canonIds.set(key, id);
      canonOf.push(w);
    }
    canonByWork.set(w, id);
    return id;
  };

  const directed = new Map<number, number>();
  const planeEdges: Array<[number, number]> = [];
  for (let t = 0; t + 2 < kept.tris.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = kept.tris[t + k]!;
      const v = kept.tris[t + ((k + 1) % 3)]!;
      if (!onPlane[u] || !onPlane[v]) continue;
      const cu = canon(u);
      const cv = canon(v);
      if (cu === cv) continue;
      directed.set(cu * KEY_STRIDE + cv, (directed.get(cu * KEY_STRIDE + cv) ?? 0) + 1);
      planeEdges.push([cu, cv]);
    }
  }
  const boundary: Array<[number, number]> = [];
  for (const [cu, cv] of planeEdges) {
    if (!directed.has(cv * KEY_STRIDE + cu)) boundary.push([cu, cv]);
  }

  const loops = chainLoops(boundary);

  // ---- 5. Triangulate the caps in the plane's (U, V) basis (U × V = N) -------------------------
  const cap = buildCap(loops, canonOf, wp, [nx, ny, nz]);

  // ---- 6. Assemble the two meshes ---------------------------------------------------------------
  const build = (side: Side, flipCap: boolean, capNormal: V3): EditableMesh | null => {
    const hasCap = cap.triangles.length > 0;
    if (side.tris.length === 0 && !hasCap) return null;
    if (side.tris.length === 0) return null;

    const remap = new Map<number, number>();
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const take = (w: number): number => {
      let m = remap.get(w);
      if (m === undefined) {
        m = positions.length / 3;
        remap.set(w, m);
        positions.push(wp[w * 3]!, wp[w * 3 + 1]!, wp[w * 3 + 2]!);
        normals.push(wn[w * 3]!, wn[w * 3 + 1]!, wn[w * 3 + 2]!);
        colors.push(wc[w * 3]!, wc[w * 3 + 1]!, wc[w * 3 + 2]!);
      }
      return m;
    };
    for (let i = 0; i < side.tris.length; i++) indices.push(take(side.tris[i]!));

    if (hasCap) {
      const base = positions.length / 3;
      for (let i = 0; i < cap.points.length; i++) {
        const w = cap.points[i]!;
        positions.push(wp[w * 3]!, wp[w * 3 + 1]!, wp[w * 3 + 2]!);
        normals.push(capNormal[0], capNormal[1], capNormal[2]);
        colors.push(wc[w * 3]!, wc[w * 3 + 1]!, wc[w * 3 + 2]!);
      }
      for (let i = 0; i + 2 < cap.triangles.length; i += 3) {
        const a = base + cap.triangles[i]!;
        const b = base + cap.triangles[i + 1]!;
        const c = base + cap.triangles[i + 2]!;
        if (flipCap) indices.push(a, c, b);
        else indices.push(a, b, c);
      }
    }

    const posArr = Float32Array.from(positions);
    return {
      positions: posArr,
      normals: Float32Array.from(normals),
      colors: Float32Array.from(colors),
      indices: Uint32Array.from(indices),
      bounds: computeMeshBounds(posArr),
    };
  };

  return {
    // Kept solid lies at +N, so its outward cap normal is -N and the cap winds opposite to U × V.
    kept: build(kept, true, [-nx, -ny, -nz]),
    discarded: wantDiscarded ? build(disc, false, [nx, ny, nz]) : null,
  };
}

/** Chains directed boundary edges (canonical point ids) into closed loops; open chains are dropped. */
function chainLoops(edges: ReadonlyArray<readonly [number, number]>): PlaneLoop[] {
  const outgoing = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const from = edges[i]![0];
    const list = outgoing.get(from);
    if (list) list.push(i);
    else outgoing.set(from, [i]);
  }
  const used = new Uint8Array(edges.length);
  const loops: PlaneLoop[] = [];
  const guardMax = edges.length + 2;

  for (let start = 0; start < edges.length; start++) {
    if (used[start]) continue;
    used[start] = 1;
    const first = edges[start]![0];
    const ids: number[] = [first];
    let cur = edges[start]![1];
    let closed = false;
    let guard = 0;
    while (guard++ < guardMax) {
      if (cur === first) {
        closed = true;
        break;
      }
      ids.push(cur);
      const list = outgoing.get(cur);
      let next = -1;
      if (list) {
        for (const e of list) {
          if (!used[e]) {
            next = e;
            break;
          }
        }
      }
      if (next < 0) break;
      used[next] = 1;
      cur = edges[next]![1];
    }
    if (closed && ids.length >= 3) loops.push({ ids });
  }
  return loops;
}

interface CapGeometry {
  /** Work-vertex index per cap vertex. */
  readonly points: number[];
  /** Triangles over `points`, CCW when viewed from +N. */
  readonly triangles: number[];
}

function signedArea(pts: ReadonlyArray<readonly [number, number]>): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += (pts[j]![0] - pts[i]![0]) * (pts[j]![1] + pts[i]![1]);
  }
  return a * 0.5;
}

function pointInPolygon(x: number, y: number, poly: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function buildCap(
  loops: readonly PlaneLoop[],
  canonOf: readonly number[],
  wp: readonly number[],
  n: V3,
): CapGeometry {
  const empty: CapGeometry = { points: [], triangles: [] };
  if (loops.length === 0) return empty;

  // Orthonormal tangent basis with U × V = N.
  const helper: V3 = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : Math.abs(n[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  const uRaw: V3 = [
    helper[1] * n[2] - helper[2] * n[1],
    helper[2] * n[0] - helper[0] * n[2],
    helper[0] * n[1] - helper[1] * n[0],
  ];
  const uLen = Math.hypot(uRaw[0], uRaw[1], uRaw[2]);
  const U: V3 = [uRaw[0] / uLen, uRaw[1] / uLen, uRaw[2] / uLen];
  const V: V3 = [
    n[1] * U[2] - n[2] * U[1],
    n[2] * U[0] - n[0] * U[2],
    n[0] * U[1] - n[1] * U[0],
  ];

  interface Prepared {
    readonly work: number[];
    readonly uv: Array<[number, number]>;
    readonly area: number;
  }
  const prepared: Prepared[] = loops.map((loop) => {
    const work = loop.ids.map((id) => canonOf[id]!);
    const uv = work.map((w): [number, number] => {
      const x = wp[w * 3]!;
      const y = wp[w * 3 + 1]!;
      const z = wp[w * 3 + 2]!;
      return [x * U[0] + y * U[1] + z * U[2], x * V[0] + y * V[1] + z * V[2]];
    });
    return { work, uv, area: signedArea(uv) };
  });

  // The kept side's open edges circulate CCW (viewed from +N) around solid material, so outer
  // contours have positive area and holes negative area.
  const outers = prepared.filter((p) => p.area > 1e-10);
  const holes = prepared.filter((p) => p.area < -1e-10);
  if (outers.length === 0) return empty;

  const holesOf = new Map<Prepared, Prepared[]>();
  for (const o of outers) holesOf.set(o, []);
  for (const h of holes) {
    const probe = h.uv[0]!;
    let owner: Prepared | null = null;
    for (const o of outers) {
      if (pointInPolygon(probe[0], probe[1], o.uv) && (!owner || Math.abs(o.area) < Math.abs(owner.area))) {
        owner = o;
      }
    }
    if (owner) holesOf.get(owner)?.push(h);
  }

  const points: number[] = [];
  const triangles: number[] = [];
  for (const o of outers) {
    const hs = holesOf.get(o) ?? [];
    const ring = o.uv;
    const holeRings = hs.map((h) => h.uv);
    const tri = earclip2D(ring, holeRings);
    const base = points.length;
    points.push(...o.work);
    for (const h of hs) points.push(...h.work);
    for (let i = 0; i < tri.length; i++) triangles.push(base + tri[i]!);
  }
  return { points, triangles };
}
