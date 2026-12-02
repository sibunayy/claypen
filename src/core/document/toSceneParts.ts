// Document → worker-ready ScenePart[] compiler. Zero imports from three, react, or DOM APIs.

import type { PartOperation, ScenePart } from '../sdf/types';
import type { ClayDocument, DocumentPart, PartGroup } from './types';

interface CachedScene {
  mirrorX: boolean;
  operation: PartOperation;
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

function compilePart(part: DocumentPart, group: PartGroup | undefined): ScenePart {
  const mirrorX = part.mirrorX || (group?.mirrorX ?? false);
  const operation = compiledOperation(part);
  const hit = sceneCache.get(part);
  if (hit && hit.mirrorX === mirrorX && hit.operation === operation) return hit.scene;

  const scene: ScenePart = {
    id: part.id,
    shape: part.shape,
    params: part.params,
    transform: part.transform,
    meltRadius: part.meltRadius,
    colour: part.colour,
    operation,
    mirrorX,
    ...(part.flattenBaseY !== undefined ? { flattenBaseY: part.flattenBaseY } : {}),
  };
  sceneCache.set(part, { mirrorX, operation, scene });
  return scene;
}

function groupMap(doc: ClayDocument): ReadonlyMap<string, PartGroup> {
  return new Map(doc.groups.map((g) => [g.id, g]));
}

/** True when the part is rendered (own + group visibility). */
export function isPartRendered(part: DocumentPart, groups: ReadonlyMap<string, PartGroup>): boolean {
  if (!part.visible) return false;
  if (part.groupId === null) return true;
  const group = groups.get(part.groupId);
  return group ? group.visible : true;
}

/**
 * Compiles the document into the flat `ScenePart[]` the geometry worker meshes:
 * hidden parts (own or group visibility) are dropped, group `mirrorX` is folded into each
 * member, and smile modes become add/subtract. Order is preserved (subtract applies to
 * everything above it).
 */
export function documentToSceneParts(doc: ClayDocument): ScenePart[] {
  const groups = groupMap(doc);
  const out: ScenePart[] = [];
  for (const part of doc.parts) {
    if (!isPartRendered(part, groups)) continue;
    out.push(compilePart(part, part.groupId ? groups.get(part.groupId) : undefined));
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
  if (!part || !part.visible) return [];
  if (compiledOperation(part) !== 'subtract') return [];
  const group = part.groupId ? doc.groups.find((g) => g.id === part.groupId) : undefined;
  if (group && !group.visible) return [];
  return [compilePart(part, group)];
}
