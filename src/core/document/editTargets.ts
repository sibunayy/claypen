// Which parts a whole-model tool (Slice, Voxel Remesh) acts on. Pure document queries.
// Zero imports from three, react, or DOM APIs.

import { getSelectionDescendants, isEffectivelyLocked, isEffectivelyVisible } from './hierarchy';
import { compiledOperation } from './toSceneParts';
import type { ClayDocument } from './types';

/**
 * Parts the Slice tool cuts: the selected unlocked parts when something is selected, otherwise every
 * unlocked, visible clay part. Cut Outs are never sliced (they are shown as ghosts).
 */
export function sliceTargetIds(doc: ClayDocument, selectedIds: readonly string[]): string[] {
  const pool =
    selectedIds.length > 0 ? getSelectionDescendants(doc, selectedIds) : doc.parts.map((p) => p.id);
  const wanted = new Set(pool);
  return doc.parts
    .filter(
      (p) =>
        wanted.has(p.id) &&
        compiledOperation(p) === 'add' &&
        isEffectivelyVisible(doc, p.id) &&
        !isEffectivelyLocked(doc, p.id),
    )
    .map((p) => p.id);
}

export type RemeshScopeId = 'selected' | 'all';

/**
 * Parts Voxel Remesh fuses: the selection (`selected`) or every part (`all`), always limited to
 * visible, unlocked parts. Cut Outs are included so they carve the fused piece and are baked in.
 */
export function remeshTargetIds(
  doc: ClayDocument,
  scope: RemeshScopeId,
  selectedIds: readonly string[],
): string[] {
  const pool =
    scope === 'selected' ? getSelectionDescendants(doc, selectedIds) : doc.parts.map((p) => p.id);
  const wanted = new Set(pool);
  return doc.parts
    .filter((p) => wanted.has(p.id) && isEffectivelyVisible(doc, p.id) && !isEffectivelyLocked(doc, p.id))
    .map((p) => p.id);
}
