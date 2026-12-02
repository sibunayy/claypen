// Immutable structural hierarchy edits: grouping, ungrouping, reparenting, reordering,
// duplicating and world-space transform deltas. Every operation preserves world positions
// (no jump) and returns the SAME document reference when nothing changed.
// Zero imports from three, react, or DOM APIs.

import {
  MAT4_IDENTITY,
  decomposeMat4,
  mat4InvertAffine,
  mat4Mul,
  mat4RotationAxisAngle,
  mat4Scaling,
  mat4Translation,
  mat4TransformPoint3,
} from '../geometry/affine';
import { type Mat4, type Vec3 } from '../geometry/transforms';
import type { PartTransform } from '../sdf/types';
import {
  addGroup,
  addPart,
  createGroup,
  getPart,
  nextGroupId,
  nextPartId,
  removeGroup,
  updateGroup,
  updatePart,
} from './document';
import {
  canReparent,
  getChildIds,
  getGroup,
  getHierarchyIndex,
  getNodeKind,
  getParentId,
  getSelectionCentroid,
  getSelectionWorldBounds,
  getTopLevelSelection,
  getWorldMatrix,
  isEffectivelyLocked,
} from './hierarchy';
import type { ClayDocument, DocumentPart, PartGroup } from './types';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Direct children of a parent in raw array order (independent of `order` keys). */
function directChildren(doc: ClayDocument, parentId: string | null): string[] {
  const ids: string[] = [];
  for (const g of doc.groups) {
    if ((getParentId(doc, g.id) ?? null) === parentId) ids.push(g.id);
  }
  for (const p of doc.parts) {
    if ((getParentId(doc, p.id) ?? null) === parentId) ids.push(p.id);
  }
  return ids;
}

function setOrder(doc: ClayDocument, id: string, order: number): ClayDocument {
  const group = getGroup(doc, id);
  if (group) return group.order === order ? doc : updateGroup(doc, id, { order });
  const part = getPart(doc, id);
  if (!part) return doc;
  return part.order === order ? doc : updatePart(doc, id, { order });
}

/** Sets parent + local transform + sibling order for a part or a group. */
function assignNode(
  doc: ClayDocument,
  id: string,
  parentId: string | null,
  transform: PartTransform,
  order: number,
): ClayDocument {
  if (getGroup(doc, id)) {
    return updateGroup(doc, id, { parentId, transform, order });
  }
  return updatePart(doc, id, { groupId: parentId, transform, order });
}

function worldMatrixOf(doc: ClayDocument, id: string): Mat4 {
  return getWorldMatrix(doc, id) ?? MAT4_IDENTITY;
}

function parentWorldOf(doc: ClayDocument, parentId: string | null): Mat4 {
  return parentId === null ? MAT4_IDENTITY : getHierarchyIndex(doc).groupWorldMatrix(parentId);
}

/** World transform expressed in `parentId`'s local space. */
function localUnder(doc: ClayDocument, parentId: string | null, world: Mat4): PartTransform {
  const inv = mat4InvertAffine(parentWorldOf(doc, parentId));
  return decomposeMat4(mat4Mul(inv, world));
}

/** Re-numbers the direct children of `parentId` to match `orderedIds` (unknown ids appended). */
export function reorderSiblings(
  doc: ClayDocument,
  parentId: string | null,
  orderedIds: readonly string[],
): ClayDocument {
  const children = directChildren(doc, parentId);
  if (children.length === 0) return doc;
  const present = new Set(children);
  const sequence: string[] = [];
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (present.has(id) && !seen.has(id)) {
      sequence.push(id);
      seen.add(id);
    }
  }
  for (const id of children) {
    if (!seen.has(id)) sequence.push(id);
  }

  let next = doc;
  let changed = false;
  for (let i = 0; i < sequence.length; i++) {
    const id = sequence[i];
    if (!id) continue;
    const before = next;
    next = setOrder(next, id, i);
    if (next !== before) changed = true;
  }
  return changed ? next : doc;
}

// ---------------------------------------------------------------------------
// Group / ungroup
// ---------------------------------------------------------------------------

export interface GroupNodesResult {
  readonly doc: ClayDocument;
  readonly groupId: string | null;
}

/**
 * Wraps selected parts / groups into a new Group whose pivot sits at their shared world
 * centroid. Every member's world transform is unchanged (the group transform absorbs the
 * difference), so nothing jumps on screen.
 */
