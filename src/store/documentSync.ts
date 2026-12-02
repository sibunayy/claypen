import { useDocumentStore } from './documentStore';
import { useUIStore } from './uiStore';

/**
 * Keeps the legacy UI store in step with the document store (document = source of truth):
 *   document.finish          ⇄ ui.clayFinish
 *   document.selectedPartId  ⇄ ui.pickedPartId
 *   document.title           ⇄ ui.projectTitle
 * Returns an unsubscribe function.
 */
export function syncDocumentWithUI(): () => void {
  const doc = useDocumentStore;
  const ui = useUIStore;

  // Document → UI (initial + ongoing)
  const pushToUI = (): void => {
    const d = doc.getState();
    const u = ui.getState();
    const present = d.history.present;
    if (u.clayFinish !== present.finish) u.setClayFinish(present.finish);
    if (u.pickedPartId !== d.selectedPartId) u.setPickedPartId(d.selectedPartId);
    if (u.projectTitle !== present.title) u.setProjectTitle(present.title);
  };
  pushToUI();

  const unsubDoc = doc.subscribe((state, prev) => {
    if (
      state.history.present.finish !== prev.history.present.finish ||
      state.history.present.title !== prev.history.present.title ||
      state.selectedPartId !== prev.selectedPartId
    ) {
      pushToUI();
    }
  });

  // UI → Document
  const unsubUI = ui.subscribe((state, prev) => {
    const d = doc.getState();
    if (state.clayFinish !== prev.clayFinish && state.clayFinish !== d.history.present.finish) {
      d.setFinish(state.clayFinish);
    }
    if (state.pickedPartId !== prev.pickedPartId && state.pickedPartId !== d.selectedPartId) {
      d.selectPart(state.pickedPartId);
    }
    if (state.projectTitle !== prev.projectTitle && state.projectTitle !== d.history.present.title) {
      d.setTitle(state.projectTitle);
    }
  });

  return () => {
    unsubDoc();
    unsubUI();
  };
}

let activeStop: (() => void) | null = null;

/**
 * Idempotent app-level wiring: safe to call from a React effect (StrictMode double-invoke or
 * hot reload never stacks subscriptions). Returns a cleanup that tears the bridge down.
 */
export function initDocumentSync(): () => void {
  if (activeStop === null) {
    const stop = syncDocumentWithUI();
    activeStop = () => {
      stop();
      activeStop = null;
    };
  }
  return activeStop;
}
