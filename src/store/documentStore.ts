import { create } from 'zustand';
import {
  addPart as addPartToDoc,
  assignPartToGroup,
  convertParametricToFreehand,
  createGroup,
  createStarterDocument,
  duplicatePart as duplicatePartInDoc,
  getPart,
  isParametricKind,
  nextPartId,
  removePart,
  setFinish as setDocFinish,
  setPartCutOut,
  setTitle as setDocTitle,
  updatePart,
} from '../core/document/document';
import { compiledOperation } from '../core/document/toSceneParts';
import type { ClayDocument, DocumentPart, FinishId, PartPatch } from '../core/document/types';
import {
  cancelPreview,
  commitPreview,
  createHistory,
  redo as redoHistory,
  resetHistory,
  pushChange,
  undo as undoHistory,
  updatePreview,
  type HistoryState,
} from '../core/history/history';
import type { ParametricShapeKind, SmileMode } from '../core/sdf/types';
import { createStrokeSlice, type StrokeSlice } from './strokeActions';

export type View2D = 'front' | 'side';

export interface ToolOptions {
  /** Active parametric shape for the Shape tool. */
  shapeKind: ParametricShapeKind;
  starPoints: number;
  starInnerRatio: number;
  limbStartThickness: number;
  limbEndThickness: number;
  limbRoundCaps: boolean;
  eyeSpacing: number;
  eyeRadius: number;
  eyeInset: number;
  pupilColour: readonly [number, number, number];
  smileMode: SmileMode;
  /** Soft-wire falloff for smooth vertex reshaping, in contour points either side (0 = single vertex). */
  reshapeFalloff: number;
  activeColour: readonly [number, number, number];
}

export interface ToastState {
  id: number;
  message: string;
}

export const DEFAULT_TOOL_OPTIONS: ToolOptions = {
  shapeKind: 'circle',
  starPoints: 5,
  starInnerRatio: 0.48,
  limbStartThickness: 9,
  limbEndThickness: 5,
  limbRoundCaps: true,
  eyeSpacing: 18,
  eyeRadius: 4.5,
  eyeInset: 1.6,
  pupilColour: [0.1, 0.09, 0.1],
  smileMode: 'crease',
  reshapeFalloff: 4,
  activeColour: [0.784, 0.404, 0.22],
};

export interface AddPartOptions {
  label?: string;
  select?: boolean;
}

export interface DocumentStoreState extends StrokeSlice {
  history: HistoryState;
  selectedPartId: string | null;
  activeView2d: View2D;
  toolOptions: ToolOptions;
  toast: ToastState | null;
  showGrid: boolean;
  showSymmetryAxis: boolean;
  showPlateGuide: boolean;

  addPart: (part: DocumentPart, options?: AddPartOptions) => string;
  /** Adds a tentative part inside a live transaction (cancellable in O(1)). */
  addPartLive: (part: DocumentPart) => string;
  updatePartLive: (id: string, patch: PartPatch) => void;
  commitPartChange: (label?: string) => void;
  cancelLiveEdit: () => void;
  deleteSelectedPart: () => void;
  duplicatePart: (id?: string) => void;
  toggleCutOut: (id?: string) => void;
  toggleMirror: (id?: string) => void;
  toggleVisible: (id?: string) => void;
  toggleLocked: (id?: string) => void;
  /** `groupId` undefined → new group; string → assign to it; null → ungroup. */
  groupPart: (id?: string, groupId?: string | null) => void;
  convertSelectedToFreehand: () => void;
  setFinish: (finish: FinishId) => void;
  setTitle: (title: string) => void;
  undo: () => void;
  redo: () => void;
  selectPart: (id: string | null) => void;
  setActiveView2d: (view: View2D) => void;
  setToolOption: <K extends keyof ToolOptions>(key: K, value: ToolOptions[K]) => void;
  showToast: (message: string) => void;
  clearToast: () => void;
  setShowGrid: (show: boolean) => void;
  setShowSymmetryAxis: (show: boolean) => void;
  setShowPlateGuide: (show: boolean) => void;
  resetDocument: (doc?: ClayDocument) => void;
}