export function groupNodes(
  doc: ClayDocument,
  nodeIds: readonly string[],
  name?: string,
): GroupNodesResult {
  const selection = getTopLevelSelection(doc, nodeIds).filter((id) => getNodeKind(doc, id) !== null);
  if (selection.length === 0) return { doc, groupId: null };

  const parents = new Set(selection.map((id) => getParentId(doc, id) ?? null));
  const parentId = parents.size === 1 ? (Array.from(parents)[0] ?? null) : null;
  const parentChildren = directChildren(doc, parentId);
  const firstIndex = Math.max(
    0,
    Math.min(...selection.map((id) => {
      const at = parentChildren.indexOf(id);
      return at < 0 ? parentChildren.length : at;
    })),
  );

  const centroid =
    getSelectionCentroid(doc, selection) ??
    (() => {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const id of selection) {
        const p = mat4TransformPoint3(worldMatrixOf(doc, id), [0, 0, 0]);
        x += p[0];
        y += p[1];
        z += p[2];
      }
      const n = Math.max(1, selection.length);
      return [x / n, y / n, z / n] as Vec3;
    })();

  // Group world matrix is a pure translation to the centroid; its local transform is that
  // translation expressed under the chosen parent.
  const groupWorld = mat4Translation(centroid);
  const groupLocal = localUnder(doc, parentId, groupWorld);
  const created = createGroup(doc, name);
  const groupId = created.groupId;
  let next = updateGroup(created.doc, groupId, {
    parentId,
    transform: groupLocal,
    order: firstIndex,
  });

  const invGroupWorld = mat4InvertAffine(groupWorld);
  const selectedSet = new Set(selection);
  const oldParents = new Set<string | null>();

  for (const id of selection) {
    const oldParent = getParentId(doc, id) ?? null;
    oldParents.add(oldParent);
    const local = decomposeMat4(mat4Mul(invGroupWorld, worldMatrixOf(doc, id)));
    next = assignNode(next, id, groupId, local, 0);
  }
  next = reorderSiblings(next, groupId, selection);

  // Keep every non-member's relative order; insert the new group where the first member was.
  const rest = parentChildren.filter((id) => !selectedSet.has(id));
  const insertAt = Math.min(firstIndex, rest.length);
  next = reorderSiblings(next, parentId, [
    ...rest.slice(0, insertAt),
    groupId,
    ...rest.slice(insertAt),
  ]);

  for (const oldParent of oldParents) {
    if (oldParent === parentId) continue;
    next = reorderSiblings(next, oldParent, directChildren(next, oldParent));
  }

  return { doc: next, groupId };
}

/**
 * Promotes a group's direct children to its parent, baking the group transform into each
 * child so their world transforms are unchanged. The group record is removed.
 */
export function ungroupNode(doc: ClayDocument, groupId: string): ClayDocument {
  const group = getGroup(doc, groupId);
  if (!group) return doc;

  const parentId = getParentId(doc, groupId) ?? null;
  const parentChildren = directChildren(doc, parentId);
  const at = Math.max(0, parentChildren.indexOf(groupId));
  const children = getChildIds(doc, groupId);

  let next = doc;
  for (const childId of children) {
    const local = localUnder(doc, parentId, worldMatrixOf(doc, childId));
    next = assignNode(next, childId, parentId, local, 0);
  }

  next = removeGroup(next, groupId);
  const sequence = [
    ...parentChildren.slice(0, at),
    ...children,
    ...parentChildren.slice(at + 1).filter((id) => id !== groupId),
  ];
  return reorderSiblings(next, parentId, sequence);
}

// ---------------------------------------------------------------------------
// Reparent / reorder
// ---------------------------------------------------------------------------

/**
 * Moves a part or group under `newParentId` (null = root) at `targetIndex`, preserving its
 * world transform. Cycles are rejected (returns the original document).
 */
export function reparentNode(
  doc: ClayDocument,
  nodeId: string,
  newParentId: string | null,
  targetIndex?: number,
): ClayDocument {
  if (!canReparent(doc, nodeId, newParentId)) return doc;
  const oldParent = getParentId(doc, nodeId) ?? null;
  if (oldParent === newParentId && targetIndex === undefined) return doc;

  const world = worldMatrixOf(doc, nodeId);
  const local = localUnder(doc, newParentId, world);
  let next = assignNode(doc, nodeId, newParentId, local, 0);

  if (oldParent !== newParentId) {
    const oldSequence = directChildren(doc, oldParent).filter((id) => id !== nodeId);
    next = reorderSiblings(next, oldParent, oldSequence);
  }

  const base = directChildren(doc, newParentId).filter((id) => id !== nodeId);
  const insertAt =
    targetIndex === undefined
      ? base.length
      : Math.max(0, Math.min(base.length, Math.trunc(targetIndex)));
  const sequence = [...base.slice(0, insertAt), nodeId, ...base.slice(insertAt)];
  return reorderSiblings(next, newParentId, sequence);
}

