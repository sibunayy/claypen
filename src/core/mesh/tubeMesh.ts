// Watertight swept tubes: centripetal Catmull-Rom spine, parallel-transport (Bishop) frames
// (no Frenet twist flips) and smooth hemispherical end caps. Used by limb, smile and pipe.
// Zero imports from three, react, or DOM APIs.

import { unitIcosphere } from './icosphere';
import {
  computeMeshBounds,
  fillUniformColors,
  recomputeAllNormals,
  type EditableMesh,
} from './editableMesh';

type V3 = [number, number, number];

export interface TubeOptions {
  /** Flat fan caps instead of hemispheres (limb `roundCaps: false`). */
  flatCaps?: boolean;
  /** Latitude rings per hemispherical cap (default derived from `radialSegments`). */
  capRings?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const normalize = (a: V3, fallback: V3 = [1, 0, 0]): V3 => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
};

/** Point on a centripetal Catmull-Rom segment p1→p2 (Barry–Goldman), `u` in 0..1. */
function centripetal(p0: V3, p1: V3, p2: V3, p3: V3, u: number): V3 {
  const t0 = 0;
  const t1 = t0 + Math.sqrt(Math.max(len(sub(p1, p0)), 1e-9));
  const t2 = t1 + Math.sqrt(Math.max(len(sub(p2, p1)), 1e-9));
  const t3 = t2 + Math.sqrt(Math.max(len(sub(p3, p2)), 1e-9));
  const t = t1 + (t2 - t1) * u;
  const lerp = (a: V3, b: V3, ta: number, tb: number): V3 => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };
  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Drops repeated (≤ 0.01 µm apart) control points; a closed loop also drops a duplicated seam point. */
export function dedupe(points: readonly (readonly [number, number, number])[], closed: boolean): V3[] {
  const out: V3[] = [];
  for (const p of points) {
    const q: V3 = [p[0], p[1], p[2]];
    const last = out[out.length - 1];
    if (!last || len(sub(q, last)) > 1e-5) out.push(q);
  }
  if (closed && out.length > 1 && len(sub(out[0]!, out[out.length - 1]!)) <= 1e-5) out.pop();
  return out;
}

/** Densely samples the centripetal Catmull-Rom spline through `pts` (open or closed). */
export function sampleSpine(pts: readonly V3[], closed: boolean, maxRadius: number): V3[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => [...p] as V3);
  const out: V3[] = [];
  const segs = closed ? n : n - 1;
  const at = (i: number): V3 => pts[((i % n) + n) % n]!;
  for (let s = 0; s < segs; s++) {
    const p1 = at(s);
    const p2 = at(s + 1);
    const p0 = closed || s > 0 ? at(s - 1) : sub(scale(p1, 2), p2);
    const p3 = closed || s + 2 < n ? at(s + 2) : sub(scale(p2, 2), p1);
    const segLen = len(sub(p2, p1));
    const samples = Math.max(2, Math.min(16, Math.ceil(segLen / Math.max(0.55 * maxRadius, 0.5))));
    for (let k = 0; k < samples; k++) out.push(centripetal(p0, p1, p2, p3, k / samples));
  }
  if (!closed) out.push([...pts[n - 1]!] as V3);
  return out;
}

/** Rotates `v` about unit `axis` by `angle` (Rodrigues). */
function rotateAbout(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, v);
  const d = dot(axis, v) * (1 - c);
  return [v[0] * c + k[0] * s + axis[0] * d, v[1] * c + k[1] * s + axis[1] * d, v[2] * c + k[2] * s + axis[2] * d];
}

interface Ring {
  /** Single vertex (pole / flat-cap centre) or `radialSegments` vertices. */
  readonly start: number;
  readonly single: boolean;
}

/**
 * Builds a closed, watertight tube mesh along `points`. Radius interpolates linearly with arc
 * length from `startRadius` to `endRadius`. `closed = true` makes a torus-like loop (no caps).
 */
