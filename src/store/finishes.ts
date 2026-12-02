import type { ClayFinishId } from './uiStore';

export interface FinishSpec {
  readonly id: ClayFinishId;
  readonly label: string;
  readonly swatchHex: string;
  readonly baseColorHex: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly envMapIntensity: number;
}

/**
 * Pure finish metadata (zero three.js imports so UI chrome stays lightweight).
 */
export const FINISH_PRESETS: Record<ClayFinishId, FinishSpec> = {
  matte: {
    id: 'matte',
    label: 'Matte Clay',
    swatchHex: '#C86738',
    baseColorHex: '#C86738',
    roughness: 0.86,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 0.0,
    envMapIntensity: 0.45,
  },
  glossy: {
    id: 'glossy',
    label: 'Glossy Toy',
    swatchHex: '#DF8A5F',
    baseColorHex: '#DF8A5F',
    roughness: 0.22,
    metalness: 0.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.15,
  },
  pastel: {
    id: 'pastel',
    label: 'Soft Pastel',
    swatchHex: '#E5A382',
    baseColorHex: '#E5A382',
    roughness: 0.94,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 0.0,
    envMapIntensity: 0.35,
  },
  ceramic: {
    id: 'ceramic',
    label: 'Ceramic / Chalk',
    swatchHex: '#B5A699',
    baseColorHex: '#B5A699',
    roughness: 0.62,
    metalness: 0.0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.35,
    envMapIntensity: 0.45,
  },
};
