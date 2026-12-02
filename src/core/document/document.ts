// Pure immutable document helpers. Every function returns the SAME document reference when
// nothing changed, and otherwise a new document that shares every untouched part / group by
// reference (structural sharing). Zero imports from three, react, or DOM APIs.

import { sampleShapeContour } from '../sdf/contour';
import { EMPTY_PAINT_FIELD, type PaintFieldData } from '../sdf/paintField';
import { EMPTY_SCULPT_FIELD, type SculptFieldData } from '../sdf/sculptTypes';
import { DEFAULT_SCENE, type ParametricShapeKind, type ScenePart, type SmileMode } from '../sdf/types';
import { IDENTITY_TRANSFORM, SHAPE_LABELS } from './factories';
import { changedFields } from './valueEqual';
import {
  DOCUMENT_VERSION,
  getPrintSettings,
  type ClayDocument,
  type DocumentPart,
  type FinishId,
  type PartGroup,
  type PartPatch,
} from './types';

export {
  computeEyeFrontZ,
  computeEyePairZ,
  computeFrontSurfaceZ,
  computeSmileFrontZ,
  hugSmileToSurface,
} from './frontSurface';

const PARAMETRIC_KINDS: ReadonlySet<string> = new Set<ParametricShapeKind>([
  'circle',
  'roundedBox',
  'star',
  'heart',
  'egg',
  'capsule',
  'triangle',
  'drop',
  'moon',
]);

