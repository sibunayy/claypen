import * as THREE from 'three';
import { FINISH_PRESETS } from '../store/finishes';
import type { ClayFinishId } from '../store/uiStore';

export { FINISH_PRESETS, type FinishSpec } from '../store/finishes';

export function createClayMaterial(finish: ClayFinishId): THREE.MeshPhysicalMaterial {
  const spec = FINISH_PRESETS[finish];
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.baseColorHex),
    vertexColors: true,
    side: THREE.FrontSide,
    roughness: spec.roughness,
    metalness: spec.metalness,
    clearcoat: spec.clearcoat,
    clearcoatRoughness: spec.clearcoatRoughness,
    envMapIntensity: spec.envMapIntensity,
  });
}

export function applyFinishToMaterial(
  mat: THREE.MeshPhysicalMaterial,
  finish: ClayFinishId,
): void {
  const spec = FINISH_PRESETS[finish];
  mat.color.set(spec.baseColorHex);
  mat.roughness = spec.roughness;
  mat.metalness = spec.metalness;
  mat.clearcoat = spec.clearcoat;
  mat.clearcoatRoughness = spec.clearcoatRoughness;
  mat.envMapIntensity = spec.envMapIntensity;
  mat.needsUpdate = true;
}
