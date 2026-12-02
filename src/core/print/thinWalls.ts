// Thin-wall detection by probing the SDF inward from every sampled surface vertex.
// Zero imports from three, react, or DOM APIs.

import type { PrintMesh } from './printMesh';

/** Walls thinner than this (mm) are flagged as fragile. */
export const THIN_WALL_MM = 2.0;
/** Inward probe distances (mm) along -normal. */
export const THIN_PROBE_STEPS_MM: readonly number[] = [0.5, 1.0, 1.5, 1.95];

/** Field must be this far outside (mm) to count as having left the solid. */
const EXIT_EPS = 0.02;
/** The exit surface must face back toward the probe origin at least this much (cos of angle). */
const OPPOSING_COS = -0.35;
const GRADIENT_EPS = 0.1;

export interface ThinWallReport {
  readonly ok: boolean;
  /** Thinnest wall found (mm), or `null` when nothing under the threshold was found. */
  readonly minThicknessMm: number | null;
  readonly thinVertexCount: number;
  /** Indices (into the print mesh) of the flagged vertices. */
  readonly thinWallVertexIndices: Uint32Array;
  /** Packed xyz of the flagged vertices (print space) for translucent amber/coral highlighting. */
  readonly thinWallPositions: Float32Array;
  /** How many surface vertices were actually probed (a stride caps this on huge meshes). */
  readonly probedVertexCount: number;
}

export interface ThinWallOptions {
  /** Upper bound on probed vertices; a uniform stride is applied above it. Default 40 000. */
  readonly maxProbeVertices?: number;
  readonly thresholdMm?: number;
}

export type SdfFn = (x: number, y: number, z: number) => number;

/** Probes inward from every (sampled) vertex and flags those whose opposite wall is < 2 mm away. */
export function detectThinWalls(
  mesh: PrintMesh,
  sdf: SdfFn,
  options: ThinWallOptions = {},
): ThinWallReport {
  const threshold = options.thresholdMm ?? THIN_WALL_MM;
  const maxProbe = Math.max(1, options.maxProbeVertices ?? 40_000);
  const vertexCount = mesh.vertexCount;
  const stride = Math.max(1, Math.ceil(vertexCount / maxProbe));
  const steps = THIN_PROBE_STEPS_MM.filter((s) => s < threshold);

  const flagged: number[] = [];
  let minThickness = Infinity;
  let probed = 0;

  for (let v = 0; v < vertexCount; v += stride) {
    const px = mesh.positions[v * 3] ?? 0;
    const py = mesh.positions[v * 3 + 1] ?? 0;
    const pz = mesh.positions[v * 3 + 2] ?? 0;
    let nx = mesh.normals[v * 3] ?? 0;
    let ny = mesh.normals[v * 3 + 1] ?? 0;
    let nz = mesh.normals[v * 3 + 2] ?? 0;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-6) continue;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
    probed++;

    let prevS = 0;
    for (const s of steps) {
      const d = sdf(px - nx * s, py - ny * s, pz - nz * s);
      if (d > EXIT_EPS) {
        // Bracket [prevS (inside), s (outside)] → bisect the exit distance.
        let lo = prevS;
        let hi = s;
        for (let it = 0; it < 6; it++) {
          const mid = 0.5 * (lo + hi);
          if (sdf(px - nx * mid, py - ny * mid, pz - nz * mid) > 0) hi = mid;
          else lo = mid;
        }
        const exit = 0.5 * (lo + hi);
        if (exit < threshold && opposesProbe(sdf, px - nx * exit, py - ny * exit, pz - nz * exit, nx, ny, nz)) {
          flagged.push(v);
          if (exit < minThickness) minThickness = exit;
        }
        break;
      }
      prevS = s;
    }
  }

  const thinWallVertexIndices = Uint32Array.from(flagged);
  const thinWallPositions = new Float32Array(flagged.length * 3);
  for (let i = 0; i < flagged.length; i++) {
    const v = flagged[i] ?? 0;
    thinWallPositions[i * 3] = mesh.positions[v * 3] ?? 0;
    thinWallPositions[i * 3 + 1] = mesh.positions[v * 3 + 1] ?? 0;
    thinWallPositions[i * 3 + 2] = mesh.positions[v * 3 + 2] ?? 0;
  }

  return {
    ok: flagged.length === 0,
    minThicknessMm: flagged.length === 0 ? null : minThickness,
    thinVertexCount: flagged.length,
    thinWallVertexIndices,
    thinWallPositions,
    probedVertexCount: probed,
  };
}

/**
 * True when the surface at the exit point faces back toward the probe origin (a genuine
 * opposing wall) rather than grazing past it at a shallow tangent.
 */
function opposesProbe(
  sdf: SdfFn,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
): boolean {
  const gx = sdf(x + GRADIENT_EPS, y, z) - sdf(x - GRADIENT_EPS, y, z);
  const gy = sdf(x, y + GRADIENT_EPS, z) - sdf(x, y - GRADIENT_EPS, z);
  const gz = sdf(x, y, z + GRADIENT_EPS) - sdf(x, y, z - GRADIENT_EPS);
  const gLen = Math.hypot(gx, gy, gz);
  if (gLen < 1e-9) return true;
  return (gx * nx + gy * ny + gz * nz) / gLen < OPPOSING_COS;
}
