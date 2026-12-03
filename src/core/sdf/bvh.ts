// BVH-accelerated exact signed distance to an imported triangle mesh.
// Zero imports from three, react, or DOM APIs.
//
// Build once per asset (`buildMeshBvh`) and query millions of times:
//   - flat typed-array AABB tree (median-ish midpoint split, leaf <= 4 triangles)
//   - exact closest point on triangle (Ericson, Real-Time Collision Detection 5.1.5)
//   - nearest-first traversal that prunes any node whose box distance² >= best distance²
//   - sign from the angle-weighted pseudo-normal of the closest feature (Baerentzen & Aanaes) —
//     exact for closed, consistently wound meshes — with a ray-cast parity fallback for
//     grazing / ambiguous hits and for meshes that are not closed.

import type { AABB } from './aabb';

export interface MeshBVH {
  readonly assetId: string;
  readonly triangleCount: number;
  readonly vertexCount: number;
  readonly nodeCount: number;
  /** Tight AABB of the mesh in its own (asset) space. */
  readonly bounds: AABB;
  /** True when every edge is shared by exactly two triangles (a closed 2-manifold). */
  readonly closed: boolean;
  /** Signed volume (mm³): positive for outward CCW winding. Sign flips inside/outside if negative. */
  readonly signedVolume: number;
  /** Exact unsigned distance to the surface. */
  queryDistance(px: number, py: number, pz: number): number;
  /** Exact signed distance: negative inside, positive outside. */
  querySignedDistance(px: number, py: number, pz: number): number;
  /** True when per-vertex colours were supplied (painted sculpted meshes). */
  readonly hasColours: boolean;
  /**
   * Writes the barycentric-interpolated vertex colour (sRGB 0..1) at the surface point closest to
   * (px, py, pz) into `out`. Returns false (and leaves `out` alone) when the mesh has no colours.
   */
  queryColour(px: number, py: number, pz: number, out: [number, number, number]): boolean;
}

const LEAF_SIZE = 4;
const MAX_STACK = 96;

/** Closest-feature codes returned by `closestPointOnTriangle`. */
const REGION_FACE = 0;
const REGION_VERT_A = 1;
const REGION_VERT_B = 2;
const REGION_VERT_C = 3;
const REGION_EDGE_AB = 4;
const REGION_EDGE_BC = 5;
const REGION_EDGE_CA = 6;

interface ClosestHit {
  distSq: number;
  x: number;
  y: number;
  z: number;
  region: number;
}

/**
 * Exact closest point on triangle (a, b, c) to p using Ericson's Voronoi-region walk.
 * Writes the point, squared distance and the feature region into `out`.
 */
export function closestPointOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: ClosestHit,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let qx: number;
  let qy: number;
  let qz: number;
  let region: number;

  if (d1 <= 0 && d2 <= 0) {
    qx = ax; qy = ay; qz = az;
    region = REGION_VERT_A;
  } else {
    const bpx = px - bx;
    const bpy = py - by;
    const bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) {
      qx = bx; qy = by; qz = bz;
      region = REGION_VERT_B;
    } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3);
        qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v;
        region = REGION_EDGE_AB;
      } else {
        const cpx = px - cx;
        const cpy = py - cy;
        const cpz = pz - cz;
        const d5 = abx * cpx + aby * cpy + abz * cpz;
        const d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) {
          qx = cx; qy = cy; qz = cz;
          region = REGION_VERT_C;
        } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) {
            const w = d2 / (d2 - d6);
            qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w;
            region = REGION_EDGE_CA;
          } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
              qx = bx + (cx - bx) * w; qy = by + (cy - by) * w; qz = bz + (cz - bz) * w;
              region = REGION_EDGE_BC;
            } else {
              const denom = 1 / (va + vb + vc);
              const v = vb * denom;
              const w = vc * denom;
              qx = ax + abx * v + acx * w;
              qy = ay + aby * v + acy * w;
              qz = az + abz * v + acz * w;
              region = REGION_FACE;
            }
          }
        }
      }
    }
  }

  const dx = px - qx;
  const dy = py - qy;
  const dz = pz - qz;
  out.x = qx;
  out.y = qy;
  out.z = qz;
  out.distSq = dx * dx + dy * dy + dz * dz;
  out.region = region;
}

