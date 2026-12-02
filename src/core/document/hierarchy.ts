// Pure hierarchy queries: effective (world) transforms, inherited visibility / lock / mirror,
// selection expansion, reparent validation and world bounds for any mix of parts and groups.
// Zero imports from three, react, or DOM APIs.

import {
  MAT4_IDENTITY,
  decomposeMat4,
  mat4IsIdentity,
  mat4Mul,
} from '../geometry/affine';
import { composeTransformMatrix, type Mat4, type Vec3 } from '../geometry/transforms';
import { computePartBounds, type WorldBounds } from '../sdf/bounds';
import type { PartTransform } from '../sdf/types';
import type { ClayDocument, DocumentPart, PartGroup } from './types';

/** Inherited flags of a group including its own (nearest ancestor chain, cycle-safe). */
export interface GroupFlags {
  readonly visible: boolean;
  readonly locked: boolean;
  readonly mirrored: boolean;
}

/**
 * Per-`doc.groups` lookup tables (memoised per array identity, so editing a part never rebuilds
 * them). Resolves group world matrices and inherited flags once, then answers per-part queries.
 */
export interface HierarchyIndex {
  readonly groups: ReadonlyMap<string, PartGroup>;
  /** True when at least one group carries a non-identity transform. */
  readonly hasTransforms: boolean;
  groupWorldMatrix(groupId: string): Mat4;
  groupFlags(groupId: string): GroupFlags;
  /** World transform of a part (the part's own transform object when no group moves it). */
  partTransform(part: DocumentPart): PartTransform;
  partVisible(part: DocumentPart): boolean;
  partLocked(part: DocumentPart): boolean;
  partMirrored(part: DocumentPart): boolean;
}

const OPEN_FLAGS: GroupFlags = { visible: true, locked: false, mirrored: false };

function groupLocalMatrix(g: PartGroup): Mat4 {
  return composeTransformMatrix(g.transform);
}

function buildIndex(groupList: readonly PartGroup[]): HierarchyIndex {
  const groups = new Map<string, PartGroup>(groupList.map((g) => [g.id, g]));
  const worldMemo = new Map<string, Mat4>();
  const flagMemo = new Map<string, GroupFlags>();
  /** Keeps the effective transform object stable across calls (ScenePart cache friendly). */
  const partTransformMemo = new WeakMap<DocumentPart, PartTransform>();
  let hasTransforms = false;
  for (const g of groupList) {
    if (!mat4IsIdentity(groupLocalMatrix(g))) hasTransforms = true;
  }

  const world = (id: string, visiting: Set<string>): Mat4 => {
    const hit = worldMemo.get(id);
    if (hit) return hit;
    const g = groups.get(id);
    if (!g || visiting.has(id)) return MAT4_IDENTITY;
    visiting.add(id);
    const parent = g.parentId !== null ? world(g.parentId, visiting) : MAT4_IDENTITY;
    visiting.delete(id);
    const m = mat4IsIdentity(parent) ? groupLocalMatrix(g) : mat4Mul(parent, groupLocalMatrix(g));
    worldMemo.set(id, m);
    return m;
  };

  const flags = (id: string, visiting: Set<string>): GroupFlags => {
    const hit = flagMemo.get(id);
    if (hit) return hit;
    const g = groups.get(id);
    if (!g || visiting.has(id)) return OPEN_FLAGS;
    visiting.add(id);
    const p = g.parentId !== null ? flags(g.parentId, visiting) : OPEN_FLAGS;
    visiting.delete(id);
    const f: GroupFlags = {
      visible: g.visible && p.visible,
      locked: g.locked || p.locked,
      mirrored: g.mirrorX || p.mirrored,
    };
    flagMemo.set(id, f);
    return f;
  };

  const flagsOf = (groupId: string | null): GroupFlags =>
    groupId === null ? OPEN_FLAGS : flags(groupId, new Set());

  return {
    groups,
    hasTransforms,
    groupWorldMatrix: (id) => world(id, new Set()),
    groupFlags: (id) => flags(id, new Set()),
    partTransform: (part) => {
      if (!hasTransforms || part.groupId === null || !groups.has(part.groupId)) return part.transform;
      const cached = partTransformMemo.get(part);
      if (cached) return cached;
      const gm = world(part.groupId, new Set());
      const result = mat4IsIdentity(gm)
        ? part.transform
        : decomposeMat4(mat4Mul(gm, composeTransformMatrix(part.transform)));
      partTransformMemo.set(part, result);
      return result;
    },
    partVisible: (part) => part.visible && flagsOf(part.groupId).visible,
    partLocked: (part) => part.locked || flagsOf(part.groupId).locked,
    partMirrored: (part) => part.mirrorX || flagsOf(part.groupId).mirrored,
  };
}

