import type { MeshedChunk } from './surfaceNets';

/**
 * Computes seamless mesh-based normals (50/50 blend of SDF gradient and one-ring
 * area-weighted face normals) and discrete one-ring Laplacian cavity with 2 smoothing passes.
 * Eliminates sub-voxel SDF Laplacian speckle on flat faces while preserving groove/crease depth.
 */
export function computeMeshCurvatureAndNormals(chunks: readonly MeshedChunk[]): void {
  if (chunks.length === 0) return;

  // 1. Map quantized world positions to global vertex indices so chunk seams are seamless
  const posKeyToGlobal = new Map<string, number>();
  const chunkLocalToGlobal: Int32Array[] = [];
  const globalPos: number[] = [];
  const globalSdfNorm: number[] = [];
  const globalMeshNorm: number[] = [];

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx];
    if (!chunk) continue;
    const vCount = chunk.positions.length / 3;
    const map = new Int32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const x = chunk.positions[i * 3] ?? 0;
      const y = chunk.positions[i * 3 + 1] ?? 0;
      const z = chunk.positions[i * 3 + 2] ?? 0;
      const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
      let g = posKeyToGlobal.get(key);
      if (g === undefined) {
        g = globalPos.length / 3;
        posKeyToGlobal.set(key, g);
        globalPos.push(x, y, z);
        globalSdfNorm.push(
          chunk.normals[i * 3] ?? 0,
          chunk.normals[i * 3 + 1] ?? 1,
          chunk.normals[i * 3 + 2] ?? 0,
        );
        globalMeshNorm.push(0, 0, 0);
      }
      map[i] = g;
    }
    chunkLocalToGlobal.push(map);
  }

  const totalVerts = globalPos.length / 3;
  if (totalVerts === 0) return;

  // 2. Accumulate area-weighted face normals & build one-ring neighbour lists
  const neighbors: Array<Set<number>> = Array.from({ length: totalVerts }, () => new Set<number>());

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx];
    const map = chunkLocalToGlobal[cIdx];
    if (!chunk || !map) continue;

    for (let t = 0; t < chunk.indices.length; t += 3) {
      const g0 = map[chunk.indices[t] ?? 0] ?? 0;
      const g1 = map[chunk.indices[t + 1] ?? 0] ?? 0;
      const g2 = map[chunk.indices[t + 2] ?? 0] ?? 0;

      const ax = globalPos[g0 * 3] ?? 0;
      const ay = globalPos[g0 * 3 + 1] ?? 0;
      const az = globalPos[g0 * 3 + 2] ?? 0;
      const bx = globalPos[g1 * 3] ?? 0;
      const by = globalPos[g1 * 3 + 1] ?? 0;
      const bz = globalPos[g1 * 3 + 2] ?? 0;
      const cx = globalPos[g2 * 3] ?? 0;
      const cy = globalPos[g2 * 3 + 1] ?? 0;
      const cz = globalPos[g2 * 3 + 2] ?? 0;

      const fnx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const fny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const fnz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

      globalMeshNorm[g0 * 3] = (globalMeshNorm[g0 * 3] ?? 0) + fnx;
      globalMeshNorm[g0 * 3 + 1] = (globalMeshNorm[g0 * 3 + 1] ?? 0) + fny;
      globalMeshNorm[g0 * 3 + 2] = (globalMeshNorm[g0 * 3 + 2] ?? 0) + fnz;

      globalMeshNorm[g1 * 3] = (globalMeshNorm[g1 * 3] ?? 0) + fnx;
      globalMeshNorm[g1 * 3 + 1] = (globalMeshNorm[g1 * 3 + 1] ?? 0) + fny;
      globalMeshNorm[g1 * 3 + 2] = (globalMeshNorm[g1 * 3 + 2] ?? 0) + fnz;

      globalMeshNorm[g2 * 3] = (globalMeshNorm[g2 * 3] ?? 0) + fnx;
      globalMeshNorm[g2 * 3 + 1] = (globalMeshNorm[g2 * 3 + 1] ?? 0) + fny;
      globalMeshNorm[g2 * 3 + 2] = (globalMeshNorm[g2 * 3 + 2] ?? 0) + fnz;

      neighbors[g0]?.add(g1);
      neighbors[g0]?.add(g2);
      neighbors[g1]?.add(g0);
      neighbors[g1]?.add(g2);
      neighbors[g2]?.add(g0);
      neighbors[g2]?.add(g1);
    }
  }

  // 3. Blend 50% SDF gradient normal + 50% mesh normal, then normalize
  const blendedNorm = new Float32Array(totalVerts * 3);
  for (let g = 0; g < totalVerts; g++) {
    const g3 = g * 3;
    const mx = globalMeshNorm[g3] ?? 0;
    const my = globalMeshNorm[g3 + 1] ?? 0;
    const mz = globalMeshNorm[g3 + 2] ?? 0;
    const mLen = Math.hypot(mx, my, mz);

    const sx = globalSdfNorm[g3] ?? 0;
    const sy = globalSdfNorm[g3 + 1] ?? 1;
    const sz = globalSdfNorm[g3 + 2] ?? 0;

    let bx = sx;
    let by = sy;
    let bz = sz;
    if (mLen > 1e-8) {
      bx = 0.5 * sx + 0.5 * (mx / mLen);
      by = 0.5 * sy + 0.5 * (my / mLen);
      bz = 0.5 * sz + 0.5 * (mz / mLen);
    }
    const bLen = Math.hypot(bx, by, bz);
    if (bLen > 1e-8 && Number.isFinite(bLen)) {
      blendedNorm[g3] = bx / bLen;
      blendedNorm[g3 + 1] = by / bLen;
      blendedNorm[g3 + 2] = bz / bLen;
    } else {
      blendedNorm[g3] = 0;
      blendedNorm[g3 + 1] = 1;
      blendedNorm[g3 + 2] = 0;
    }
  }

  // 4. Discrete one-ring Laplacian curvature normalized by average edge length
  let cavA = new Float32Array(totalVerts);
  let cavB = new Float32Array(totalVerts);

  for (let g = 0; g < totalVerts; g++) {
    const ring = neighbors[g];
    if (!ring || ring.size === 0) continue;

    const g3 = g * 3;
    const px = globalPos[g3] ?? 0;
    const py = globalPos[g3 + 1] ?? 0;
    const pz = globalPos[g3 + 2] ?? 0;
    const nx = blendedNorm[g3] ?? 0;
    const ny = blendedNorm[g3 + 1] ?? 1;
    const nz = blendedNorm[g3 + 2] ?? 0;

    let sumProj = 0;
    let sumEdge = 0;
    for (const nb of ring) {
      const n3 = nb * 3;
      const dx = (globalPos[n3] ?? 0) - px;
      const dy = (globalPos[n3 + 1] ?? 0) - py;
      const dz = (globalPos[n3 + 2] ?? 0) - pz;
      sumProj += dx * nx + dy * ny + dz * nz;
      sumEdge += Math.hypot(dx, dy, dz);
    }

    const avgEdge = sumEdge / ring.size;
    if (avgEdge > 1e-6) {
      // Negative in concave grooves/creases, ~0 on flat faces, positive on convex ridges
      const raw = -((sumProj / ring.size) / avgEdge) * 1.8;
      cavA[g] = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    }
  }

  // 5. Two smoothing passes over the one-ring adjacency
  for (let pass = 0; pass < 2; pass++) {
    for (let g = 0; g < totalVerts; g++) {
      const ring = neighbors[g];
      if (!ring || ring.size === 0) {
        cavB[g] = cavA[g] ?? 0;
        continue;
      }
      let sumNb = 0;
      for (const nb of ring) {
        sumNb += cavA[nb] ?? 0;
      }
      const smoothed = 0.5 * (cavA[g] ?? 0) + 0.5 * (sumNb / ring.size);
      cavB[g] = Math.max(-1, Math.min(1, smoothed));
    }
    const tmp = cavA;
    cavA = cavB;
    cavB = tmp;
  }

  // 6. Write smoothed normals and cavity back into each chunk
  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx];
    const map = chunkLocalToGlobal[cIdx];
    if (!chunk || !map) continue;
    const vCount = chunk.cavity.length;
    for (let i = 0; i < vCount; i++) {
      const g = map[i] ?? 0;
      const g3 = g * 3;
      const i3 = i * 3;
      chunk.normals[i3] = blendedNorm[g3] ?? 0;
      chunk.normals[i3 + 1] = blendedNorm[g3 + 1] ?? 1;
      chunk.normals[i3 + 2] = blendedNorm[g3 + 2] ?? 0;
      chunk.cavity[i] = cavA[g] ?? 0;
    }
  }
}
