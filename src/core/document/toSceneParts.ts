// Document → worker-ready ScenePart[] compiler. Zero imports from three, react, or DOM APIs.
//
// Group transforms, inherited visibility and inherited mirroring are resolved HERE, so the 3D
// SDF worker and the 2D sketch projector both receive plain world-space SceneParts.

import type { PartOperation, ScenePart } from '../sdf/types';
import type { PartTransform } from '../sdf/types';
import {
  getHierarchyIndex,
  isEffectivelyVisible,
  isEffectivelyMirrored,
} from './hierarchy';
import type { ClayDocument, DocumentPart } from './types';

interface CachedScene {
  transform: PartTransform;
  mirrorX: boolean;
  operation: PartOperation;
  flatten: boolean;
  scene: ScenePart;
}

/** Keeps compiled ScenePart identity stable across history states for unchanged parts. */
const sceneCache = new WeakMap<DocumentPart, CachedScene>();

/** Smiles compile from `smileMode`: carved crease = subtract, raised ribbon = add. */
export function compiledOperation(part: DocumentPart): PartOperation {
  if (part.shape === 'smile') {
    return part.params.smileMode === 'crease' ? 'subtract' : 'add';
  }
  return part.operation;
}

function compilePart(
  part: DocumentPart,
  transform: PartTransform,
  mirrored: boolean,
  operation: PartOperation,
  flattenBase: boolean = false,
): ScenePart {
  // Flatten Base clips every ADDITIVE part at the print bed (Y = 0); cut-outs are left alone.
  const flatten = flattenBase && operation === 'add' && part.flattenBaseY === undefined;
  const hit = sceneCache.get(part);
  if (
    hit &&
    hit.transform === transform &&
    hit.mirrorX === mirrored &&
    hit.operation === operation &&
    hit.flatten === flatten
  ) {
    return hit.scene;
  }

  const flattenBaseY = flatten ? 0 : part.flattenBaseY;
  const scene: ScenePart = {
    id: part.id,
    shape: part.shape,
    params: part.params,
    transform,
    meltRadius: part.meltRadius,
    colour: part.colour,
    operation,
    mirrorX: mirrored,
    ...(flattenBaseY !== undefined ? { flattenBaseY } : {}),
  };
  sceneCache.set(part, { transform, mirrorX: mirrored, operation, flatten, scene });
  return scene;
}

/**
 * Compiles the document into the flat `ScenePart[]` the geometry worker meshes:
 * hidden parts (own or inherited group visibility) are dropped, every ancestor group transform
 * is baked into the part's world transform, and inherited `mirrorX` is folded into each member.
 * Order is preserved (subtract applies to everything above it).
 */
export function documentToSceneParts(doc: ClayDocument): ScenePart[] {
  const index = getHierarchyIndex(doc);
  const flattenBase = doc.printSettings?.flattenBase === true;
  const out: ScenePart[] = [];
  for (const part of doc.parts) {
    if (!index.partVisible(part)) continue;
    out.push(
      compilePart(
        part,
        index.partTransform(part),
        index.partMirrored(part),
        compiledOperation(part),
        flattenBase,
      ),
    );
  }
  return out;
}

/**
 * The selected part when it is a visible cut-out (subtractive) — used to draw the subtle ghost
 * wireframe in 3D. Returns the compiled (subtract) ScenePart(s); the renderer outlines them.
 */
export function getCutOutWireframeParts(
  doc: ClayDocument,
  selectedPartId: string | null,
): ScenePart[] {
  if (selectedPartId === null) return [];
  const part = doc.parts.find((p) => p.id === selectedPartId);
  if (!part || !isEffectivelyVisible(doc, part.id)) return [];
  if (compiledOperation(part) !== 'subtract') return [];
  const index = getHierarchyIndex(doc);
  return [
    compilePart(
      part,
      index.partTransform(part),
      isEffectivelyMirrored(doc, part.id),
      compiledOperation(part),
    ),
  ];
}