const indexCache = new WeakMap<readonly PartGroup[], HierarchyIndex>();

export function getHierarchyIndex(doc: ClayDocument): HierarchyIndex {
  let index = indexCache.get(doc.groups);
  if (!index) {
    index = buildIndex(doc.groups);
    indexCache.set(doc.groups, index);
  }
  return index;
}

// ---------------------------------------------------------------------------
// Node lookup
// ---------------------------------------------------------------------------

export type NodeKind = 'part' | 'group';

export function getGroup(doc: ClayDocument, id: string): PartGroup | undefined {
  return doc.groups.find((g) => g.id === id);
}

function findPart(doc: ClayDocument, id: string): DocumentPart | undefined {
  return doc.parts.find((p) => p.id === id);
}

export function getNodeKind(doc: ClayDocument, id: string): NodeKind | null {
  if (doc.groups.some((g) => g.id === id)) return 'group';
  if (doc.parts.some((p) => p.id === id)) return 'part';
  return null;
}

/** Parent group id (`null` = document root), or `undefined` when the node does not exist. */
export function getParentId(doc: ClayDocument, id: string): string | null | undefined {
  const g = getGroup(doc, id);
  if (g) return g.parentId !== null && getGroup(doc, g.parentId) ? g.parentId : null;
  const p = findPart(doc, id);
  if (p) return p.groupId !== null && getGroup(doc, p.groupId) ? p.groupId : null;
  return undefined;
}

/** Ancestor group ids, nearest first (cycle-safe). */
export function getAncestorIds(doc: ClayDocument, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let cur = getParentId(doc, id);
  while (cur !== null && cur !== undefined && !seen.has(cur)) {
    out.push(cur);
    seen.add(cur);
    cur = getParentId(doc, cur);
  }
  return out;
}

export function isDescendantOf(doc: ClayDocument, id: string, ancestorId: string): boolean {
  return getAncestorIds(doc, id).includes(ancestorId);
}

function siblingKey(doc: ClayDocument, id: string): { key: number; group: boolean; index: number } {
  const gi = doc.groups.findIndex((g) => g.id === id);
  const g = doc.groups[gi];
  if (g) return { key: g.order, group: true, index: gi };
  const pi = doc.parts.findIndex((p) => p.id === id);
  const p = doc.parts[pi];
  return { key: p?.order ?? pi, group: false, index: pi };
}

/** Direct children (parts + groups interleaved) of a group / the root, in sibling order. */
export function getChildIds(doc: ClayDocument, parentId: string | null): string[] {
  const ids: string[] = [];
  for (const g of doc.groups) {
    if ((getParentId(doc, g.id) ?? null) === parentId) ids.push(g.id);
  }
  for (const p of doc.parts) {
    if ((getParentId(doc, p.id) ?? null) === parentId) ids.push(p.id);
  }
  const keyed = ids.map((id) => ({ id, ...siblingKey(doc, id) }));
  keyed.sort((a, b) => a.key - b.key || Number(b.group) - Number(a.group) || a.index - b.index);
  return keyed.map((k) => k.id);
}

