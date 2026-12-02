// Debounced autosave of the live document into the active saved toy.
//
// - Subscribes to the document store; every committed change (re)arms a ~900 ms timer, with a hard
//   ceiling so a long, never-pausing session still saves every few seconds.
// - Each save grabs a crisp 320 px thumbnail SYNCHRONOUSLY from the live studio (render + copy in
//   one task through `studioBus.capturePreviewPng`, never a cleared WebGL buffer). When the 3D
//   pane has no live canvas the previous thumbnail is simply kept.
// - Pending work is flushed immediately on `visibilitychange` (hidden) and `pagehide`, and by the
//   gallery before it switches toys. Mid-drag, the committed document (not the tentative preview)
//   is what gets written.
// - Only lightweight JSON + `assetIds` are stored; meshes stay in the deduplicated AssetStore.

import type { ClayDocument } from '../core/document/types';
import { useDocumentStore } from '../store/documentStore';
import { studioBus } from '../viewport3d/studioBus';
import { saveProject, summaryOf, type ProjectSummary } from './projectStorage';

export const AUTOSAVE_DELAY_MS = 900;
/** A save is never postponed longer than this, however busy the editing is. */
export const AUTOSAVE_MAX_WAIT_MS = 5000;
export const THUMBNAIL_SIZE_PX = 320;

type SavedListener = (summary: ProjectSummary) => void;

let targetId: string | null = null;
let lastSavedDoc: ClayDocument | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let pendingSince = 0;
let listener: SavedListener | null = null;
let stopSubscriptions: (() => void) | null = null;
const thumbnailTimers = new Set<ReturnType<typeof setTimeout>>();
/** Bumped on every target switch so late async work for an old toy is ignored. */
let epoch = 0;

/** The document that is safe to save: the committed one, never a tentative drag preview. */
function committedDocument(): ClayDocument {
  const { history } = useDocumentStore.getState();
  return history.previewBase ?? history.present;
}

/** Captures the live studio as a small PNG data URL; `''` when no 3D context is available. */
export function captureThumbnail(): string {
  try {
    return studioBus.capturePreviewPng(THUMBNAIL_SIZE_PX);
  } catch {
    return '';
  }
}

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function clearThumbnailTimers(): void {
  for (const t of thumbnailTimers) clearTimeout(t);
  thumbnailTimers.clear();
}

/** Called after every successful save so the gallery list can update in place. */
export function setAutosaveListener(next: SavedListener | null): void {
  listener = next;
}

export function getAutosaveTarget(): string | null {
  return targetId;
}

/**
 * Points autosave at a toy. `baseline` is the document already persisted (or about to be) under
 * `id`, so loading a toy never triggers a pointless write. Pass `null` to pause saving.
 */
export function setAutosaveTarget(id: string | null, baseline?: ClayDocument): void {
  clearTimer();
  clearThumbnailTimers();
  epoch++;
  targetId = id;
  lastSavedDoc = id === null ? null : (baseline ?? committedDocument());
}

/** Drops any scheduled (not yet started) save. */
export function cancelPendingAutosave(): void {
  clearTimer();
}

function schedule(): void {
  if (targetId === null) return;
  const now = Date.now();
  if (timer === null) pendingSince = now;
  clearTimer();
  const remainingCeiling = Math.max(0, AUTOSAVE_MAX_WAIT_MS - (now - pendingSince));
  timer = setTimeout(() => {
    timer = null;
    void flushAutosave();
  }, Math.min(AUTOSAVE_DELAY_MS, remainingCeiling));
}

/**
 * Writes the current document to the active toy right now (thumbnail included). Resolves with the
 * saved summary, or `null` when there was nothing new to save. The write begins synchronously.
 */
export function flushAutosave(): Promise<ProjectSummary | null> {
  clearTimer();
  const id = targetId;
  if (id === null) return Promise.resolve(null);
  const doc = committedDocument();
  if (doc === lastSavedDoc) return Promise.resolve(null);
  lastSavedDoc = doc;
  const thumb = captureThumbnail();
  const myEpoch = epoch;
  return saveProject({
    id,
    document: doc,
    ...(thumb ? { thumbnailDataUrl: thumb } : {}),
  }).then(
    (record) => {
      const summary = summaryOf(record);
      if (myEpoch === epoch) listener?.(summary);
      return summary;
    },
    () => null,
  );
}

/**
 * Re-captures the thumbnail of the active toy without touching `updatedAt`. Used when a toy has
 * just been opened or created (the clay is still meshing) and when the gallery is about to show.
 */
export function refreshThumbnailNow(): Promise<ProjectSummary | null> {
  const id = targetId;
  if (id === null) return Promise.resolve(null);
  const thumb = captureThumbnail();
  if (!thumb) return Promise.resolve(null);
  const myEpoch = epoch;
  return saveProject({
    id,
    document: committedDocument(),
    thumbnailDataUrl: thumb,
    touchUpdatedAt: false,
  }).then(
    (record) => {
      const summary = summaryOf(record);
      if (myEpoch === epoch) listener?.(summary);
      return summary;
    },
    () => null,
  );
}

/**
 * Captures a thumbnail shortly after a toy appears (once the first clay has meshed) and once more
 * when the crisp version has landed. Cancelled by the next target switch.
 */
export function scheduleThumbnailRefresh(delaysMs: readonly number[] = [1100, 3200]): void {
  clearThumbnailTimers();
  const myEpoch = epoch;
  for (const delay of delaysMs) {
    const t = setTimeout(() => {
      thumbnailTimers.delete(t);
      if (myEpoch !== epoch) return;
      void refreshThumbnailNow();
    }, delay);
    thumbnailTimers.add(t);
  }
}

/** Idempotent app-level wiring: document subscription + page-lifecycle flushes. */
export function startAutosave(): () => void {
  if (stopSubscriptions) return stopSubscriptions;

  const unsubscribe = useDocumentStore.subscribe((state, prev) => {
    if (targetId === null || state.history === prev.history) return;
    if ((state.history.previewBase ?? state.history.present) === lastSavedDoc) return;
    schedule();
  });

  const onHidden = (): void => {
    void flushAutosave();
  };
  const onVisibility = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onHidden();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onHidden);
    document.addEventListener('visibilitychange', onVisibility);
  }

  stopSubscriptions = () => {
    unsubscribe();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onHidden);
      document.removeEventListener('visibilitychange', onVisibility);
    }
    clearTimer();
    clearThumbnailTimers();
    stopSubscriptions = null;
  };
  return stopSubscriptions;
}

/** Resets all module state (Vitest only). */
export function resetAutosaveForTests(): void {
  stopSubscriptions?.();
  clearTimer();
  clearThumbnailTimers();
  targetId = null;
  lastSavedDoc = null;
  listener = null;
  epoch = 0;
}
