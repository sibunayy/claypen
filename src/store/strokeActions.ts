// Sculpt / groove / paint STROKE lifecycle for the document store.
//
// A continuous drag is ONE history transaction: `begin*` (optional) → many `preview*` calls →
// `commit*` (exactly one undo entry) or `cancel*` (O(1) rollback, e.g. accidental 2nd finger).
// Every preview replaces only the document's sculpt/paint field reference (copy-on-write bricks /
// stroke arrays), so untouched bricks and parts are shared with the undo stack by reference.
//
// After each live edit the slice publishes `lastDirtyBounds` + a bumped `meshPatchSeq` so the 3D
// viewport can run an incremental `patch` remesh of only the chunks under the brush.

import type { StoreApi } from 'zustand';
import { setPaintField, setSculptField } from '../core/document/document';
import type { ClayDocument } from '../core/document/types';
import {
  beginPreview,
  cancelPreview,
  commitPreview,
  pushChange,
  updatePreview,
} from '../core/history/history';
import { unionAABB, type AABB } from '../core/sdf/aabb';
import {
  addOrUpdatePaintStroke,
  EMPTY_PAINT_FIELD,
  isPaintFieldEmpty,
  type PaintStroke,
} from '../core/sdf/paintField';
import { computeSculptBounds, addOrUpdateGroove } from '../core/sdf/sculptField';
import { applySculptStamp, type SculptBrushId, type SculptStampParams } from '../core/sdf/sculptBrush';
import { EMPTY_SCULPT_FIELD, isSculptFieldEmpty, type GrooveStroke } from '../core/sdf/sculptTypes';
import type { DocumentStoreState } from './documentStore';

export interface StrokeSliceState {
  /** World region changed by the most recent live stroke edit (drives incremental remesh). */
  lastDirtyBounds: AABB | null;
  /** Bumps on every live edit / rollback that the viewport should patch-remesh. */
  meshPatchSeq: number;
}

export interface StrokeSliceActions {
  beginSculptPreview: () => void;
  previewSculptStamp: (tool: SculptBrushId, params: SculptStampParams) => void;
  commitSculptStroke: (label?: string) => void;
  cancelSculptStroke: () => void;

  beginGroovePreview: () => void;
  previewGrooveStroke: (stroke: GrooveStroke) => void;
  commitGrooveStroke: (label?: string) => void;
  cancelGrooveStroke: () => void;

  beginPaintPreview: () => void;
  previewPaintStroke: (stroke: PaintStroke) => void;
  commitPaintStroke: (label?: string) => void;
  cancelPaintStroke: () => void;

  clearSculpt: () => void;
  clearPaint: () => void;
}

export type StrokeSlice = StrokeSliceState & StrokeSliceActions;

type SetState = StoreApi<DocumentStoreState>['setState'];
type GetState = StoreApi<DocumentStoreState>['getState'];

interface LiveEdit {
  readonly doc: ClayDocument;
  readonly dirtyBounds: AABB;
}

export function createStrokeSlice(set: SetState, get: GetState): StrokeSlice {
  /** Union of every live dirty region since the stroke began, so a cancel can re-mesh all of it. */
  let strokeDirty: AABB | null = null;

  const begin = (): void => {
    strokeDirty = null;
    const s = get();
    const history = beginPreview(s.history);
    if (history !== s.history) set({ history });
  };

  const live = (build: (d: ClayDocument) => LiveEdit): void => {
    const s = get();
    const edit = build(s.history.present);
    if (edit.doc === s.history.present) return; // brush changed nothing (e.g. Smooth on flat clay)
    strokeDirty = strokeDirty ? unionAABB(strokeDirty, edit.dirtyBounds) : edit.dirtyBounds;
    set({
      history: updatePreview(s.history, edit.doc),
      lastDirtyBounds: edit.dirtyBounds,
      meshPatchSeq: s.meshPatchSeq + 1,
    });
  };

  const commit = (label: string): void => {
    const s = get();
    const history = commitPreview(s.history, label);
    strokeDirty = null;
    if (history !== s.history) set({ history });
  };

  const cancel = (): void => {
    const s = get();
    if (s.history.previewBase === null) return;
    const dirty = strokeDirty;
    strokeDirty = null;
    set({
      history: cancelPreview(s.history),
      // The rolled-back region must be re-meshed, so publish it exactly like a live edit.
      lastDirtyBounds: dirty ?? s.lastDirtyBounds,
      meshPatchSeq: dirty ? s.meshPatchSeq + 1 : s.meshPatchSeq,
    });
  };

  /** Immediate one-step edit with its own dirty region (Clear Sculpt / Clear Paint). */
  const immediate = (next: ClayDocument, label: string, dirtyBounds: AABB): void => {
    const s = get();
    const history = pushChange(s.history, next, label);
    if (history === s.history) return;
    set({ history, lastDirtyBounds: dirtyBounds, meshPatchSeq: s.meshPatchSeq + 1 });
  };

  return {
    lastDirtyBounds: null,
    meshPatchSeq: 0,

    beginSculptPreview: begin,
    previewSculptStamp: (tool, params) =>
      live((d) => {
        const r = applySculptStamp(d.sculptField, tool, params);
        return { doc: setSculptField(d, r.field), dirtyBounds: r.dirtyBounds };
      }),
    commitSculptStroke: (label = 'Sculpt') => commit(label),
    cancelSculptStroke: cancel,

    beginGroovePreview: begin,
    previewGrooveStroke: (stroke) =>
      live((d) => {
        const r = addOrUpdateGroove(d.sculptField, stroke);
        return { doc: setSculptField(d, r.field), dirtyBounds: r.dirtyBounds };
      }),
    commitGrooveStroke: (label = 'Groove') => commit(label),
    cancelGrooveStroke: cancel,

    beginPaintPreview: begin,
    previewPaintStroke: (stroke) =>
      live((d) => {
        const r = addOrUpdatePaintStroke(d.paintField, stroke);
        return { doc: setPaintField(d, r.field), dirtyBounds: r.dirtyBounds };
      }),
    commitPaintStroke: (label = 'Paint') => commit(label),
    cancelPaintStroke: cancel,

    clearSculpt: () => {
      const d = get().history.present;
      if (isSculptFieldEmpty(d.sculptField)) return;
      const bounds = computeSculptBounds(d.sculptField);
      if (!bounds) return;
      immediate(setSculptField(d, EMPTY_SCULPT_FIELD), 'Clear Sculpt', bounds);
    },

    clearPaint: () => {
      const d = get().history.present;
      if (isPaintFieldEmpty(d.paintField)) return;
      let bounds: AABB | null = null;
      for (const s of d.paintField.strokes) bounds = bounds ? unionAABB(bounds, s.bounds) : s.bounds;
      if (!bounds) return;
      immediate(setPaintField(d, EMPTY_PAINT_FIELD), 'Clear Paint', bounds);
    },
  };
}