/** True when `nodeId` may move under `newParentId` (null = root) without creating a cycle. */
export function canReparent(doc: ClayDocument, nodeId: string, newParentId: string | null): boolean {
  const kind = getNodeKind(doc, nodeId);
  if (kind === null) return false;
  if (newParentId === null) return true;
  if (newParentId === nodeId || !getGroup(doc, newParentId)) return false;
  if (kind === 'group' && isDescendantOf(doc, newParentId, nodeId)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Effective (inherited) properties
// ---------------------------------------------------------------------------

/**
 * World transform of a part or group: every ancestor group's transform composed down to the
 * node's own (parent translate / rotateZYX / scale → child). `undefined` for unknown ids.
 */
export function getEffectiveTransform(doc: ClayDocument, id: string): PartTransform | undefined {
  const index = getHierarchyIndex(doc);
  const g = index.groups.get(id);
  if (g) {
    if (g.parentId === null || !index.groups.has(g.parentId)) return g.transform;
    return decomposeMat4(index.groupWorldMatrix(id));
  }
  const p = findPart(doc, id);
  return p ? index.partTransform(p) : undefined;
}

/** World matrix of the node's PARENT (identity at the root). */
export function getParentWorldMatrix(doc: ClayDocument, id: string): Mat4 {
  const parent = getParentId(doc, id);
  if (parent === null || parent === undefined) return MAT4_IDENTITY;
  return getHierarchyIndex(doc).groupWorldMatrix(parent);
}

/** World matrix of any node (parts: parent world · local). */
export function getWorldMatrix(doc: ClayDocument, id: string): Mat4 | undefined {
  const index = getHierarchyIndex(doc);
  if (index.groups.has(id)) return index.groupWorldMatrix(id);
  const p = findPart(doc, id);
  if (!p) return undefined;
  const parent = getParentWorldMatrix(doc, id);
  const local = composeTransformMatrix(p.transform);
  return mat4IsIdentity(parent) ? local : mat4Mul(parent, local);
}

export function isEffectivelyVisible(doc: ClayDocument, id: string): boolean {
  const index = getHierarchyIndex(doc);
  const g = index.groups.get(id);
  if (g) return index.groupFlags(id).visible;
  const p = findPart(doc, id);
  return p ? index.partVisible(p) : false;
}

export function isEffectivelyLocked(doc: ClayDocument, id: string): boolean {
  const index = getHierarchyIndex(doc);
  const g = index.groups.get(id);
  if (g) return index.groupFlags(id).locked;
  const p = findPart(doc, id);
  return p ? index.partLocked(p) : false;
}

export function isEffectivelyMirrored(doc: ClayDocument, id: string): boolean {
  const index = getHierarchyIndex(doc);
  const g = index.groups.get(id);
  if (g) return index.groupFlags(id).mirrored;
  const p = findPart(doc, id);
  return p ? index.partMirrored(p) : false;
}

// ---------------------------------------------------------------------------
// Selection expansion
// ---------------------------------------------------------------------------

/** Drops ids whose ancestor is also selected (so nothing is transformed twice) and unknown ids. */
export function getTopLevelSelection(doc: ClayDocument, ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id) || getNodeKind(doc, id) === null) continue;
    seen.add(id);
    if (getAncestorIds(doc, id).some((a) => wanted.has(a))) continue;
    out.push(id);
  }
  return out;
}

function collectLeafParts(doc: ClayDocument, groupId: string, into: Set<string>, seen: Set<string>): void {
  if (seen.has(groupId)) return;
  seen.add(groupId);
  for (const childId of getChildIds(doc, groupId)) {
    if (getGroup(doc, childId)) collectLeafParts(doc, childId, into, seen);
    else into.add(childId);
  }
}

/** Every unique leaf Part id covered by any mix of selected Parts and Groups (document order). */
export function getSelectionDescendants(doc: ClayDocument, selectedIds: readonly string[]): string[] {
  const covered = new Set<string>();
  const seen = new Set<string>();
  for (const id of selectedIds) {
    if (getGroup(doc, id)) collectLeafParts(doc, id, covered, seen);
    else if (findPart(doc, id)) covered.add(id);
  }
  return doc.parts.filter((p) => covered.has(p.id)).map((p) => p.id);
}

// ---------------------------------------------------------------------------
// World bounds / pivots
// ---------------------------------------------------------------------------

/** World AABB of one part at its effective transform (mirror twin ignored, any operation). */
export function getPartWorldBounds(doc: ClayDocument, part: DocumentPart, pad: number = 0): WorldBounds {
  const index = getHierarchyIndex(doc);
  return computePartBounds({ ...part, transform: index.partTransform(part), mirrorX: false }, pad);
}

/** Union world AABB of every leaf part covered by `ids`, or `null` when none. */
export function getSelectionWorldBounds(doc: ClayDocument, ids: readonly string[]): WorldBounds | null {
  const leafIds = new Set(getSelectionDescendants(doc, ids));
  let b: WorldBounds | null = null;
  for (const part of doc.parts) {
    if (!leafIds.has(part.id)) continue;
    const pb = getPartWorldBounds(doc, part);
    b = b
      ? {
          minX: Math.min(b.minX, pb.minX),
          minY: Math.min(b.minY, pb.minY),
          minZ: Math.min(b.minZ, pb.minZ),
          maxX: Math.max(b.maxX, pb.maxX),
          maxY: Math.max(b.maxY, pb.maxY),
          maxZ: Math.max(b.maxZ, pb.maxZ),
        }
      : pb;
  }
  return b;
}

export function worldBoundsCentre(b: WorldBounds): Vec3 {
  return [(b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5];
}

/** Centroid used as a group / gizmo pivot: the centre of the selection's world bounds. */
export function getSelectionCentroid(doc: ClayDocument, ids: readonly string[]): Vec3 | null {
  const b = getSelectionWorldBounds(doc, ids);
  return b ? worldBoundsCentre(b) : null;
}

/**
 * Selection the transform gizmo may act on: top-level nodes that exist and are not effectively
 * locked. Empty → the gizmo stays hidden.
 */
export function getTransformableSelection(doc: ClayDocument, ids: readonly string[]): string[] {
  return getTopLevelSelection(doc, ids).filter((id) => !isEffectivelyLocked(doc, id));
}
