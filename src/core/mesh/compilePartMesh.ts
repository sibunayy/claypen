// Compiles any document / scene part straight to a watertight `EditableMesh` (local space) with
// identity-keyed caching, so a part whose shape, params and colour did not change never rebuilds.
// Zero imports from three, react, or DOM APIs.

import type { ShapeKind, ShapeParams } from '../sdf/types';
import { isMeshAssetShape } from '../sdf/importedMesh';
import {
  computeMeshBounds,
  fillUniformColors,
  recomputeAllNormals,
  type EditableMesh,
} from './editableMesh';
import { rgbToHex } from '../geometry/colour';
import { buildProceduralMesh, buildRoundedBoxMesh } from './procedural';

/** The slice of a document / scene part the compiler reads. */
export interface CompilablePart {
  readonly shape: ShapeKind;
  readonly params: ShapeParams;
  /** sRGB 0..1. */
  readonly colour: readonly [number, number, number];
}

/** The slice of `StoredMeshAsset` the compiler reads (kept structural so core never imports `src/assets`). */
export interface MeshAssetData {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly colors?: Float32Array;
}

export type AssetLookup = (assetId: string) => MeshAssetData | undefined;

/** Result of a compile; `placeholder` is true while a referenced asset has not arrived yet. */
export interface CompiledPartMesh {
  readonly mesh: EditableMesh;
  readonly placeholder: boolean;
}

interface CacheEntry {
  readonly shape: ShapeKind;
  readonly colour: readonly [number, number, number];
  readonly mesh: EditableMesh;
}

/**
 * `params` identity → compiled variants. A part edit always allocates a fresh `params` object
 * (documents are immutable), so identity is the cheap "did anything change" test; shape and colour
 * are compared by value because a recolour keeps the same `params`.
 */
const cache = new WeakMap<ShapeParams, CacheEntry[]>();
const MAX_VARIANTS_PER_PARAMS = 4;

function sameColour(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function placeholderBox(params: ShapeParams, colour: readonly [number, number, number]): EditableMesh {
  const min = params.meshMin ?? [-5, -5, -5];
  const max = params.meshMax ?? [5, 5, 5];
  const hex = rgbToHex(colour);
  const box = buildRoundedBoxMesh(
    Math.max(0.5, (max[0] - min[0]) * 0.5),
    Math.max(0.5, (max[1] - min[1]) * 0.5),
    Math.max(0.5, (max[2] - min[2]) * 0.5),
    Math.max(0.5, (max[2] - min[2]) * 0.5),
    0.8,
    hex,
    4,
  );
  const cx = (min[0] + max[0]) * 0.5;
  const cy = (min[1] + max[1]) * 0.5;
  const cz = (min[2] + max[2]) * 0.5;
  for (let i = 0; i < box.positions.length; i += 3) {
    box.positions[i] = box.positions[i]! + cx;
    box.positions[i + 1] = box.positions[i + 1]! + cy;
    box.positions[i + 2] = box.positions[i + 2]! + cz;
  }
  box.bounds = computeMeshBounds(box.positions);
  return box;
}

/** Copies an asset's arrays into a fresh, mutable `EditableMesh` (the stored asset stays untouched). */
function meshFromAsset(asset: MeshAssetData, colour: readonly [number, number, number]): EditableMesh {
  const positions = asset.positions.slice();
  const indices = asset.indices.slice();
  const vertexCount = positions.length / 3;
  const colors =
    asset.colors && asset.colors.length === positions.length
      ? asset.colors.slice()
      : fillUniformColors(vertexCount, colour);
  return {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors,
    indices,
    bounds: computeMeshBounds(positions),
  };
}

/**
 * Compiles `part` to an `EditableMesh` (never null: a missing asset yields a box placeholder that
 * is NOT cached, so the real mesh appears the moment the asset registers).
 *
 * The returned mesh is SHARED through the cache - treat it as read-only, and `cloneEditableMesh`
 * before sculpting in place.
 */
export function compilePartMesh(part: CompilablePart, assetLookup: AssetLookup): CompiledPartMesh {
  const variants = cache.get(part.params);
  if (variants) {
    for (const v of variants) {
      if (v.shape === part.shape && sameColour(v.colour, part.colour)) return { mesh: v.mesh, placeholder: false };
    }
  }

  let mesh: EditableMesh | null;
  if (isMeshAssetShape(part.shape)) {
    const id = part.params.assetId;
    const asset = id !== undefined ? assetLookup(id) : undefined;
    if (!asset) return { mesh: placeholderBox(part.params, part.colour), placeholder: true };
    mesh = meshFromAsset(asset, part.colour);
  } else {
    mesh = buildProceduralMesh(part.shape, part.params, part.colour);
  }
  if (!mesh) return { mesh: placeholderBox(part.params, part.colour), placeholder: true };

  const entry: CacheEntry = { shape: part.shape, colour: part.colour, mesh };
  if (variants) {
    variants.push(entry);
    if (variants.length > MAX_VARIANTS_PER_PARAMS) variants.shift();
  } else {
    cache.set(part.params, [entry]);
  }
  return { mesh, placeholder: false };
}

/** Convenience wrapper returning only the mesh. */
export function buildPartEditableMesh(part: CompilablePart, assetLookup: AssetLookup): EditableMesh {
  return compilePartMesh(part, assetLookup).mesh;
}