/** Squared distance from a point to an AABB (0 inside). */
function boxDistSq(
  px: number, py: number, pz: number,
  bounds: Float32Array, o: number,
): number {
  const dx = Math.max((bounds[o] ?? 0) - px, 0, px - (bounds[o + 3] ?? 0));
  const dy = Math.max((bounds[o + 1] ?? 0) - py, 0, py - (bounds[o + 4] ?? 0));
  const dz = Math.max((bounds[o + 2] ?? 0) - pz, 0, pz - (bounds[o + 5] ?? 0));
  return dx * dx + dy * dy + dz * dz;
}

interface BuiltTree {
  /** 6 floats per node: minX minY minZ maxX maxY maxZ (padded outward so f32 rounding is conservative). */
  readonly bounds: Float32Array;
  /** Internal: index of the FIRST child (second = +1). Leaf: first slot in `order`. */
  readonly first: Int32Array;
  /** 0 for internal nodes, triangle count for leaves. */
  readonly count: Int32Array;
  /** Triangle ids permuted so every leaf owns a contiguous run. */
  readonly order: Uint32Array;
  readonly nodeCount: number;
}

function buildTree(positions: Float32Array, indices: Uint32Array, triCount: number): BuiltTree {
  const maxNodes = Math.max(1, 2 * triCount);
  const bounds = new Float32Array(maxNodes * 6);
  const first = new Int32Array(maxNodes);
  const count = new Int32Array(maxNodes);
  const order = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i++) order[i] = i;

  // Per-triangle AABB + centroid (f64 scratch keeps the build exact before padding).
  const triMin = new Float64Array(triCount * 3);
  const triMax = new Float64Array(triCount * 3);
  const centroid = new Float64Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = (indices[t * 3] ?? 0) * 3;
    const i1 = (indices[t * 3 + 1] ?? 0) * 3;
    const i2 = (indices[t * 3 + 2] ?? 0) * 3;
    for (let k = 0; k < 3; k++) {
      const a = positions[i0 + k] ?? 0;
      const b = positions[i1 + k] ?? 0;
      const c = positions[i2 + k] ?? 0;
      const lo = Math.min(a, b, c);
      const hi = Math.max(a, b, c);
      triMin[t * 3 + k] = lo;
      triMax[t * 3 + k] = hi;
      centroid[t * 3 + k] = (a + b + c) / 3;
    }
  }

  let nodeCount = 1;
  const stack: number[] = [0, 0, triCount];

  const writeBounds = (node: number, start: number, end: number): void => {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const t = (order[i] ?? 0) * 3;
      minX = Math.min(minX, triMin[t] ?? 0);
      minY = Math.min(minY, triMin[t + 1] ?? 0);
      minZ = Math.min(minZ, triMin[t + 2] ?? 0);
      maxX = Math.max(maxX, triMax[t] ?? 0);
      maxY = Math.max(maxY, triMax[t + 1] ?? 0);
      maxZ = Math.max(maxZ, triMax[t + 2] ?? 0);
    }
    const o = node * 6;
    // Pad outward by a hair so Float32 rounding can never shave a triangle off its own box.
    const pad = (v: number): number => 1e-6 + Math.abs(v) * 1.2e-7 * 2;
    bounds[o] = minX - pad(minX);
    bounds[o + 1] = minY - pad(minY);
    bounds[o + 2] = minZ - pad(minZ);
    bounds[o + 3] = maxX + pad(maxX);
    bounds[o + 4] = maxY + pad(maxY);
    bounds[o + 5] = maxZ + pad(maxZ);
  };

  while (stack.length > 0) {
    const end = stack.pop() ?? 0;
    const start = stack.pop() ?? 0;
    const node = stack.pop() ?? 0;
    writeBounds(node, start, end);
    const n = end - start;
    if (n <= LEAF_SIZE) {
      first[node] = start;
      count[node] = n;
      continue;
    }

    // Split on the longest centroid axis at the centroid-box midpoint.
    let cMinX = Infinity;
    let cMinY = Infinity;
    let cMinZ = Infinity;
    let cMaxX = -Infinity;
    let cMaxY = -Infinity;
    let cMaxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const t = (order[i] ?? 0) * 3;
      const x = centroid[t] ?? 0;
      const y = centroid[t + 1] ?? 0;
      const z = centroid[t + 2] ?? 0;
      if (x < cMinX) cMinX = x;
      if (y < cMinY) cMinY = y;
      if (z < cMinZ) cMinZ = z;
      if (x > cMaxX) cMaxX = x;
      if (y > cMaxY) cMaxY = y;
      if (z > cMaxZ) cMaxZ = z;
    }
    const ex = cMaxX - cMinX;
    const ey = cMaxY - cMinY;
    const ez = cMaxZ - cMinZ;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const mid = 0.5 * ((axis === 0 ? cMinX + cMaxX : axis === 1 ? cMinY + cMaxY : cMinZ + cMaxZ));

    let i = start;
    let j = end - 1;
    while (i <= j) {
      const ci = centroid[(order[i] ?? 0) * 3 + axis] ?? 0;
      if (ci < mid) {
        i++;
      } else {
        const tmp = order[i] ?? 0;
        order[i] = order[j] ?? 0;
        order[j] = tmp;
        j--;
      }
    }
    let split = i;
    if (split === start || split === end) {
      // Degenerate (identical centroids on this axis): fall back to an index-median split.
      split = start + (n >> 1);
    }

    const left = nodeCount;
    nodeCount += 2;
    first[node] = left;
    count[node] = 0;
    stack.push(left, start, split);
    stack.push(left + 1, split, end);
  }

  return { bounds, first, count, order, nodeCount };
}

