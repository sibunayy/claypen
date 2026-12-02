// Structural-sharing undo/redo with drag-preview transactions.
// Zero imports from three, react, or DOM APIs.
//
// Memory model: a HistoryEntry stores a reference to a whole `ClayDocument`, but documents are
// immutable and edits only replace the touched part record(s), so 100 entries cost 100 small
// documents (arrays of references) — never 100 deep clones. Pointer-move preview updates only
// replace `present`; nothing is pushed until `commitPreview`.

import type { ClayDocument } from '../document/types';
import { valueEqual } from '../document/valueEqual';

export const DEFAULT_MAX_HISTORY = 100;

export interface HistoryEntry {
  /** Human label of the action that was applied ON TOP of `doc` (e.g. "Move Star"). */
  readonly label: string;
  /** The document as it was before that action (undo target) / after it (redo target). */
  readonly doc: ClayDocument;
}

export interface HistoryState {
  readonly past: readonly HistoryEntry[];
  readonly present: ClayDocument;
  readonly future: readonly HistoryEntry[];
  readonly maxEntries: number;
  /** Document captured by `beginPreview`; non-null while a drag/slider transaction is live. */
  readonly previewBase: ClayDocument | null;
}

export interface HistoryStep {
  readonly state: HistoryState;
  /** Label of the action that was undone / redone, or `null` when nothing happened. */
  readonly label: string | null;
}

export function createHistory(doc: ClayDocument, maxEntries: number = DEFAULT_MAX_HISTORY): HistoryState {
  return { past: [], present: doc, future: [], maxEntries: Math.max(1, Math.floor(maxEntries)), previewBase: null };
}

/**
 * Element-wise record equality: identical references, or (when a record was rebuilt, e.g. a drag
 * that returned to its start values) value-equal records. Records are tiny, so this stays cheap.
 */
function sameRecords<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !valueEqual(a[i], b[i])) return false;
  return true;
}

/**
 * Document equality: same part / group records (by reference or value), same sculpt and paint
 * field REFERENCES (brick / stroke data is never deep-compared), same print settings, and same
 * scalars.
 */
export function documentsEqual(a: ClayDocument, b: ClayDocument): boolean {
  return (
    a === b ||
    (a.title === b.title &&
      a.finish === b.finish &&
      a.version === b.version &&
      a.sculptField === b.sculptField &&
      a.paintField === b.paintField &&
      (a.printSettings === b.printSettings || valueEqual(a.printSettings, b.printSettings)) &&
      sameRecords(a.parts, b.parts) &&
      sameRecords(a.groups, b.groups))
  );
}

export function canUndo(state: HistoryState): boolean {
  return state.past.length > 0 || state.previewBase !== null;
}

export function canRedo(state: HistoryState): boolean {
  return state.future.length > 0;
}

export function isPreviewing(state: HistoryState): boolean {
  return state.previewBase !== null;
}

function capPast(past: readonly HistoryEntry[], max: number): readonly HistoryEntry[] {
  return past.length > max ? past.slice(past.length - max) : past;
}

/** Replaces the document and clears all history (new project / reset). */
export function resetHistory(state: HistoryState, doc: ClayDocument): HistoryState {
  return createHistory(doc, state.maxEntries);
}

/**
 * Applies an immediate (non-drag) change as ONE undo step. No-op when `next` equals `present`.
 * If a preview is live it is folded into this single step.
 */
export function pushChange(state: HistoryState, next: ClayDocument, label: string): HistoryState {
  const base = state.previewBase ?? state.present;
  if (documentsEqual(base, next)) {
    return state.previewBase === null && state.present === next
      ? state
      : { ...state, present: next, previewBase: null };
  }
  return {
    past: capPast(state.past.concat({ label, doc: base }), state.maxEntries),
    present: next,
    future: [],
    maxEntries: state.maxEntries,
    previewBase: null,
  };
}

// ---------------------------------------------------------------------------
// Preview transactions (drags, sliders, in-progress strokes)
// ---------------------------------------------------------------------------

/** Starts a transaction; the current present is remembered as the rollback / undo base. */
export function beginPreview(state: HistoryState): HistoryState {
  if (state.previewBase !== null) return state;
  return { ...state, previewBase: state.present };
}

/** Live-updates `present` without touching `past`/`future` (begins a transaction if needed). */
export function updatePreview(state: HistoryState, next: ClayDocument): HistoryState {
  const base = state.previewBase ?? state.present;
  if (state.previewBase === base && state.present === next) return state;
  return { ...state, present: next, previewBase: base };
}

/**
 * Ends the transaction on `pointerup`: pushes exactly ONE undo entry labelled `label`, or
 * nothing at all when the final document equals the one the drag started from.
 */
export function commitPreview(state: HistoryState, label: string): HistoryState {
  if (state.previewBase === null) return state;
  if (documentsEqual(state.previewBase, state.present)) {
    return { ...state, present: state.previewBase, previewBase: null };
  }
  return {
    past: capPast(state.past.concat({ label, doc: state.previewBase }), state.maxEntries),
    present: state.present,
    future: [],
    maxEntries: state.maxEntries,
    previewBase: null,
  };
}

/** Rolls the tentative edit back in O(1) (just restores the remembered reference). */
export function cancelPreview(state: HistoryState): HistoryState {
  if (state.previewBase === null) return state;
  return { ...state, present: state.previewBase, previewBase: null };
}

// ---------------------------------------------------------------------------
// Undo / redo
// ---------------------------------------------------------------------------

export function undo(state: HistoryState): HistoryStep {
  const settled = cancelPreview(state);
  const entry = settled.past[settled.past.length - 1];
  if (!entry) {
    return { state: settled, label: null };
  }
  return {
    state: {
      past: settled.past.slice(0, -1),
      present: entry.doc,
      future: [{ label: entry.label, doc: settled.present }, ...settled.future],
      maxEntries: settled.maxEntries,
      previewBase: null,
    },
    label: entry.label,
  };
}

export function redo(state: HistoryState): HistoryStep {
  const settled = cancelPreview(state);
  const entry = settled.future[0];
  if (!entry) {
    return { state: settled, label: null };
  }
  return {
    state: {
      past: capPast(settled.past.concat({ label: entry.label, doc: settled.present }), settled.maxEntries),
      present: entry.doc,
      future: settled.future.slice(1),
      maxEntries: settled.maxEntries,
      previewBase: null,
    },
    label: entry.label,
  };
}

/** Label of the action `undo` would revert, or `null`. */
export function peekUndoLabel(state: HistoryState): string | null {
  return state.past[state.past.length - 1]?.label ?? null;
}

export function peekRedoLabel(state: HistoryState): string | null {
  return state.future[0]?.label ?? null;
}