export function isParametricKind(kind: string): kind is ParametricShapeKind {
  return PARAMETRIC_KINDS.has(kind);
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export function createEmptyDocument(title: string = 'Untitled Toy', finish: FinishId = 'matte'): ClayDocument {
  return {
    version: DOCUMENT_VERSION,
    title,
    finish,
    parts: [],
    groups: [],
    sculptField: EMPTY_SCULPT_FIELD,
    paintField: EMPTY_PAINT_FIELD,
  };
}

const STARTER_NAMES: Readonly<Record<string, string>> = {
  'parcel-body': 'Clay Body',
  'parcel-lobes': 'Side Lobes',
  'parcel-press-top': 'Top Press',
  'parcel-press-front': 'Front Press',
};

/** Wraps a plain `ScenePart` as an editable `DocumentPart`. */
export function documentPartFromScene(scene: ScenePart, name?: string): DocumentPart {
  const part: DocumentPart = {
    id: scene.id,
    name: name ?? STARTER_NAMES[scene.id] ?? SHAPE_LABELS[scene.shape],
    visible: true,
    locked: false,
    groupId: null,
    sourceKind: scene.shape,
    shape: scene.shape,
    params: scene.params,
    transform: scene.transform,
    meltRadius: scene.meltRadius,
    colour: scene.colour,
    operation: scene.operation,
    mirrorX: scene.mirrorX ?? false,
  };
  return scene.flattenBaseY !== undefined ? { ...part, flattenBaseY: scene.flattenBaseY } : part;
}

/**
 * The document ClayPen opens with: the friendly melted clay parcel (body + mirrored side lobes
 * + two finger presses) as clean, fully editable parts. `DEFAULT_SCENE` itself is untouched —
 * the parts simply reference its immutable params / transforms.
 */
export function createStarterDocument(): ClayDocument {
  return {
    version: DOCUMENT_VERSION,
    title: 'Untitled Toy',
    finish: 'matte',
    parts: DEFAULT_SCENE.map((s) => documentPartFromScene(s)),
    groups: [],
    sculptField: EMPTY_SCULPT_FIELD,
    paintField: EMPTY_PAINT_FIELD,
  };
}

/** Alias kept for the milestone spec's naming. */
export const createDefaultDocument = createStarterDocument;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function getPart(doc: ClayDocument, id: string): DocumentPart | undefined {
  return doc.parts.find((p) => p.id === id);
}

export function getPartIndex(doc: ClayDocument, id: string): number {
  return doc.parts.findIndex((p) => p.id === id);
}

/** Collision-free id like `star-3` (max existing numeric suffix + 1). */
export function nextPartId(doc: ClayDocument, base: string): string {
  const prefix = `${base}-`;
  let max = 0;
  for (const p of doc.parts) {
    if (p.id.startsWith(prefix)) {
      const n = Number(p.id.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return `${prefix}${max + 1}`;
}

/** Friendly unique layer name: Star, then Star 2, Star 3, … */
export function nextPartName(doc: ClayDocument, base: string): string {
  const taken = new Set(doc.parts.map((p) => p.name));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 10_000; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name)) return name;
  }
  return base;
}

export function nextGroupId(doc: ClayDocument): string {
  let max = 0;
  for (const g of doc.groups) {
    if (g.id.startsWith('group-')) {
      const n = Number(g.id.slice(6));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return `group-${max + 1}`;
}

// ---------------------------------------------------------------------------
// Part edits
// ---------------------------------------------------------------------------

export function addPart(doc: ClayDocument, part: DocumentPart, index?: number): ClayDocument {
  if (doc.parts.some((p) => p.id === part.id)) return doc;
  const at = index === undefined ? doc.parts.length : Math.max(0, Math.min(doc.parts.length, index));
  const parts = doc.parts.slice(0, at).concat(part, doc.parts.slice(at));
  return { ...doc, parts };
}

/**
 * Replaces ONE part with `{ ...part, ...patch }`. Nested objects not in the patch (params,
 * transform, …) and all sibling parts keep their identity. Patch fields that are VALUE-equal to
 * the current ones (e.g. a drag handler that rebuilt an identical transform) are ignored, and a
 * fully no-op patch returns `doc` itself so a no-op drag can never create an undo entry.
 */
export function updatePart(doc: ClayDocument, id: string, patch: PartPatch): ClayDocument {
  const index = getPartIndex(doc, id);
  if (index < 0) return doc;
  const part = doc.parts[index];
  if (!part) return doc;
  const changed = changedFields<DocumentPart>(part, patch);
  if (!changed) return doc;
  const parts = doc.parts.slice();
  parts[index] = { ...part, ...changed };
  return { ...doc, parts };
}

export function removePart(doc: ClayDocument, id: string): ClayDocument {
  const index = getPartIndex(doc, id);
  if (index < 0) return doc;
  return { ...doc, parts: doc.parts.slice(0, index).concat(doc.parts.slice(index + 1)) };
}

export interface DuplicateResult {
  doc: ClayDocument;
  newId: string | null;
}

const DUPLICATE_OFFSET_MM = 5;

/** Duplicates a part right above the original, nudged so it is visibly distinct. */
export function duplicatePart(doc: ClayDocument, id: string): DuplicateResult {
  const index = getPartIndex(doc, id);
  const part = doc.parts[index];
  if (index < 0 || !part) return { doc, newId: null };
  const baseId = part.id.replace(/-\d+$/, '') || part.shape;
  const newId = nextPartId(doc, baseId);
  const copy: DocumentPart = {
    ...part,
    id: newId,
    name: `${part.name} copy`,
    locked: false,
    transform: {
      ...part.transform,
      position: [
        part.transform.position[0] + DUPLICATE_OFFSET_MM,
        part.transform.position[1],
        part.transform.position[2],
      ],
    },
  };
  return { doc: addPart(doc, copy, index + 1), newId };
}

/** Moves a part within the stack (later parts are applied after earlier ones). */
export function reorderParts(doc: ClayDocument, fromIndex: number, toIndex: number): ClayDocument {
  const n = doc.parts.length;
  if (fromIndex < 0 || fromIndex >= n || toIndex < 0 || toIndex >= n || fromIndex === toIndex) {
    return doc;
  }
  const parts = doc.parts.slice();
  const [moved] = parts.splice(fromIndex, 1);
  if (!moved) return doc;
  parts.splice(toIndex, 0, moved);
  return { ...doc, parts };
}

/** Toggles Cut Out (smooth subtraction). Smiles flip between raised ribbon and carved crease. */
export function setPartCutOut(doc: ClayDocument, id: string, cutOut: boolean): ClayDocument {
  const part = getPart(doc, id);
  if (!part) return doc;
  if (part.shape === 'smile') {
    return setSmileMode(doc, id, cutOut ? 'crease' : 'ribbon');
  }
  return updatePart(doc, id, { operation: cutOut ? 'subtract' : 'add' });
}

export function setSmileMode(doc: ClayDocument, id: string, mode: SmileMode): ClayDocument {
  const part = getPart(doc, id);
  if (!part || part.shape !== 'smile') return doc;
  if (part.params.smileMode === mode && part.operation === (mode === 'crease' ? 'subtract' : 'add')) {
    return doc;
  }
  return updatePart(doc, id, {
    operation: mode === 'crease' ? 'subtract' : 'add',
    params: { ...part.params, smileMode: mode },
  });
}

/**
 * Samples a parametric shape's silhouette into an editable smooth `freehand` contour while
 * preserving size, thickness, roundness, transform and `sourceKind`. Non-parametric parts
 * (already freehand / limb / eyes / smile) are returned unchanged.
 */
export function convertParametricToFreehand(part: DocumentPart): DocumentPart {
  if (!isParametricKind(part.shape)) return part;
  const contour = sampleShapeContour(part.shape, part.params).map((p): [number, number] => [p[0], p[1]]);
  return {
    ...part,
    shape: 'freehand',
    params: { ...part.params, contour },
  };
}

// ---------------------------------------------------------------------------
// Document-level + groups
// ---------------------------------------------------------------------------

export function setFinish(doc: ClayDocument, finish: FinishId): ClayDocument {
  return doc.finish === finish ? doc : { ...doc, finish };
}

export function setTitle(doc: ClayDocument, title: string): ClayDocument {
  return doc.title === title ? doc : { ...doc, title };
}

/** Swaps the sculpt field (parts / groups / paint stay shared by reference). */
export function setSculptField(doc: ClayDocument, sculptField: SculptFieldData): ClayDocument {
  return doc.sculptField === sculptField ? doc : { ...doc, sculptField };
}

/** Swaps the paint field (parts / groups / sculpt stay shared by reference). */
export function setPaintField(doc: ClayDocument, paintField: PaintFieldData): ClayDocument {
  return doc.paintField === paintField ? doc : { ...doc, paintField };
}

/** Toggles the flat Y = 0 print base (a single undoable document edit). */
export function setFlattenBase(doc: ClayDocument, enabled: boolean): ClayDocument {
  const current = getPrintSettings(doc);
  if (current.flattenBase === enabled) return doc;
  return { ...doc, printSettings: { ...current, flattenBase: enabled } };
}

/** Sets the build plate size in mm (each axis clamped to 10..1000). */
export function setPlateSize(
  doc: ClayDocument,
  plateSizeMm: readonly [number, number, number],
): ClayDocument {
  const clamp = (v: number): number => Math.max(10, Math.min(1000, Number.isFinite(v) ? v : 100));
  const next: readonly [number, number, number] = [
    clamp(plateSizeMm[0]),
    clamp(plateSizeMm[1]),
    clamp(plateSizeMm[2]),
  ];
  const current = getPrintSettings(doc);
  if (
    current.plateSizeMm[0] === next[0] &&
    current.plateSizeMm[1] === next[1] &&
    current.plateSizeMm[2] === next[2]
  ) {
    return doc;
  }
  return { ...doc, printSettings: { ...current, plateSizeMm: next } };
}

export function addGroup(doc: ClayDocument, group: PartGroup): ClayDocument {
  if (doc.groups.some((g) => g.id === group.id)) return doc;
  return { ...doc, groups: doc.groups.concat(group) };
}

export function createGroup(doc: ClayDocument, name?: string): { doc: ClayDocument; groupId: string } {
  const id = nextGroupId(doc);
  const group: PartGroup = {
    id,
    name: name ?? `Group ${id.slice(6)}`,
    visible: true,
    locked: false,
    collapsed: false,
    mirrorX: false,
    parentId: null,
    order: doc.groups.length,
    transform: IDENTITY_TRANSFORM,
  };
  return { doc: addGroup(doc, group), groupId: id };
}

export function updateGroup(
  doc: ClayDocument,
  id: string,
  patch: Partial<Omit<PartGroup, 'id'>>,
): ClayDocument {
  const index = doc.groups.findIndex((g) => g.id === id);
  const group = doc.groups[index];
  if (index < 0 || !group) return doc;
  const changed = changedFields<PartGroup>(group, patch);
  if (!changed) return doc;
  const groups = doc.groups.slice();
  groups[index] = { ...group, ...changed };
  return { ...doc, groups };
}

/** Assigns a part to a group (or `null` to ungroup). Unknown group ids are ignored. */
export function assignPartToGroup(doc: ClayDocument, partId: string, groupId: string | null): ClayDocument {
  if (groupId !== null && !doc.groups.some((g) => g.id === groupId)) return doc;
  return updatePart(doc, partId, { groupId });
}

/**
 * Raw delete of a group record: members are re-parented to the group's own parent WITHOUT
 * compensating transforms. Use `ungroupNode` (groupOps.ts) when world positions must not jump.
 */
export function removeGroup(doc: ClayDocument, groupId: string): ClayDocument {
  const group = doc.groups.find((g) => g.id === groupId);
  if (!group) return doc;
  const parentId = group.parentId;
  let next: ClayDocument = {
    ...doc,
    groups: doc.groups
      .filter((g) => g.id !== groupId)
      .map((g) => (g.parentId === groupId ? { ...g, parentId } : g)),
  };
  for (const p of doc.parts) {
    if (p.groupId === groupId) next = updatePart(next, p.id, { groupId: parentId });
  }
  return next;
}
