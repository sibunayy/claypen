// PBR material parameters per clay finish, shared by the GLB and USDZ exporters.
// Mirrors `store/finishes.ts` (a unit test pins them together). Zero imports from three, react, or DOM APIs.

import type { FinishId } from '../document/types';

export interface FinishMaterial {
  readonly label: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
}

export const FINISH_MATERIALS: Readonly<Record<FinishId, FinishMaterial>> = {
  matte: { label: 'Matte Clay', roughness: 0.86, metalness: 0, clearcoat: 0, clearcoatRoughness: 0 },
  glossy: { label: 'Glossy Toy', roughness: 0.22, metalness: 0, clearcoat: 0.85, clearcoatRoughness: 0.12 },
  pastel: { label: 'Soft Pastel', roughness: 0.94, metalness: 0, clearcoat: 0, clearcoatRoughness: 0 },
  ceramic: { label: 'Ceramic / Chalk', roughness: 0.6, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.35 },
  // A MatCap is viewport-only shading: exported files get plain, fully rough clay.
  sculptClay: { label: 'Clay MatCap', roughness: 1, metalness: 0, clearcoat: 0, clearcoatRoughness: 0 },
};

export function finishMaterial(finish: FinishId | undefined): FinishMaterial {
  return FINISH_MATERIALS[finish ?? 'matte'];
}