/**
 * Moves a part or group under `newParentId` at sibling `index` (in `getChildIds` order —
 * i.e. the same order `reorderSiblings` assigns), preserving its world transform, in ONE
 * immutable edit. Rejects cycles. A drop at the end of a group nests into it; a drop at the
 * root re-parents out. Used by the Layer Shelf drag-and-drop and the accessible Move Up/Down
 * controls so a gesture never becomes two undo steps.
 */
export function insertNodeAt(
  doc: ClayDocument,
  nodeId: string,
  newParentId: string | null,
  index: number,
): ClayDocument {
  if (!canReparent(doc, nodeId, newParentId)) return doc;
  const oldParent = getParentId(doc, nodeId) ?? null;

  const world = worldMatrixOf(doc, nodeId);
  const local = localUnder(doc, newParentId, world);
  let next = assignNode(doc, nodeId, newParentId, local, 0);

  if (oldParent !== newParentId) {
    const oldSequence = directChildren(next, oldParent).filter((id) => id !== nodeId);
    next = reorderSiblings(next, oldParent, oldSequence);
  }

  const siblings = getChildIds(doc, newParentId).filter((id) => id !== nodeId);
  const at = Math.max(0, Math.min(siblings.length, Math.trunc(index)));
  const sequence = [...siblings.slice(0, at), nodeId, ...siblings.slice(at)];
  return reorderSiblings(next, newParentId, sequence);
}

// ---------------------------------------------------------------------------
// Duplicate
// ---------------------------------------------------------------------------

export interface DuplicateNodesResult {
  readonly doc: ClayDocument;
  readonly newIds: string[];
}

const DUPLICATE_OFFSET_MM = 6;

interface CloneResult {
  readonly doc: ClayDocument;
  readonly id: string;
}

function cloneNode(doc: ClayDocument, id: string, parentId: string | null): CloneResult | null {
  const group = getGroup(doc, id);
  if (group) {
    const newId = nextGroupId(doc);
    const clone: PartGroup = {
      ...group,
      id: newId,
      name: `${group.name} copy`,
      parentId,
      order: 0,
    };
    let next = addGroup(doc, clone);
    const childIds: string[] = [];
    for (const childId of getChildIds(doc, id)) {
      const child = cloneNode(next, childId, newId);
      if (child) {
        next = child.doc;
        childIds.push(child.id);
      }
    }
    next = reorderSiblings(next, newId, childIds);
    return { doc: next, id: newId };
  }

  const part = getPart(doc, id);
  if (!part) return null;
  const baseId = part.id.replace(/-\d+$/, '') || part.shape;
  const newId = nextPartId(doc, baseId);
  const copy: DocumentPart = {
    ...part,
    id: newId,
    name: `${part.name} copy`,
    groupId: parentId,
    locked: false,
    order: 0,
  };
  return { doc: addPart(doc, copy), id: newId };
}

/**
 * Duplicates single / multi parts or whole nested groups with fresh ids. Each duplicated
 * top-level node is nudged +6 mm in world X so it is visibly distinct from its original.
 */
