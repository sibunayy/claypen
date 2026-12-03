import type { ClayFinishId } from './uiStore';

export interface FinishSpec {
  readonly id: ClayFinishId;
  readonly label: string;
  /** What the default clay colour looks like under this finish (Inspector dot). */
  readonly swatchHex: string;
  /**
   * `pbr` = physical material lit by the studio rig (casts / receives shadows);
   * `matcap` = baked-shading material: zero lights, zero shadow-pass cost, crisp sculptural form.
   */
  readonly shading: 'pbr' | 'matcap';
  /** Neutral material tint; the colour comes from per-part vertex colours. */
  readonly baseColorHex: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly envMapIntensity: number;
  /** Colour transform: saturation multiplier (1 = unchanged). */
  readonly saturation: number;
  /** Colour transform: mix toward white, 0..1. */
  readonly lift: number;
  /** Colour transform: mix toward warm bisque, 0..1. */
  readonly bisque: number;
  /** Colour transform: value gain. */
  readonly gain: number;
}

export type Rgb = readonly [number, number, number];

const BISQUE: Rgb = [0.851, 0.796, 0.722];

/**
 * Pure finish metadata (zero three.js imports so UI chrome stays lightweight).
 * Colour pipeline: part colour → `finishColour` → vertex colour; the material tint is neutral
 * white so every part's chosen colour shows through, and each finish still reads differently.
 */
export const FINISH_PRESETS: Record<ClayFinishId, FinishSpec> = {
  matte: {
    id: 'matte',
    shading: 'pbr',
    label: 'Matte Clay',
    swatchHex: '#C86738',
    baseColorHex: '#FFFFFF',
    roughness: 0.86,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 0.0,
    envMapIntensity: 0.45,
    saturation: 1,
    lift: 0,
    bisque: 0,
    gain: 1,
  },
  glossy: {
    id: 'glossy',
    shading: 'pbr',
    label: 'Glossy Toy',
    swatchHex: '#E67037',
    baseColorHex: '#FFFFFF',
    roughness: 0.22,
    metalness: 0.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.15,
    saturation: 1.22,
    lift: 0.05,
    bisque: 0,
    gain: 1.05,
  },
  pastel: {
    id: 'pastel',
    shading: 'pbr',
    label: 'Soft Pastel',
    swatchHex: '#D1AA97',
    baseColorHex: '#FFFFFF',
    roughness: 0.94,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 0.0,
    envMapIntensity: 0.35,
    saturation: 0.7,
    lift: 0.42,
    bisque: 0,
    gain: 1,
  },
  ceramic: {
    id: 'ceramic',
    shading: 'pbr',
    label: 'Ceramic / Chalk',
    swatchHex: '#AE8E7B',
    baseColorHex: '#FFFFFF',
    roughness: 0.6,
    metalness: 0.0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.35,
    envMapIntensity: 0.45,
    saturation: 0.45,
    lift: 0.06,
    bisque: 0.28,
    gain: 0.98,
  },
  sculptClay: {
    id: 'sculptClay',
    shading: 'matcap',
    label: 'Clay MatCap',
    swatchHex: '#C86738',
    baseColorHex: '#FFFFFF',
    // Unused by the matcap material (kept so every finish has the full spec shape). The colour
    // transform is the identity: the MatCap texture supplies all of the shading.
    roughness: 1,
    metalness: 0,
    clearcoat: 0,
    clearcoatRoughness: 0,
    envMapIntensity: 0,
    saturation: 1,
    lift: 0,
    bisque: 0,
    gain: 1,
  },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Applies a finish to an sRGB colour (0..1). Lift and bisque fade out for very dark colours
 * so charcoal bodies and pupils stay accurate under Soft Pastel / Ceramic.
 */
export function finishColour(finish: ClayFinishId | FinishSpec, rgb: Rgb): [number, number, number] {
  const spec = typeof finish === 'string' ? FINISH_PRESETS[finish] : finish;
  const [r, g, b] = rgb;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const w = clamp01((luma - 0.06) / 0.3);
  const satK = 1 + (spec.saturation - 1) * Math.max(w, 0.35);

  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    let v = luma + ((rgb[i] ?? 0) - luma) * satK;
    v += ((BISQUE[i] ?? 0) - v) * spec.bisque * w;
    v += (1 - v) * spec.lift * w;
    out[i] = clamp01(v * spec.gain);
  }
  return out;
}

export function rgbToHex(rgb: Rgb): string {
  return `#${rgb
    .map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

/** sRGB 0..1 → linear 0..1 (vertex colours are interpreted as linear by three.js). */
export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