interface Topology {
  readonly closed: boolean;
  readonly signedVolume: number;
  /** Unit face normals (3 per triangle). */
  readonly faceNormals: Float32Array;
  /** Angle-weighted vertex pseudo-normals, unnormalised (3 per vertex). */
  readonly vertexNormals: Float32Array;
  /** Per triangle, 3 edges (AB, BC, CA) x 3: sum of the two adjacent unit face normals. */
  readonly edgeNormals: Float32Array;
}

function buildTopology(positions: Float32Array, indices: Uint32Array, triCount: number): Topology {
  const vertexCount = positions.length / 3;
  const faceNormals = new Float32Array(triCount * 3);
  const vertexNormals = new Float32Array(vertexCount * 3);
  const edgeNormals = new Float32Array(triCount * 9);
  let signedVolume = 0;

  // edge key -> [slot of first owner, count]; second owner accumulates into both slots.
  const edgeFirstSlot = new Map<number, number>();
  const edgeUse = new Map<number, number>();
  const stride = vertexCount + 1;

  for (let t = 0; t < triCount; t++) {
    const v0 = indices[t * 3] ?? 0;
    const v1 = indices[t * 3 + 1] ?? 0;
    const v2 = indices[t * 3 + 2] ?? 0;
    const ax = positions[v0 * 3] ?? 0;
    const ay = positions[v0 * 3 + 1] ?? 0;
    const az = positions[v0 * 3 + 2] ?? 0;
    const bx = positions[v1 * 3] ?? 0;
    const by = positions[v1 * 3 + 1] ?? 0;
    const bz = positions[v1 * 3 + 2] ?? 0;
    const cx = positions[v2 * 3] ?? 0;
    const cy = positions[v2 * 3 + 1] ?? 0;
    const cz = positions[v2 * 3 + 2] ?? 0;

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-20) {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    } else {
      nx = 0;
      ny = 0;
      nz = 0;
    }
    faceNormals[t * 3] = nx;
    faceNormals[t * 3 + 1] = ny;
    faceNormals[t * 3 + 2] = nz;

    // Signed volume via the divergence theorem (a · (b × c) / 6).
    signedVolume +=
      (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;

    // Angle-weighted vertex normals.
    const angleAt = (ux: number, uy: number, uz: number, wx: number, wy: number, wz: number): number => {
      const ul = Math.hypot(ux, uy, uz);
      const wl = Math.hypot(wx, wy, wz);
      if (ul < 1e-20 || wl < 1e-20) return 0;
      const d = (ux * wx + uy * wy + uz * wz) / (ul * wl);
      return Math.acos(d < -1 ? -1 : d > 1 ? 1 : d);
    };
    const bcx = cx - bx;
    const bcy = cy - by;
    const bcz = cz - bz;
    const angles = [
      angleAt(abx, aby, abz, acx, acy, acz),
      angleAt(-abx, -aby, -abz, bcx, bcy, bcz),
      angleAt(-acx, -acy, -acz, -bcx, -bcy, -bcz),
    ];
    const verts = [v0, v1, v2];
    for (let k = 0; k < 3; k++) {
      const v = (verts[k] ?? 0) * 3;
      const a = angles[k] ?? 0;
      vertexNormals[v] = (vertexNormals[v] ?? 0) + nx * a;
      vertexNormals[v + 1] = (vertexNormals[v + 1] ?? 0) + ny * a;
      vertexNormals[v + 2] = (vertexNormals[v + 2] ?? 0) + nz * a;
    }

    // Edge pseudo-normals (edge e joins verts[e] -> verts[(e + 1) % 3]).
    for (let e = 0; e < 3; e++) {
      const a = verts[e] ?? 0;
      const b = verts[(e + 1) % 3] ?? 0;
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = lo * stride + hi;
      const slot = t * 9 + e * 3;
      edgeNormals[slot] = nx;
      edgeNormals[slot + 1] = ny;
      edgeNormals[slot + 2] = nz;
      const owner = edgeFirstSlot.get(key);
      if (owner === undefined) {
        edgeFirstSlot.set(key, slot);
        edgeUse.set(key, 1);
      } else {
        edgeUse.set(key, (edgeUse.get(key) ?? 1) + 1);
        // Share the sum between both slots so either owner sees the combined normal.
        const sx = (edgeNormals[owner] ?? 0) + nx;
        const sy = (edgeNormals[owner + 1] ?? 0) + ny;
        const sz = (edgeNormals[owner + 2] ?? 0) + nz;
        edgeNormals[owner] = sx;
        edgeNormals[owner + 1] = sy;
        edgeNormals[owner + 2] = sz;
        edgeNormals[slot] = sx;
        edgeNormals[slot + 1] = sy;
        edgeNormals[slot + 2] = sz;
      }
    }
  }

  let closed = triCount > 0;
  for (const uses of edgeUse.values()) {
    if (uses !== 2) {
      closed = false;
      break;
    }
  }
  return { closed, signedVolume, faceNormals, vertexNormals, edgeNormals };
}

