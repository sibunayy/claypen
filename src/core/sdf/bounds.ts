// Tight local / world bounds for every part kind.
// Zero imports from three, react, or DOM APIs.

import { rotationMatrixOf, type Vec3 } from '../geometry/transforms';
import { importedMeshLocalBox } from './importedMesh';
import { pipeAsLimbParams } from './pipe';
import { limbPointRadii, limbRadii } from './limb';
import { resolveEyeGeometry } from './eyes';
import type { AABB } from './aabb';
import { MAX_TAPER, resolveSideProfile } from './primitives';
import { computeSculptBounds } from './sculptField';
import type { SculptFieldData } from './sculptTypes';
import { sampleSmileArc, smileRadius } from './smile';
import type { ScenePart } from './types';

export interface WorldBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** Axis-aligned box in a part's own (unscaled, unrotated) local space. */
export interface LocalBox {
  min: Vec3;
  max: Vec3;
}

const EMPTY_BOUNDS: WorldBounds = { minX: -10, minY: -2, minZ: -10, maxX: 10, maxY: 10, maxZ: 10 };

function expandBox(box: LocalBox, pad: number): LocalBox {
  return {
    min: [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad],
    max: [box.max[0] + pad, box.max[1] + pad, box.max[2] + pad],
  };
}

function boxOfPoints(points: readonly (readonly [number, number, number])[]): LocalBox {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  }
  if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/** Largest silhouette scale factor the taper can reach (flare), ≥ 1. */
function flareFactor(part: ScenePart): number {
  const f = part.params.frontTaper ?? 0;
  const b = part.params.backTaper ?? 0;
  const clamp = (t: number): number => Math.max(-MAX_TAPER, Math.min(MAX_TAPER, t));
  return Math.max(1, 1 - clamp(f), 1 - clamp(b));
}

/**
 * Local-space bounding box of a part (before scale / rotation / translation).
 * The 9 parametric shapes keep the exact conservative M2 extents (centred box).
 */
export function computeLocalBox(part: ScenePart): LocalBox {
  const p = part.params;
  switch (part.shape) {
    case 'freehand': {
      const contour = p.contour;
      const flare = flareFactor(part);
      const prof = resolveSideProfile(p);
      if (!contour || contour.length === 0) {
        const r = p.radius * flare;
        return { min: [-r, -r, -prof.back], max: [r, r, prof.front] };
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const c of contour) {
        if (c[0] < minX) minX = c[0];
        if (c[1] < minY) minY = c[1];
        if (c[0] > maxX) maxX = c[0];
        if (c[1] > maxY) maxY = c[1];
      }
      // Scaling about the local Z axis: extremes scale away from origin when flaring.
      return {
        min: [Math.min(minX, minX * flare), Math.min(minY, minY * flare), -prof.back],
        max: [Math.max(maxX, maxX * flare), Math.max(maxY, maxY * flare), prof.front],
      };
    }
    case 'limb': {
      const spine = p.spine ?? [];
      const { r0, r1 } = limbRadii(p);
      const rMax = Math.max(...limbPointRadii(spine, r0, r1), r0, r1);
      return expandBox(boxOfPoints(spine), rMax);
    }
    case 'pipe': {
      const limb = pipeAsLimbParams(p);
      const spine = limb.spine ?? [];
      const { r0, r1 } = limbRadii(limb);
      const rMax = Math.max(...limbPointRadii(spine, r0, r1), r0, r1);
      return expandBox(boxOfPoints(spine), rMax);
    }
    case 'eyes': {
      const g = resolveEyeGeometry(p);
      const hx = g.spacing * 0.5 + g.radius;
      return {
        min: [-hx, -g.radius, g.centreZ - g.depth],
        max: [hx, g.radius, g.centreZ + g.depth],
      };
    }
    case 'smile': {
      return expandBox(boxOfPoints(sampleSmileArc(p)), smileRadius(p));
    }
    case 'importedMesh':
    case 'sculptedMesh': {
      const box = importedMeshLocalBox(p);
      return { min: box.min, max: box.max };
    }
    default: {
      const flare = flareFactor(part);
      const lx = (p.radius + p.roundness) * flare;
      const ly = ((p.height ?? p.radius) + p.roundness) * flare;
      const front = p.frontThickness ?? p.halfThickness;
      const back = p.backThickness ?? p.halfThickness;
      const lzFront = front + p.roundness;
      const lzBack = back + p.roundness;
      return { min: [-lx, -ly, -lzBack], max: [lx, ly, lzFront] };
    }
  }
}

