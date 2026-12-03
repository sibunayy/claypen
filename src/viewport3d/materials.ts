import * as THREE from 'three';
import { FINISH_PRESETS } from '../store/finishes';
import type { ClayFinishId } from '../store/uiStore';

export { FINISH_PRESETS, type FinishSpec } from '../store/finishes';

/** A clay surface material: lit PBR for the four studio finishes, MatCap for Clay MatCap. */
export type ClayMaterial = THREE.MeshPhysicalMaterial | THREE.MeshMatcapMaterial;

/** Translucent coral used for Cut Out (subtract) parts so they read as "will carve here". */
export const GHOST_CORAL_HEX = 0xe05a47;

export function isMatcapFinish(finish: ClayFinishId): boolean {
  return FINISH_PRESETS[finish].shading === 'matcap';
}

// ---------------------------------------------------------------------------
// Clay MatCap texture (procedural, Nomad-style warm sculptural shading)
// ---------------------------------------------------------------------------

const MATCAP_SIZE = 256;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Paints a warm, neutral-cream MatCap sphere: bright key from the upper left, soft terracotta
 * bounce from below, cool rim. It MULTIPLIES the per-vertex clay colour, so it stays near white
 * in the light and warm brown in the shade (a terracotta sphere would double-darken the clay).
 */
export function createMatcapTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = MATCAP_SIZE;
  canvas.height = MATCAP_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(MATCAP_SIZE, MATCAP_SIZE);
    const keyL = normalise(-0.5, 0.62, 0.6);
    const half = normalise(keyL[0], keyL[1], keyL[2] + 1);
    for (let py = 0; py < MATCAP_SIZE; py++) {
      for (let px = 0; px < MATCAP_SIZE; px++) {
        // Disc coordinates, y up. Pixels outside the disc reuse the rim normal (no fringe).
        let x = ((px + 0.5) / MATCAP_SIZE) * 2 - 1;
        let y = 1 - ((py + 0.5) / MATCAP_SIZE) * 2;
        const r = Math.hypot(x, y);
        if (r > 0.995) {
          x = (x / r) * 0.995;
          y = (y / r) * 0.995;
        }
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));

        const lambert = clamp01(x * keyL[0] + y * keyL[1] + z * keyL[2]);
        const wrap = clamp01((x * keyL[0] + y * keyL[1] + z * keyL[2]) * 0.5 + 0.5);
        const diffuse = 0.62 * lambert + 0.38 * wrap * wrap;
        const bounce = clamp01(-y) * 0.1;
        const rim = Math.pow(1 - z, 3);
        const spec = Math.pow(clamp01(x * half[0] + y * half[1] + z * half[2]), 36) * 0.2;

        // Shadow colour is a warm brown, light colour a warm cream.
        const shade = clamp01(0.5 + diffuse * 0.62);
        let rC = shade * (0.94 + 0.06 * shade) + bounce * 0.9 + spec;
        let gC = shade * (0.88 + 0.1 * shade) + bounce * 0.45 + spec;
        let bC = shade * (0.8 + 0.18 * shade) + bounce * 0.2 + spec;
        // Cool, faint rim light keeps the silhouette crisp against the studio floor.
        rC += rim * 0.05;
        gC += rim * 0.09;
        bC += rim * 0.15;

        const o = (py * MATCAP_SIZE + px) * 4;
        img.data[o] = Math.round(clamp01(rC) * 255);
        img.data[o + 1] = Math.round(clamp01(gC) * 255);
        img.data[o + 2] = Math.round(clamp01(bC) * 255);
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function normalise(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/**
 * Builds the clay material for `finish`. Clay MatCap needs `matcap` (the manager owns that
 * texture's lifetime); every PBR finish ignores it.
 */
export function createClayMaterial(finish: ClayFinishId, matcap?: THREE.Texture | null): ClayMaterial {
  const spec = FINISH_PRESETS[finish];
  if (spec.shading === 'matcap') {
    return new THREE.MeshMatcapMaterial({
      color: new THREE.Color(spec.baseColorHex),
      vertexColors: true,
      matcap: matcap ?? null,
      side: THREE.FrontSide,
      // The texture IS the lighting: tone mapping would flatten its crisp contrast.
      toneMapped: false,
    });
  }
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

/**
 * Retunes `mat` in place for `finish` when it is the same material family; returns `false` when
 * the finish needs the other family (PBR ↔ MatCap) so the caller must swap materials.
 */
export function applyFinishToMaterial(mat: ClayMaterial, finish: ClayFinishId): boolean {
  const spec = FINISH_PRESETS[finish];
  if (spec.shading === 'matcap') {
    return mat instanceof THREE.MeshMatcapMaterial;
  }
  if (!(mat instanceof THREE.MeshPhysicalMaterial)) return false;
  mat.color.set(spec.baseColorHex);
  mat.roughness = spec.roughness;
  mat.metalness = spec.metalness;
  mat.clearcoat = spec.clearcoat;
  mat.clearcoatRoughness = spec.clearcoatRoughness;
  mat.envMapIntensity = spec.envMapIntensity;
  mat.needsUpdate = true;
  return true;
}

/** Translucent coral material for Cut Out (subtract) parts. Never writes depth. */
export function createGhostMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: GHOST_CORAL_HEX,
    transparent: true,
    opacity: 0.34,
    roughness: 0.7,
    metalness: 0,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}
