// Pure patch builders for the Inspector. Every function returns a `PartPatch` computed from the
// part's CURRENT state; nested records that are not touched keep their identity (structural
// sharing), so a slider drag never clones more than it must.

import type { DocumentPart, PartPatch } from '../../core/document/types';
import { MAX_TAPER, resolveSideProfile } from '../../core/sdf/primitives';
import type { PartTransform, ShapeParams } from '../../core/sdf/types';

import { hexToRgb, rgbToHex, type Rgb } from '../../core/geometry/colour';

export { hexToRgb, rgbToHex, type Rgb };

/** The 8 curated clay colours (sRGB-normalised). */
export const CLAY_SWATCHES: ReadonlyArray<{ id: string; label: string; rgb: Rgb }> = [
  { id: 'terracotta', label: 'Terracotta', rgb: [0.784, 0.404, 0.22] },
  { id: 'sand', label: 'Warm Sand', rgb: [0.851, 0.702, 0.51] },
  { id: 'sage', label: 'Sage', rgb: [0.561, 0.663, 0.541] },
  { id: 'sky', label: 'Sky', rgb: [0.498, 0.69, 0.839] },
  { id: 'butter', label: 'Butter', rgb: [0.941, 0.824, 0.459] },
  { id: 'berry', label: 'Berry', rgb: [0.71, 0.278, 0.42] },
  { id: 'cream', label: 'Cream', rgb: [0.949, 0.91, 0.835] },
  { id: 'charcoal', label: 'Charcoal', rgb: [0.227, 0.227, 0.247] },
];

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function rgbEqual(a: Rgb, b: Rgb, eps: number = 0.004): boolean {
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps;
}

/** Replace one or more `params` fields. */
export function paramsPatch(part: DocumentPart, patch: Partial<ShapeParams>): PartPatch {
  return { params: { ...part.params, ...patch } };
}

/** Remove params keys (an omitted key means "fall back to halfThickness" etc.). */
export function paramsWithout(
  part: DocumentPart,
  keys: ReadonlyArray<keyof ShapeParams>,
  patch: Partial<ShapeParams> = {},
): PartPatch {
  const next: Record<string, unknown> = { ...part.params, ...patch };
  for (const k of keys) delete next[k];
  return { params: next as unknown as ShapeParams };
}

export function colourPatch(rgb: Rgb): PartPatch {
  return { colour: [rgb[0], rgb[1], rgb[2]] };
}

export function meltPatch(v: number): PartPatch {
  return { meltRadius: clamp(v, 0, 12) };
}

/** Symmetric "Thickness" (total mm): one number for both faces. */
export function thicknessPatch(part: DocumentPart, totalMm: number): PartPatch {
  return paramsWithout(part, ['frontThickness', 'backThickness'], {
    halfThickness: clamp(totalMm, 1, 80) / 2,
  });
}

export function totalThickness(part: DocumentPart): number {
  const p = resolveSideProfile(part.params);
  return p.front + p.back;
}

export function frontThicknessPatch(part: DocumentPart, mm: number): PartPatch {
  return paramsPatch(part, { frontThickness: clamp(mm, 0.5, 80) });
}

export function backThicknessPatch(part: DocumentPart, mm: number): PartPatch {
  return paramsPatch(part, { backThickness: clamp(mm, 0.5, 80) });
}

/** Taper in -0.5..0.5 (positive narrows toward the face). */
export function taperPatch(part: DocumentPart, side: 'front' | 'back', value: number): PartPatch {
  const t = clamp(value, -MAX_TAPER, MAX_TAPER);
  return paramsPatch(part, side === 'front' ? { frontTaper: t } : { backTaper: t });
}

/** Depth offset: the part's Z position. */
export function depthOffsetPatch(part: DocumentPart, z: number): PartPatch {
  const p = part.transform.position;
  return { transform: { ...part.transform, position: [p[0], p[1], clamp(z, -60, 60)] } };
}

/** Size of a parametric shape: sets radius and scales height by the same ratio. */
export function sizePatch(part: DocumentPart, radius: number): PartPatch {
  const r = clamp(radius, 2, 60);
  const old = part.params.radius;
  if (part.params.height !== undefined && old > 1e-6) {
    return paramsPatch(part, { radius: r, height: part.params.height * (r / old) });
  }
  return paramsPatch(part, { radius: r });
}

export type TransformField = 'position' | 'rotation' | 'scale';

/** Allowed per-axis scale in the Precision section (kids can't shrink a part to nothing). */
export const SCALE_RANGE = { min: 0.15, max: 5 } as const;

/** Returns `transform` with one component replaced (rotation in degrees, scale clamped). */
export function withTransformComponent(
  transform: PartTransform,
  field: TransformField,
  index: 0 | 1 | 2,
  value: number,
): PartTransform {
  const current = transform[field];
  const stored =
    field === 'rotation'
      ? degToRad(value)
      : field === 'scale'
        ? clamp(value, SCALE_RANGE.min, SCALE_RANGE.max)
        : value;
  const next: [number, number, number] = [current[0], current[1], current[2]];
  next[index] = stored;
  return { ...transform, [field]: next };
}

/** Reads one component of a transform (rotation reported in degrees). */
export function transformValue(transform: PartTransform, field: TransformField, index: 0 | 1 | 2): number {
  const v = transform[field][index];
  return field === 'rotation' ? radToDeg(v) : v;
}

/** One component of position (mm), rotation (degrees in, radians stored) or scale (0.15–5). */
export function transformComponentPatch(
  part: DocumentPart,
  field: TransformField,
  index: 0 | 1 | 2,
  value: number,
): PartPatch {
  return { transform: withTransformComponent(part.transform, field, index, value) };
}

export function transformComponentValue(part: DocumentPart, field: TransformField, index: 0 | 1 | 2): number {
  return transformValue(part.transform, field, index);
}