export function buildTubeEditableMesh(
  points: readonly (readonly [number, number, number])[],
  startRadius: number,
  endRadius: number,
  radialSegments: number,
  colorHex: string,
  closed: boolean = false,
  options: TubeOptions = {},
): EditableMesh {
  const r0 = Math.max(0.05, startRadius);
  const r1 = Math.max(0.05, endRadius);
  const R = Math.max(3, Math.floor(radialSegments));
  const control = dedupe(points, closed);

  // Degenerate spine → a plain sphere so callers always get a valid closed mesh.
  if (control.length < 2 || (closed && control.length < 3)) {
    const c = control[0] ?? [0, 0, 0];
    return sphereAt(c, r0, colorHex);
  }

  const spine = sampleSpine(control, closed, Math.max(r0, r1));
  const M = spine.length;

  // Arc length → radius.
  const arc: number[] = [0];
  for (let i = 1; i < M; i++) arc.push(arc[i - 1]! + len(sub(spine[i]!, spine[i - 1]!)));
  const total = closed ? arc[M - 1]! + len(sub(spine[0]!, spine[M - 1]!)) : arc[M - 1]!;
  const radiusAt = (i: number): number => {
    const t = total > 1e-9 ? arc[i]! / total : 0;
    if (closed) return r0 + (r1 - r0) * (1 - Math.abs(2 * t - 1));
    return r0 + (r1 - r0) * t;
  };

  // Tangents (central differences).
  const T: V3[] = [];
  for (let i = 0; i < M; i++) {
    const a = closed ? spine[(i + M - 1) % M]! : spine[Math.max(i - 1, 0)]!;
    const b = closed ? spine[(i + 1) % M]! : spine[Math.min(i + 1, M - 1)]!;
    T.push(normalize(sub(b, a), T[i - 1] ?? [1, 0, 0]));
  }

  // Parallel-transport frames (double reflection).
  const N: V3[] = [];
  const t0 = T[0]!;
  const seedAxis: V3 = Math.abs(t0[0]) <= Math.abs(t0[1]) && Math.abs(t0[0]) <= Math.abs(t0[2])
    ? [1, 0, 0]
    : Math.abs(t0[1]) <= Math.abs(t0[2]) ? [0, 1, 0] : [0, 0, 1];
  N.push(normalize(cross(t0, seedAxis)));
  const transport = (i: number, j: number): V3 => {
    const xi = spine[i]!;
    const xj = spine[j]!;
    const v1 = sub(xj, xi);
    const c1 = dot(v1, v1);
    const ni = N[i]!;
    if (c1 < 1e-18) return ni;
    const rL = sub(ni, scale(v1, (2 / c1) * dot(v1, ni)));
    const tL = sub(T[i]!, scale(v1, (2 / c1) * dot(v1, T[i]!)));
    const v2 = sub(T[j]!, tL);
    const c2 = dot(v2, v2);
    if (c2 < 1e-18) return rL;
    return sub(rL, scale(v2, (2 / c2) * dot(v2, rL)));
  };
  for (let i = 0; i < M - 1; i++) N.push(normalize(transport(i, i + 1), N[i]!));

  if (closed) {
    // Holonomy: spread the residual twist evenly so the last ring meets the first.
    const wrapped = normalize(transport(M - 1, 0), N[M - 1]!);
    const n0 = N[0]!;
    const sinT = dot(cross(wrapped, n0), T[0]!);
    const cosT = dot(wrapped, n0);
    const theta = Math.atan2(sinT, cosT);
    for (let i = 1; i < M; i++) N[i] = rotateAbout(N[i]!, T[i]!, (theta * i) / M);
  }

  // ---- Vertices -----------------------------------------------------------------------
  const positions: number[] = [];
  const rings: Ring[] = [];
  const pushVertex = (p: V3): number => {
    positions.push(p[0], p[1], p[2]);
    return positions.length / 3 - 1;
  };
  const pushRing = (center: V3, nrm: V3, bin: V3, radius: number): Ring => {
    const start = positions.length / 3;
    for (let j = 0; j < R; j++) {
      const a = (j / R) * Math.PI * 2;
      const c = Math.cos(a) * radius;
      const s = Math.sin(a) * radius;
      positions.push(
        center[0] + nrm[0] * c + bin[0] * s,
        center[1] + nrm[1] * c + bin[1] * s,
        center[2] + nrm[2] * c + bin[2] * s,
      );
    }
    return { start, single: false };
  };
  const frame = (i: number): { n: V3; b: V3 } => {
    const n = N[i]!;
    return { n, b: normalize(cross(T[i]!, n), [0, 0, 1]) };
  };

  const capRings = Math.max(2, options.capRings ?? Math.ceil(R / 4) + 1);

  if (!closed) {
    const { n, b } = frame(0);
    const c0 = spine[0]!;
    if (options.flatCaps) {
      rings.push({ start: pushVertex(c0), single: true });
    } else {
      rings.push({ start: pushVertex(sub(c0, scale(T[0]!, r0))), single: true });
      for (let k = capRings - 1; k >= 1; k--) {
        const phi = (k / capRings) * (Math.PI / 2);
        rings.push(pushRing(sub(c0, scale(T[0]!, r0 * Math.sin(phi))), n, b, r0 * Math.cos(phi)));
      }
    }
  }
  for (let i = 0; i < M; i++) {
    const { n, b } = frame(i);
    rings.push(pushRing(spine[i]!, n, b, radiusAt(i)));
  }
  if (!closed) {
    const { n, b } = frame(M - 1);
    const cE = spine[M - 1]!;
    const tE = T[M - 1]!;
    if (options.flatCaps) {
      rings.push({ start: pushVertex(cE), single: true });
    } else {
      for (let k = 1; k <= capRings - 1; k++) {
        const phi = (k / capRings) * (Math.PI / 2);
        rings.push(pushRing([cE[0] + tE[0] * r1 * Math.sin(phi), cE[1] + tE[1] * r1 * Math.sin(phi), cE[2] + tE[2] * r1 * Math.sin(phi)], n, b, r1 * Math.cos(phi)));
      }
      rings.push({ start: pushVertex([cE[0] + tE[0] * r1, cE[1] + tE[1] * r1, cE[2] + tE[2] * r1]), single: true });
    }
  }

  // ---- Triangles ----------------------------------------------------------------------
  const tris: number[] = [];
  const link = (A: Ring, B: Ring): void => {
    for (let j = 0; j < R; j++) {
      const j1 = (j + 1) % R;
      if (A.single && !B.single) {
        tris.push(A.start, B.start + j1, B.start + j);
      } else if (!A.single && B.single) {
        tris.push(A.start + j, A.start + j1, B.start);
      } else if (!A.single && !B.single) {
        tris.push(A.start + j, A.start + j1, B.start + j);
        tris.push(A.start + j1, B.start + j1, B.start + j);
      }
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) link(rings[i]!, rings[i + 1]!);
  if (closed) link(rings[rings.length - 1]!, rings[0]!);

  const posArr = Float32Array.from(positions);
  const idx = Uint32Array.from(tris);
  return {
    positions: posArr,
    normals: recomputeAllNormals(posArr, idx),
    colors: fillUniformColors(posArr.length / 3, colorHex),
    indices: idx,
    bounds: computeMeshBounds(posArr),
  };
}

function sphereAt(center: readonly [number, number, number], radius: number, colorHex: string): EditableMesh {
  const unit = unitIcosphere(3);
  const positions = new Float32Array(unit.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = center[0] + unit.positions[i]! * radius;
    positions[i + 1] = center[1] + unit.positions[i + 1]! * radius;
    positions[i + 2] = center[2] + unit.positions[i + 2]! * radius;
  }
  const indices = unit.indices.slice();
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: fillUniformColors(positions.length / 3, colorHex),
    indices,
    bounds: computeMeshBounds(positions),
  };
}
