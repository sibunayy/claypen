// Pure Layer Shelf tree model: flattens the document hierarchy into display rows (top of the stack
// first, collapsed groups hiding their children) and resolves drag-drop / Move Up / Move Down /
// Unnest into `{ parentId, index }` pairs for `documentStore.moveNode`.
// `index` is in `getChildIds` (ascending sibling) order, i.e. what `insertNodeAt` expects.

import { canReparent, getChildIds, getGroup, getParentId } from '../../core/document/hierarchy';
import type { ClayDocument } from '../../core/document/types';

export interface LayerRow {
  readonly id: string;
  readonly kind: 'part' | 'group';
  readonly depth: number;
  readonly parentId: string | null;
  /** Direct children (groups only; 0 for parts). */
  readonly childCount: number;
}

export type DropZone = 'above' | 'below' | 'into';

export interface MoveTarget {
  readonly parentId: string | null;
  readonly index: number;
}

/** Display rows, top of the stack first. Collapsed groups keep their row but hide descendants. */
export function buildLayerRows(doc: ClayDocument): LayerRow[] {
  const rows: LayerRow[] = [];
  const visit = (parentId: string | null, depth: number, seen: ReadonlySet<string>): void => {
    const children = getChildIds(doc, parentId).slice().reverse();
    for (const id of children) {
      if (seen.has(id)) continue;
      const group = getGroup(doc, id);
      if (group) {
        rows.push({
          id,
          kind: 'group',
          depth,
          parentId,
          childCount: getChildIds(doc, id).length,
        });
        if (!group.collapsed) visit(id, depth + 1, new Set([...seen, id]));
      } else {
        rows.push({ id, kind: 'part', depth, parentId, childCount: 0 });
      }
    }
  };
  visit(null, 0, new Set());
  return rows;
}

/** Where a node dropped on `targetId` (in `zone`) would land, or `null` when the drop is invalid. */
export function resolveDrop(
  doc: ClayDocument,
  dragId: string,
  targetId: string,
  zone: DropZone,
): MoveTarget | null {
  if (dragId === targetId) return null;
  if (zone === 'into') {
    if (!getGroup(doc, targetId) || !canReparent(doc, dragId, targetId)) return null;
    const siblings = getChildIds(doc, targetId).filter((id) => id !== dragId);
    // Appended last = shown first inside the folder.
    return { parentId: targetId, index: siblings.length };
  }
  const parentId = getParentId(doc, targetId);
  if (parentId === undefined || !canReparent(doc, dragId, parentId)) return null;
  const siblings = getChildIds(doc, parentId).filter((id) => id !== dragId);
  const at = siblings.indexOf(targetId);
  if (at < 0) return null;
  // The shelf is drawn top-first, so "above" a row means a higher ascending index.
  return { parentId, index: zone === 'above' ? at + 1 : at };
}

/** One step up (towards the top of the shelf) or down among siblings; `null` at the edge. */
export function resolveStep(doc: ClayDocument, nodeId: string, direction: 'up' | 'down'): MoveTarget | null {
  const parentId = getParentId(doc, nodeId);
  if (parentId === undefined) return null;
  const siblings = getChildIds(doc, parentId);
  const at = siblings.indexOf(nodeId);
  if (at < 0) return null;
  if (direction === 'up') return at >= siblings.length - 1 ? null : { parentId, index: at + 1 };
  return at <= 0 ? null : { parentId, index: at - 1 };
}

/** Moves a nested node out to sit just above its folder; `null` for root nodes. */
export function resolveUnnest(doc: ClayDocument, nodeId: string): MoveTarget | null {
  const parentId = getParentId(doc, nodeId);
  if (parentId === undefined || parentId === null) return null;
  const grandParentId = getParentId(doc, parentId) ?? null;
  const siblings = getChildIds(doc, grandParentId).filter((id) => id !== nodeId);
  const at = siblings.indexOf(parentId);
  return { parentId: grandParentId, index: at < 0 ? siblings.length : at + 1 };
}