// Fixed, irrational-ish ray direction: avoids axis-aligned edge/vertex grazing on CAD-style meshes.
const RAY_DX = 0.5773502691896258 * 0.97;
const RAY_DY = 0.5773502691896258 * 0.61;
const RAY_DZ = 0.5773502691896258 * 1.13;
const RAY_LEN = Math.hypot(RAY_DX, RAY_DY, RAY_DZ);
const RAY_X = RAY_DX / RAY_LEN;
const RAY_Y = RAY_DY / RAY_LEN;
const RAY_Z = RAY_DZ / RAY_LEN;

/**
 * Builds the acceleration structure for one imported mesh. `positions` / `indices` are retained
 * by reference (never copied or mutated), so the caller may share them with the asset store.
 */
export function buildMeshBvh(
  assetId: string,
  positions: Float32Array,
  indices: Uint32Array,
  vertexColours?: Float32Array,
): MeshBVH {
  const triCount = Math.floor(indices.length / 3);
  const vertexCount = Math.floor(positions.length / 3);
  const colours =
    vertexColours && vertexColours.length === vertexCount * 3 && vertexCount > 0 ? vertexColours : undefined;
  const tree = buildTree(positions, indices, triCount);
  const topo = buildTopology(positions, indices, triCount);
  const { bounds: nb, first, count, order } = tree;

  const orientation = topo.signedVolume < 0 ? -1 : 1;
  const rootMin: [number, number, number] = [nb[0] ?? 0, nb[1] ?? 0, nb[2] ?? 0];
  const rootMax: [number, number, number] = [nb[3] ?? 0, nb[4] ?? 0, nb[5] ?? 0];
  const meshBounds: AABB = triCount > 0 ? { min: rootMin, max: rootMax } : { min: [0, 0, 0], max: [0, 0, 0] };

  const hit: ClosestHit = { distSq: 0, x: 0, y: 0, z: 0, region: 0 };
  const stackNode = new Int32Array(MAX_STACK);
  const stackDist = new Float64Array(MAX_STACK);

  /** Nearest-first traversal; returns the closest triangle id (or -1) and leaves its hit in `best`. */
  const best: ClosestHit = { distSq: Infinity, x: 0, y: 0, z: 0, region: 0 };
  const nearest = (px: number, py: number, pz: number): number => {
    best.distSq = Infinity;
    let bestTri = -1;
    if (triCount === 0) return -1;
    let sp = 0;
    stackNode[0] = 0;
    stackDist[0] = boxDistSq(px, py, pz, nb, 0);
    sp = 1;
    while (sp > 0) {
      sp--;
      if ((stackDist[sp] ?? 0) >= best.distSq) continue;
      const node = stackNode[sp] ?? 0;
      const n = count[node] ?? 0;
      if (n > 0) {
        const start = first[node] ?? 0;
        for (let k = start; k < start + n; k++) {
          const t = order[k] ?? 0;
          const i0 = (indices[t * 3] ?? 0) * 3;
          const i1 = (indices[t * 3 + 1] ?? 0) * 3;
          const i2 = (indices[t * 3 + 2] ?? 0) * 3;
          closestPointOnTriangle(
            px, py, pz,
            positions[i0] ?? 0, positions[i0 + 1] ?? 0, positions[i0 + 2] ?? 0,
            positions[i1] ?? 0, positions[i1 + 1] ?? 0, positions[i1 + 2] ?? 0,
            positions[i2] ?? 0, positions[i2 + 1] ?? 0, positions[i2 + 2] ?? 0,
            hit,
          );
          if (hit.distSq < best.distSq) {
            best.distSq = hit.distSq;
            best.x = hit.x;
            best.y = hit.y;
            best.z = hit.z;
            best.region = hit.region;
            bestTri = t;
          }
        }
      } else {
        const l = first[node] ?? 0;
        const dl = boxDistSq(px, py, pz, nb, l * 6);
        const dr = boxDistSq(px, py, pz, nb, (l + 1) * 6);
        // Push the farther child first so the nearer one is popped (visited) first.
        if (dl <= dr) {
          if (dr < best.distSq && sp < MAX_STACK - 2) {
            stackNode[sp] = l + 1;
            stackDist[sp++] = dr;
          }
          if (dl < best.distSq && sp < MAX_STACK - 2) {
            stackNode[sp] = l;
            stackDist[sp++] = dl;
          }
        } else {
          if (dl < best.distSq && sp < MAX_STACK - 2) {
            stackNode[sp] = l;
            stackDist[sp++] = dl;
          }
          if (dr < best.distSq && sp < MAX_STACK - 2) {
            stackNode[sp] = l + 1;
            stackDist[sp++] = dr;
          }
        }
      }
    }
    return bestTri;
  };

  /** Ray-cast parity along a fixed direction: odd crossings = inside. */
  const insideByParity = (px: number, py: number, pz: number): boolean => {
    if (triCount === 0) return false;
    const invX = 1 / RAY_X;
    const invY = 1 / RAY_Y;
    const invZ = 1 / RAY_Z;
    let crossings = 0;
    let sp = 0;
    stackNode[sp++] = 0;
    while (sp > 0) {
      const node = stackNode[--sp] ?? 0;
      const o = node * 6;
      // Slab test against the node box for t in [0, inf).
      let t0 = 0;
      let t1 = Infinity;
      const lox = ((nb[o] ?? 0) - px) * invX;
      const hix = ((nb[o + 3] ?? 0) - px) * invX;
      t0 = Math.max(t0, Math.min(lox, hix));
      t1 = Math.min(t1, Math.max(lox, hix));
      const loy = ((nb[o + 1] ?? 0) - py) * invY;
      const hiy = ((nb[o + 4] ?? 0) - py) * invY;
      t0 = Math.max(t0, Math.min(loy, hiy));
      t1 = Math.min(t1, Math.max(loy, hiy));
      const loz = ((nb[o + 2] ?? 0) - pz) * invZ;
      const hiz = ((nb[o + 5] ?? 0) - pz) * invZ;
      t0 = Math.max(t0, Math.min(loz, hiz));
      t1 = Math.min(t1, Math.max(loz, hiz));
      if (t0 > t1) continue;

      const n = count[node] ?? 0;
      if (n === 0) {
        const l = first[node] ?? 0;
        if (sp < MAX_STACK - 2) {
          stackNode[sp++] = l;
          stackNode[sp++] = l + 1;
        }
        continue;
      }
      const start = first[node] ?? 0;
      for (let k = start; k < start + n; k++) {
        const t = order[k] ?? 0;
        const i0 = (indices[t * 3] ?? 0) * 3;
        const i1 = (indices[t * 3 + 1] ?? 0) * 3;
        const i2 = (indices[t * 3 + 2] ?? 0) * 3;
        const ax = positions[i0] ?? 0;
        const ay = positions[i0 + 1] ?? 0;
        const az = positions[i0 + 2] ?? 0;
        const e1x = (positions[i1] ?? 0) - ax;
        const e1y = (positions[i1 + 1] ?? 0) - ay;
        const e1z = (positions[i1 + 2] ?? 0) - az;
        const e2x = (positions[i2] ?? 0) - ax;
        const e2y = (positions[i2 + 1] ?? 0) - ay;
        const e2z = (positions[i2 + 2] ?? 0) - az;
        // Moller-Trumbore
        const hx = RAY_Y * e2z - RAY_Z * e2y;
        const hy = RAY_Z * e2x - RAY_X * e2z;
        const hz = RAY_X * e2y - RAY_Y * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-14) continue;
        const invDet = 1 / det;
        const sx = px - ax;
        const sy = py - ay;
        const sz = pz - az;
        const u = (sx * hx + sy * hy + sz * hz) * invDet;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (RAY_X * qx + RAY_Y * qy + RAY_Z * qz) * invDet;
        if (v < 0 || u + v > 1) continue;
        const tHit = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (tHit > 1e-9) crossings++;
      }
    }
    return (crossings & 1) === 1;
  };

  const distance = (px: number, py: number, pz: number): number => {
    if (nearest(px, py, pz) < 0) return 1e6;
    return Math.sqrt(best.distSq);
  };

  const signed = (px: number, py: number, pz: number): number => {
    const tri = nearest(px, py, pz);
    if (tri < 0) return 1e6;
    const dist = Math.sqrt(best.distSq);

    const outsideBox =
      px < rootMin[0] || px > rootMax[0] ||
      py < rootMin[1] || py > rootMax[1] ||
      pz < rootMin[2] || pz > rootMax[2];
    if (outsideBox) return dist;
    if (dist < 1e-9) return 0;

    if (topo.closed) {
      let nx: number;
      let ny: number;
      let nz: number;
      const region = best.region;
      if (region === REGION_FACE) {
        nx = topo.faceNormals[tri * 3] ?? 0;
        ny = topo.faceNormals[tri * 3 + 1] ?? 0;
        nz = topo.faceNormals[tri * 3 + 2] ?? 0;
      } else if (region >= REGION_VERT_A && region <= REGION_VERT_C) {
        const corner = region - REGION_VERT_A;
        const v = (indices[tri * 3 + corner] ?? 0) * 3;
        nx = topo.vertexNormals[v] ?? 0;
        ny = topo.vertexNormals[v + 1] ?? 0;
        nz = topo.vertexNormals[v + 2] ?? 0;
      } else {
        const edge = region - REGION_EDGE_AB; // AB=0, BC=1, CA=2
        const slot = tri * 9 + edge * 3;
        nx = topo.edgeNormals[slot] ?? 0;
        ny = topo.edgeNormals[slot + 1] ?? 0;
        nz = topo.edgeNormals[slot + 2] ?? 0;
      }
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-12) {
        const dot =
          ((px - best.x) * nx + (py - best.y) * ny + (pz - best.z) * nz) / (nLen * dist);
        // Confident pseudo-normal verdict unless the point grazes the feature's tangent plane.
        if (Math.abs(dot) > 1e-4) return (dot * orientation < 0 ? -1 : 1) * dist;
      }
    }
    return insideByParity(px, py, pz) ? -dist : dist;
  };

  /** Barycentric vertex colour at the closest surface point (see `MeshBVH.queryColour`). */
  const colourAt = (px: number, py: number, pz: number, out: [number, number, number]): boolean => {
    if (!colours) return false;
    const tri = nearest(px, py, pz);
    if (tri < 0) return false;
    const v0 = indices[tri * 3] ?? 0;
    const v1 = indices[tri * 3 + 1] ?? 0;
    const v2 = indices[tri * 3 + 2] ?? 0;
    const ax = positions[v0 * 3] ?? 0;
    const ay = positions[v0 * 3 + 1] ?? 0;
    const az = positions[v0 * 3 + 2] ?? 0;
    const e1x = (positions[v1 * 3] ?? 0) - ax;
    const e1y = (positions[v1 * 3 + 1] ?? 0) - ay;
    const e1z = (positions[v1 * 3 + 2] ?? 0) - az;
    const e2x = (positions[v2 * 3] ?? 0) - ax;
    const e2y = (positions[v2 * 3 + 1] ?? 0) - ay;
    const e2z = (positions[v2 * 3 + 2] ?? 0) - az;
    const qx = best.x - ax;
    const qy = best.y - ay;
    const qz = best.z - az;
    const d00 = e1x * e1x + e1y * e1y + e1z * e1z;
    const d01 = e1x * e2x + e1y * e2y + e1z * e2z;
    const d11 = e2x * e2x + e2y * e2y + e2z * e2z;
    const d20 = qx * e1x + qy * e1y + qz * e1z;
    const d21 = qx * e2x + qy * e2y + qz * e2z;
    const denom = d00 * d11 - d01 * d01;
    let v = 0;
    let w = 0;
    if (Math.abs(denom) > 1e-20) {
      v = (d11 * d20 - d01 * d21) / denom;
      w = (d00 * d21 - d01 * d20) / denom;
    }
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    w = w < 0 ? 0 : w > 1 ? 1 : w;
    if (v + w > 1) {
      const s = 1 / (v + w);
      v *= s;
      w *= s;
    }
    const u = 1 - v - w;
    out[0] = u * (colours[v0 * 3] ?? 0) + v * (colours[v1 * 3] ?? 0) + w * (colours[v2 * 3] ?? 0);
    out[1] = u * (colours[v0 * 3 + 1] ?? 0) + v * (colours[v1 * 3 + 1] ?? 0) + w * (colours[v2 * 3 + 1] ?? 0);
    out[2] = u * (colours[v0 * 3 + 2] ?? 0) + v * (colours[v1 * 3 + 2] ?? 0) + w * (colours[v2 * 3 + 2] ?? 0);
    return true;
  };

  return {
    assetId,
    triangleCount: triCount,
    vertexCount,
    nodeCount: tree.nodeCount,
    bounds: meshBounds,
    closed: topo.closed,
    signedVolume: topo.signedVolume,
    queryDistance: distance,
    querySignedDistance: signed,
    hasColours: colours !== undefined,
    queryColour: colourAt,
  };
}