let toastCounter = 0;

function makeToast(message: string): ToastState {
  toastCounter += 1;
  return { id: toastCounter, message };
}

/** Current (live) document. */
export function selectDocument(state: DocumentStoreState): ClayDocument {
  return state.history.present;
}

export function selectSelectedPart(state: DocumentStoreState): DocumentPart | undefined {
  return state.selectedPartId === null ? undefined : getPart(state.history.present, state.selectedPartId);
}

function validSelection(doc: ClayDocument, id: string | null): string | null {
  return id !== null && doc.parts.some((p) => p.id === id) ? id : null;
}

export const useDocumentStore = create<DocumentStoreState>((set, get) => {
  const doc = (): ClayDocument => get().history.present;
  const resolveId = (id: string | undefined): string | null => id ?? get().selectedPartId;

  /** Applies an immediate edit as ONE undo step; no-op when nothing changed. */
  const commitEdit = (next: ClayDocument, label: string, selection?: string | null): void => {
    const s = get();
    const history = pushChange(s.history, next, label);
    if (history === s.history && selection === undefined) return;
    set({
      history,
      selectedPartId: validSelection(history.present, selection === undefined ? s.selectedPartId : selection),
    });
  };

  const editPart = (
    id: string | undefined,
    build: (d: ClayDocument, part: DocumentPart) => ClayDocument,
    label: (part: DocumentPart) => string,
  ): void => {
    const targetId = resolveId(id);
    if (targetId === null) return;
    const part = getPart(doc(), targetId);
    if (!part) return;
    commitEdit(build(doc(), part), label(part));
  };

  return {
    ...createStrokeSlice(set, get),
    history: createHistory(createStarterDocument()),
    selectedPartId: null,
    activeView2d: 'front',
    toolOptions: DEFAULT_TOOL_OPTIONS,
    toast: null,
    showGrid: true,
    showSymmetryAxis: true,
    showPlateGuide: true,

    addPart: (part, options) => {
      const d = doc();
      const final = d.parts.some((p) => p.id === part.id)
        ? { ...part, id: nextPartId(d, part.id.replace(/-\d+$/, '') || part.shape) }
        : part;
      commitEdit(
        addPartToDoc(d, final),
        options?.label ?? `Add ${final.name}`,
        options?.select === false ? undefined : final.id,
      );
      return final.id;
    },

    addPartLive: (part) => {
      const s = get();
      const d = s.history.present;
      const final = d.parts.some((p) => p.id === part.id)
        ? { ...part, id: nextPartId(d, part.id.replace(/-\d+$/, '') || part.shape) }
        : part;
      set({
        history: updatePreview(s.history, addPartToDoc(d, final)),
        selectedPartId: final.id,
      });
      return final.id;
    },

    updatePartLive: (id, patch) => {
      const s = get();
      const part = getPart(s.history.present, id);
      if (!part) return;
      if (part.locked && !('locked' in patch)) return;
      const next = updatePart(s.history.present, id, patch);
      if (next === s.history.present) return;
      // `updatePreview` opens the transaction (remembering the pre-drag document) on first use.
      set({ history: updatePreview(s.history, next) });
    },

    commitPartChange: (label) => {
      const s = get();
      const history = commitPreview(s.history, label ?? 'Edit');
      if (history === s.history) return;
      set({ history, selectedPartId: validSelection(history.present, s.selectedPartId) });
    },

    cancelLiveEdit: () => {
      const s = get();
      if (s.history.previewBase === null) return;
      const history = cancelPreview(s.history);
      set({ history, selectedPartId: validSelection(history.present, s.selectedPartId) });
    },

    deleteSelectedPart: () => {
      const s = get();
      const id = s.selectedPartId;
      if (id === null) return;
      const part = getPart(s.history.present, id);
      if (!part) return;
      if (part.locked) {
        get().showToast(`${part.name} is locked`);
        return;
      }
      commitEdit(removePart(s.history.present, id), `Delete ${part.name}`, null);
    },

    duplicatePart: (id) => {
      const targetId = resolveId(id);
      if (targetId === null) return;
      const part = getPart(doc(), targetId);
      if (!part) return;
      const result = duplicatePartInDoc(doc(), targetId);
      if (result.newId === null) return;
      commitEdit(result.doc, `Duplicate ${part.name}`, result.newId);
    },

    toggleCutOut: (id) =>
      editPart(
        id,
        (d, part) => setPartCutOut(d, part.id, compiledOperation(part) !== 'subtract'),
        (part) => (compiledOperation(part) === 'subtract' ? `Fill ${part.name}` : `Cut Out ${part.name}`),
      ),

    toggleMirror: (id) =>
      editPart(
        id,
        (d, part) => updatePart(d, part.id, { mirrorX: !part.mirrorX }),
        (part) => (part.mirrorX ? `Unmirror ${part.name}` : `Mirror ${part.name}`),
      ),

    toggleVisible: (id) =>
      editPart(
        id,
        (d, part) => updatePart(d, part.id, { visible: !part.visible }),
        (part) => (part.visible ? `Hide ${part.name}` : `Show ${part.name}`),
      ),

    toggleLocked: (id) =>
      editPart(
        id,
        (d, part) => updatePart(d, part.id, { locked: !part.locked }),
        (part) => (part.locked ? `Unlock ${part.name}` : `Lock ${part.name}`),
      ),

    groupPart: (id, groupId) =>
      editPart(
        id,
        (d, part) => {
          if (groupId === null) return assignPartToGroup(d, part.id, null);
          if (typeof groupId === 'string') return assignPartToGroup(d, part.id, groupId);
          const created = createGroup(d);
          return assignPartToGroup(created.doc, part.id, created.groupId);
        },
        (part) => (groupId === null ? `Ungroup ${part.name}` : `Group ${part.name}`),
      ),

    convertSelectedToFreehand: () => {
      const s = get();
      const id = s.selectedPartId;
      const part = id === null ? undefined : getPart(s.history.present, id);
      if (!part) return;
      if (!isParametricKind(part.shape)) {
        get().showToast(part.shape === 'freehand' ? 'Already freehand' : `${part.name} can't be converted`);
        return;
      }
      const converted = convertParametricToFreehand(part);
      commitEdit(
        updatePart(s.history.present, part.id, { shape: converted.shape, params: converted.params }),
        `Edit ${part.name} points`,
      );
    },

    setFinish: (finish) => commitEdit(setDocFinish(doc(), finish), 'Change Finish'),

    setTitle: (title) => {
      const trimmed = title.trim();
      commitEdit(setDocTitle(doc(), trimmed.length > 0 ? trimmed : 'Untitled Toy'), 'Rename Toy');
    },

    undo: () => {
      const s = get();
      const step = undoHistory(s.history);
      set({
        history: step.state,
        selectedPartId: validSelection(step.state.present, s.selectedPartId),
        toast: makeToast(step.label ? `Undid ${step.label}` : 'Nothing to undo'),
      });
    },

    redo: () => {
      const s = get();
      const step = redoHistory(s.history);
      set({
        history: step.state,
        selectedPartId: validSelection(step.state.present, s.selectedPartId),
        toast: makeToast(step.label ? `Redid ${step.label}` : 'Nothing to redo'),
      });
    },

    selectPart: (id) => set({ selectedPartId: validSelection(doc(), id) }),
    setActiveView2d: (view) => set({ activeView2d: view }),
    setToolOption: (key, value) =>
      set((s) => (s.toolOptions[key] === value ? s : { toolOptions: { ...s.toolOptions, [key]: value } })),

    showToast: (message) => set({ toast: makeToast(message) }),
    clearToast: () => set({ toast: null }),
    setShowGrid: (show) => set({ showGrid: show }),
    setShowSymmetryAxis: (show) => set({ showSymmetryAxis: show }),
    setShowPlateGuide: (show) => set({ showPlateGuide: show }),

    resetDocument: (next) => {
      const s = get();
      set({
        history: resetHistory(s.history, next ?? createStarterDocument()),
        selectedPartId: null,
        lastDirtyBounds: null,
      });
    },
  };
});