export function duplicateNodes(doc: ClayDocument, nodeIds: readonly string[]): DuplicateNodesResult {
  const selection = getTopLevelSelection(doc, nodeIds).filter((id) => getNodeKind(doc, id) !== null);
  if (selection.length === 0) return { doc, newIds: [] };

  let next = doc;
  const newIds: string[] = [];
  for (const id of selection) {
    const parentId = getParentId(doc, id) ?? null;
    const clone = cloneNode(next, id, parentId);
    if (!clone) continue;
    next = clone.doc;
    const sequence = [...directChildren(next, parentId).filter((child) => child !== clone.id), clone.id];
    next = reorderSiblings(next, parentId, sequence);
    next = applyWorldTransformDelta(next, [clone.id], {
      kind: 'translate',
      delta: [DUPLICATE_OFFSET_MM, 0, 0],
    });
    newIds.push(clone.id);
  }
  return { doc: next, newIds };
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

/** Deletes selected parts / groups (and a group's whole subtree) in one immutable edit. */
export function removeNodes(doc: ClayDocument, nodeIds: readonly string[]): ClayDocument {
  const selection = getTopLevelSelection(doc, nodeIds).filter((id) => getNodeKind(doc, id) !== null);
  if (selection.length === 0) return doc;

  const parts = new Set<string>();
  const groups = new Set<string>();
  const collectGroup = (groupId: string): void => {
    if (groups.has(groupId)) return;
    groups.add(groupId);
    for (const childId of getChildIds(doc, groupId)) {
      if (getGroup(doc, childId)) collectGroup(childId);
      else parts.add(childId);
    }
  };
  for (const id of selection) {
    if (getGroup(doc, id)) collectGroup(id);
    else if (getPart(doc, id)) parts.add(id);
  }

  const nextParts = doc.parts.filter((p) => !parts.has(p.id));
  const nextGroups = doc.groups.filter((g) => !groups.has(g.id));
  if (nextParts.length === doc.parts.length && nextGroups.length === doc.groups.length) return doc;
  return { ...doc, parts: nextParts, groups: nextGroups };
}

// ---------------------------------------------------------------------------
// World transform deltas (gizmo / nudging / duplicates)
// ---------------------------------------------------------------------------

export type WorldTransformDelta =
  | { readonly kind: 'translate'; readonly delta: Vec3 }
  | { readonly kind: 'rotate'; readonly axis: Vec3; readonly angle: number }
  | { readonly kind: 'scale'; readonly scale: Vec3 };

/** Builds the world-space matrix for a delta around `pivot`. */
export function worldDeltaMatrix(delta: WorldTransformDelta, pivot: Vec3): Mat4 {
  if (delta.kind === 'translate') return mat4Translation(delta.delta);
  const toPivot = mat4Translation(pivot);
  const fromPivot = mat4Translation([-pivot[0], -pivot[1], -pivot[2]]);
  const linear =
    delta.kind === 'rotate'
      ? mat4RotationAxisAngle(delta.axis, delta.angle)
      : mat4Scaling(delta.scale);
  return mat4Mul(toPivot, mat4Mul(linear, fromPivot));
}

/**
 * Applies a world translate / rotate / scale to the selection around a shared pivot.
 * Descendants of a selected ancestor are dropped first, so a child is never transformed twice.
 * Locked nodes are ignored. Returns the original document when nothing moved.
 */
export function applyWorldTransformDelta(
  doc: ClayDocument,
  selectedIds: readonly string[],
  delta: WorldTransformDelta,
  pivotOverride?: Vec3,
): ClayDocument {
  const selection = getTopLevelSelection(doc, selectedIds).filter(
    (id) => getNodeKind(doc, id) !== null && !isEffectivelyLocked(doc, id),
  );
  if (selection.length === 0) return doc;

  const pivot = pivotOverride ?? getSelectionCentroid(doc, selection) ?? [0, 0, 0];
  const deltaMatrix = worldDeltaMatrix(delta, pivot);

  let next = doc;
  for (const id of selection) {
    const world = worldMatrixOf(doc, id);
    const newWorld = mat4Mul(deltaMatrix, world);
    const parentId = getParentId(doc, id) ?? null;
    const local = localUnder(doc, parentId, newWorld);
    if (getGroup(next, id)) {
      next = updateGroup(next, id, { transform: local });
    } else {
      next = updatePart(next, id, { transform: local });
    }
  }
  return next;
}

/**
 * Left-multiplies every listed node's WORLD matrix by `matrix` (locks are ignored — used by
 * document-wide auto-fixes). Nodes must not be descendants of one another; parent groups that
 * are not listed keep their transform, so each node is re-expressed under its own parent.
 */
export function applyWorldMatrixToNodes(
  doc: ClayDocument,
  nodeIds: readonly string[],
  matrix: Mat4,
): ClayDocument {
  let next = doc;
  for (const id of nodeIds) {
    if (getNodeKind(doc, id) === null) continue;
    const newWorld = mat4Mul(matrix, worldMatrixOf(doc, id));
    const parentId = getParentId(doc, id) ?? null;
    const local = localUnder(doc, parentId, newWorld);
    next = getGroup(next, id)
      ? updateGroup(next, id, { transform: local })
      : updatePart(next, id, { transform: local });
  }
  return next;
}

/** Convenience: world-space translation by `(dx, dy, dz)` mm. */
export function translateSelection(
  doc: ClayDocument,
  selectedIds: readonly string[],
  dx: number,
  dy: number,
  dz: number,
): ClayDocument {
  return applyWorldTransformDelta(doc, selectedIds, { kind: 'translate', delta: [dx, dy, dz] });
}

/** World-space AABB of the transformable selection (helper for gizmo / framing). */
export function selectionBounds(doc: ClayDocument, selectedIds: readonly string[]) {
  return getSelectionWorldBounds(doc, getTopLevelSelection(doc, selectedIds));
}