/**
 * Tight world AABB of a single part (any operation), including its X mirror when `mirrorX`.
 * `padMm` grows the box uniformly (e.g. melt radius or mesh padding).
 */
export function computePartBounds(part: ScenePart, padMm: number = 0): WorldBounds {
  const box = computeLocalBox(part);
  const sx = part.transform.scale[0];
  const sy = part.transform.scale[1];
  const sz = part.transform.scale[2];

  // Scaled half extents and centre in local axes.
  const hx = ((box.max[0] - box.min[0]) * 0.5) * sx;
  const hy = ((box.max[1] - box.min[1]) * 0.5) * sy;
  const hz = ((box.max[2] - box.min[2]) * 0.5) * sz;
  const cx = ((box.max[0] + box.min[0]) * 0.5) * sx;
  const cy = ((box.max[1] + box.min[1]) * 0.5) * sy;
  const cz = ((box.max[2] + box.min[2]) * 0.5) * sz;

  const m = rotationMatrixOf(part.transform);
  const halfX = Math.abs(m[0]) * hx + Math.abs(m[1]) * hy + Math.abs(m[2]) * hz;
  const halfY = Math.abs(m[3]) * hx + Math.abs(m[4]) * hy + Math.abs(m[5]) * hz;
  const halfZ = Math.abs(m[6]) * hx + Math.abs(m[7]) * hy + Math.abs(m[8]) * hz;

  const wx = part.transform.position[0] + (m[0] * cx + m[1] * cy + m[2] * cz);
  const wy = part.transform.position[1] + (m[3] * cx + m[4] * cy + m[5] * cz);
  const wz = part.transform.position[2] + (m[6] * cx + m[7] * cy + m[8] * cz);

  const ex = halfX + padMm;
  const ey = halfY + padMm;
  const ez = halfZ + padMm;

  let minX = wx - ex;
  let maxX = wx + ex;
  if (part.mirrorX) {
    minX = Math.min(wx - ex, -wx - ex);
    maxX = Math.max(wx + ex, -wx + ex);
  }
  return { minX, minY: wy - ey, minZ: wz - ez, maxX, maxY: wy + ey, maxZ: wz + ez };
}

/**
 * Conservative world AABB used for meshing: the union of ADDITIVE parts' bounds plus melt
 * radius and `extraPadMm`. Pass `includeSubtractive` to also cover cut-out parts (for
 * document-wide framing / UI).
 */
export function computeSceneBounds(
  parts: readonly ScenePart[],
  extraPadOrSculpt: number | SculptFieldData = 0,
  includeSubtractive: boolean = false,
  sculptFieldArg?: SculptFieldData,
): WorldBounds {
  // `computeSceneBounds(parts, sculptField)` is accepted as shorthand for zero padding.
  const extraPadMm = typeof extraPadOrSculpt === 'number' ? extraPadOrSculpt : 0;
  const sculptField = typeof extraPadOrSculpt === 'number' ? sculptFieldArg : extraPadOrSculpt;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (part.operation === 'subtract' && !includeSubtractive) continue;

    const b = computePartBounds(part, part.meltRadius + extraPadMm);
    const yLo =
      part.flattenBaseY !== undefined ? Math.max(part.flattenBaseY - 2, b.minY) : b.minY;

    if (b.minX < minX) minX = b.minX;
    if (yLo < minY) minY = yLo;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }

  // Clay pulled outward by the sculpt field must never be clipped by the part-only bounds.
  const sculptBox = sculptField ? computeSculptBounds(sculptField) : null;
  if (sculptBox && Number.isFinite(minX)) {
    minX = Math.min(minX, sculptBox.min[0] - extraPadMm);
    minY = Math.min(minY, sculptBox.min[1] - extraPadMm);
    minZ = Math.min(minZ, sculptBox.min[2] - extraPadMm);
    maxX = Math.max(maxX, sculptBox.max[0] + extraPadMm);
    maxY = Math.max(maxY, sculptBox.max[1] + extraPadMm);
    maxZ = Math.max(maxZ, sculptBox.max[2] + extraPadMm);
  }

  if (!Number.isFinite(minX)) return { ...EMPTY_BOUNDS };
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/** World AABB (min/max vectors) form of `WorldBounds`. */
export function worldBoundsToAABB(b: WorldBounds): AABB {
  return { min: [b.minX, b.minY, b.minZ], max: [b.maxX, b.maxY, b.maxZ] };
}
