import { create } from 'zustand';
import { hasAsset, putAsset } from '../assets/assetStore';
import {
  addPart as addPartToDoc,
  assignPartToGroup,
  convertParametricToFreehand,
  createGroup,
  createStarterDocument,
  getPart,
  getPartIndex,
  isParametricKind,
  nextPartId,
  nextPartName,
  removePart as removePartFromDoc,
  setFinish as setDocFinish,
  setFlattenBase as setDocFlattenBase,
  setPartCutOut,
  setPlateSize as setDocPlateSize,
  setTitle as setDocTitle,
  updateGroup,
  updatePart,
} from '../core/document/document';
import {
  applyWorldTransformDelta,
  duplicateNodes,
  groupNodes,
  insertNodeAt,
  removeNodes,
  reparentNode as reparentNodeInDoc,
  reorderSiblings,
  ungroupNode,
  type WorldTransformDelta,
} from '../core/document/groupOps';
import {
  getGroup,
  getNodeKind,
  getSelectionCentroid,
  getTopLevelSelection,
  isEffectivelyLocked,
} from '../core/document/hierarchy';
import { createSculptedMeshPart } from '../core/document/factories';
import { compiledOperation } from '../core/document/toSceneParts';
import type { ClayDocument, DocumentPart, FinishId, PartGroup, PartPatch } from '../core/document/types';
import type { Vec3 } from '../core/geometry/transforms';
import { computeMeshBounds, type EditableMesh } from '../core/mesh/editableMesh';
import {
  beginPreview,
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
import {
  SCALE_TO_FIT_TARGET_MM,
  fixMeltFloatingPieces,
  fixScaleToFit,
  type MeasuredBounds,
} from '../core/print/autoFixes';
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

/** One step of a multi-part mesh edit (slice results, remesh): applied in order, ONE undo entry. */
export type MeshEditOp =
  | { readonly kind: 'update'; readonly id: string; readonly patch: PartPatch }
  | { readonly kind: 'remove'; readonly id: string }
  | { readonly kind: 'add'; readonly part: DocumentPart; readonly index?: number };

let remeshCounter = 0;

/** `remesh-<time>` (the spec'd id), with a counter suffix only if two land in the same millisecond. */
function newRemeshAssetId(): string {
  const base = `remesh-${Date.now()}`;
  if (!hasAsset(base)) return base;
  remeshCounter += 1;
  return `${base}-${remeshCounter}`;
}

export interface DocumentStoreState extends StrokeSlice {
  history: HistoryState;
  /** Primary (single-part) selection kept in sync for the Inspector / legacy UI. */
  selectedPartId: string | null;
  /** Multi-selection of part + group ids (the source of truth for transforms). */
  selectedIds: string[];
  /** Live gizmo drag pivot (null outside a drag). */
  transformPreview: { readonly pivot: Vec3 } | null;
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
  duplicateSelection: () => void;
  toggleCutOut: (id?: string) => void;
  toggleMirror: (id?: string) => void;
  /**
   * Commits a direct sculpt / paint stroke as ONE undo step: `patch` points the part at its new
   * mesh version (`shape: 'sculptedMesh'` + `params.assetId`). Selection is left alone.
   */
  commitMeshEdit: (id: string, patch: PartPatch, label: string) => void;
  /**
   * Applies several part edits (update / remove / add) as ONE undo step and optionally selects
   * `selection` afterwards (Slice results). Returns false when nothing changed.
   */
  applyMeshEdits: (ops: readonly MeshEditOp[], label: string, selection?: readonly string[]) => boolean;
  /**
   * Voxel Remesh commit: stores the fused WORLD-space `mesh` as `remesh-<time>`, then replaces
   * every part in `targetIds` with ONE new sculpted piece centred on the mesh centroid (its
   * vertices shifted by -centroid so the gizmo pivot sits in the middle) - ONE undo step.
   * Returns the new part id, or null when the mesh is empty.
   */
  commitVoxelRemesh: (mesh: EditableMesh, targetIds: readonly string[]) => string | null;
  toggleVisible: (id?: string) => void;
  toggleLocked: (id?: string) => void;
  /** `groupId` undefined → new group; string → assign to it; null → ungroup. */
  groupPart: (id?: string, groupId?: string | null) => void;
  /** Renames a part or group (single undo step). */
  renameNode: (id: string, name: string) => void;
  /** Moves a part/group under `newParentId` at sibling `index` (single undo step). */
  moveNode: (nodeId: string, newParentId: string | null, index: number) => void;
  /** Collapses / expands a group row. UI-only: never writes an undo step. */
  toggleGroupCollapsed: (id: string) => void;
  /** Live preview of a group edit (opened/committed like `updatePartLive`). */
  updateGroupLive: (id: string, patch: Partial<Omit<PartGroup, 'id'>>) => void;
  convertSelectedToFreehand: () => void;
  setFinish: (finish: FinishId) => void;
  setTitle: (title: string) => void;
  /** Toggles the flat Y = 0 print base (single undo step; remeshes live). */
  setFlattenBase: (enabled: boolean) => void;
  /** Sets the build plate size in mm (single undo step). */
  setPlateSize: (plateSizeMm: readonly [number, number, number]) => void;
  /**
   * One-tap fix: uniformly scale to ≤ 96 mm, centre X/Z and ground Y (single undo step). Pass the
   * worker-measured `bounds` to skip the synchronous measuring mesh.
   */
  applyScaleToFit: (maxTargetMm?: number, bounds?: MeasuredBounds) => void;
  /** One-tap fix: bridge floating pieces to the main body (single undo step). */
  applyMeltFloatingPieces: () => void;
  undo: () => void;
  redo: () => void;
  selectPart: (id: string | null) => void;
  /** Replaces the whole multi-selection (unknown ids are dropped). */
  selectNodes: (ids: readonly string[]) => void;
  /** Cmd/Ctrl-click style additive selection. */
  toggleNodeSelection: (id: string) => void;
  groupSelection: () => void;
  ungroupSelection: () => void;
  reparentNode: (nodeId: string, newParentId: string | null, targetIndex?: number) => void;
  reorderNodes: (parentId: string | null, orderedIds: readonly string[]) => void;
  nudgeSelection: (dx: number, dy: number, dz: number) => void;
  beginTransformPreview: (pivot?: Vec3) => Vec3 | null;
  applyTransformPreview: (delta: WorldTransformDelta) => void;
  commitTransformPreview: (label?: string) => void;
  cancelTransformPreview: () => void;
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

interface SyncedSelection {
  selectedIds: string[];
  selectedPartId: string | null;
}

/** Drops unknown ids and derives the single-part `selectedPartId` used by the Inspector. */
function syncSelection(doc: ClayDocument, ids: readonly string[]): SyncedSelection {
  const selectedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id) || getNodeKind(doc, id) === null) continue;
    seen.add(id);
    selectedIds.push(id);
  }
  const solePart =
    selectedIds.length === 1 && getNodeKind(doc, selectedIds[0] ?? '') === 'part'
      ? selectedIds[0] ?? null
      : null;
  return { selectedIds, selectedPartId: solePart };
}

function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export const useDocumentStore = create<DocumentStoreState>((set, get) => {
  const doc = (): ClayDocument => get().history.present;
  const resolveId = (id: string | undefined): string | null => id ?? get().selectedPartId;
  const resolveSelectedIds = (): readonly string[] => {
    const s = get();
    return s.selectedIds.length > 0
      ? s.selectedIds
      : s.selectedPartId !== null
        ? [s.selectedPartId]
        : [];
  };

  /** Applies an immediate edit as ONE undo step; no-op when nothing changed. */
  const commitEdit = (
    next: ClayDocument,
    label: string,
    selection?: readonly string[] | null,
  ): void => {
    const s = get();
    const history = pushChange(s.history, next, label);
    const wanted = selection === undefined ? s.selectedIds : (selection ?? []);
    const synced = syncSelection(history.present, wanted);
    if (
      history === s.history &&
      sameSelection(synced.selectedIds, s.selectedIds) &&
      synced.selectedPartId === s.selectedPartId
    ) {
      return;
    }
    set({ history, selectedIds: synced.selectedIds, selectedPartId: synced.selectedPartId });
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

  /** Applies an edit to a part OR a group (single undo step), resolved by node id. */
  const editNode = (
    id: string | undefined,
    buildPart: (d: ClayDocument, part: DocumentPart) => ClayDocument,
    buildGroup: (d: ClayDocument, group: PartGroup) => ClayDocument,
    labelPart: (part: DocumentPart) => string,
    labelGroup: (group: PartGroup) => string,
  ): void => {
    const targetId = resolveId(id);
    if (targetId === null) return;
    const d = doc();
    const kind = getNodeKind(d, targetId);
    if (kind === 'part') {
      const part = getPart(d, targetId);
      if (!part) return;
      commitEdit(buildPart(d, part), labelPart(part));
    } else if (kind === 'group') {
      const group = getGroup(d, targetId);
      if (!group) return;
      commitEdit(buildGroup(d, group), labelGroup(group));
    }
  };

  return {
    ...createStrokeSlice(set, get),
    history: createHistory(createStarterDocument()),
    selectedPartId: null,
    selectedIds: [],
    transformPreview: null,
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
        options?.select === false ? undefined : [final.id],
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
        selectedIds: [final.id],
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
      const synced = syncSelection(history.present, s.selectedIds);
      set({ history, ...synced });
    },

    cancelLiveEdit: () => {
      const s = get();
      if (s.history.previewBase === null) return;
      const history = cancelPreview(s.history);
      const synced = syncSelection(history.present, s.selectedIds);
      set({ history, ...synced });
    },

    deleteSelectedPart: () => {
      const s = get();
      const ids = resolveSelectedIds();
      if (ids.length === 0) return;
      const lockedId = ids.find((id) => isEffectivelyLocked(s.history.present, id));
      if (lockedId !== undefined) {
        const lockedNode = getPart(s.history.present, lockedId) ?? getGroup(s.history.present, lockedId);
        get().showToast(`${lockedNode?.name ?? 'Selection'} is locked`);
        return;
      }
      const firstNode = getPart(s.history.present, ids[0] ?? '') ?? getGroup(s.history.present, ids[0] ?? '');
      const label =
        ids.length === 1 ? `Delete ${firstNode?.name ?? 'Selection'}` : `Delete ${ids.length} items`;
      commitEdit(removeNodes(s.history.present, ids), label, []);
    },

    duplicatePart: (id) => {
      const s = get();
      const ids = id !== undefined ? [id] : resolveSelectedIds();
      if (ids.length === 0) return;
      const result = duplicateNodes(s.history.present, ids);
      if (result.newIds.length === 0) return;
      const first = getPart(s.history.present, ids[0] ?? '');
      const label =
        ids.length === 1 && first ? `Duplicate ${first.name}` : `Duplicate ${ids.length} items`;
      commitEdit(result.doc, label, result.newIds);
    },

    duplicateSelection: () => {
      const s = get();
      const ids = resolveSelectedIds();
      if (ids.length === 0) return;
      const result = duplicateNodes(s.history.present, ids);
      if (result.newIds.length === 0) return;
      const first = getPart(s.history.present, ids[0] ?? '');
      const label =
        ids.length === 1 && first ? `Duplicate ${first.name}` : `Duplicate ${ids.length} items`;
      commitEdit(result.doc, label, result.newIds);
    },

    toggleCutOut: (id) =>
      editPart(
        id,
        (d, part) => setPartCutOut(d, part.id, compiledOperation(part) !== 'subtract'),
        (part) => (compiledOperation(part) === 'subtract' ? `Fill ${part.name}` : `Cut Out ${part.name}`),
      ),

    commitMeshEdit: (id, patch, label) => {
      const d = get().history.present;
      if (!getPart(d, id)) return;
      commitEdit(updatePart(d, id, patch), label);
    },

    applyMeshEdits: (ops, label, selection) => {
      let next = get().history.present;
      for (const op of ops) {
        if (op.kind === 'update') next = updatePart(next, op.id, op.patch);
        else if (op.kind === 'remove') next = removePartFromDoc(next, op.id);
        else next = addPartToDoc(next, op.part, op.index);
      }
      if (next === get().history.present) return false;
      commitEdit(next, label, selection);
      return true;
    },

    commitVoxelRemesh: (mesh, targetIds) => {
      if (mesh.indices.length < 3 || mesh.positions.length < 9) return null;
      const d = doc();
      const bounds = computeMeshBounds(mesh.positions);
      const centre: [number, number, number] = [
        (bounds.min[0] + bounds.max[0]) * 0.5,
        (bounds.min[1] + bounds.max[1]) * 0.5,
        (bounds.min[2] + bounds.max[2]) * 0.5,
      ];
      // Local vertices are centred on the new part's pivot; the part itself sits at `centre`.
      const positions = new Float32Array(mesh.positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        positions[i] = mesh.positions[i]! - centre[0];
        positions[i + 1] = mesh.positions[i + 1]! - centre[1];
        positions[i + 2] = mesh.positions[i + 2]! - centre[2];
      }
      const local = computeMeshBounds(positions);
      const assetId = newRemeshAssetId();
      putAsset(
        {
          assetId,
          name: 'Remeshed Clay',
          positions,
          indices: mesh.indices,
          colors: mesh.colors,
          bounds: { min: [...local.min], max: [...local.max] },
          triangleCount: mesh.indices.length / 3,
        },
        { persist: false },
      );

      const targets = targetIds.filter((id) => getPart(d, id) !== undefined);
      const firstIndex = targets.reduce((lo, id) => Math.min(lo, getPartIndex(d, id)), d.parts.length);
      let next = d;
      for (const id of targets) next = removePartFromDoc(next, id);
      const id = nextPartId(next, 'remesh');
      const sample = targets.length > 0 ? getPart(d, targets[0] ?? '') : undefined;
      const part = createSculptedMeshPart(assetId, {
        id,
        name: nextPartName(next, 'Remeshed Clay'),
        position: centre,
        meshMin: local.min,
        meshMax: local.max,
        ...(sample ? { colour: sample.colour } : {}),
      });
      next = addPartToDoc(next, part, Math.min(firstIndex, next.parts.length));
      commitEdit(next, targets.length > 1 ? 'Voxel Remesh' : 'Voxel Remesh Part', [id]);
      return id;
    },

    toggleMirror: (id) =>
      editNode(
        id,
        (d, part) => updatePart(d, part.id, { mirrorX: !part.mirrorX }),
        (d, group) => updateGroup(d, group.id, { mirrorX: !group.mirrorX }),
        (part) => (part.mirrorX ? `Unmirror ${part.name}` : `Mirror ${part.name}`),
        (group) => (group.mirrorX ? `Unmirror ${group.name}` : `Mirror ${group.name}`),
      ),

    toggleVisible: (id) =>
      editNode(
        id,
        (d, part) => updatePart(d, part.id, { visible: !part.visible }),
        (d, group) => updateGroup(d, group.id, { visible: !group.visible }),
        (part) => (part.visible ? `Hide ${part.name}` : `Show ${part.name}`),
        (group) => (group.visible ? `Hide ${group.name}` : `Show ${group.name}`),
      ),

    toggleLocked: (id) =>
      editNode(
        id,
        (d, part) => updatePart(d, part.id, { locked: !part.locked }),
        (d, group) => updateGroup(d, group.id, { locked: !group.locked }),
        (part) => (part.locked ? `Unlock ${part.name}` : `Lock ${part.name}`),
        (group) => (group.locked ? `Unlock ${group.name}` : `Lock ${group.name}`),
      ),

    groupPart: (id, groupId) => {
      if (id === undefined && groupId === undefined) {
        get().groupSelection();
        return;
      }
      editPart(
        id,
        (d, part) => {
          if (groupId === null) return assignPartToGroup(d, part.id, null);
          if (typeof groupId === 'string') return assignPartToGroup(d, part.id, groupId);
          const created = createGroup(d);
          return assignPartToGroup(created.doc, part.id, created.groupId);
        },
        (part) => (groupId === null ? `Ungroup ${part.name}` : `Group ${part.name}`),
      );
    },

    selectNodes: (ids) => {
      const s = get();
      const synced = syncSelection(s.history.present, ids);
      if (
        sameSelection(synced.selectedIds, s.selectedIds) &&
        synced.selectedPartId === s.selectedPartId
      ) {
        return;
      }
      set(synced);
    },

    toggleNodeSelection: (id) => {
      const s = get();
      if (getNodeKind(s.history.present, id) === null) return;
      const has = s.selectedIds.includes(id);
      get().selectNodes(has ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id]);
    },

    groupSelection: () => {
      const s = get();
      const ids = getTopLevelSelection(s.history.present, resolveSelectedIds());
      if (ids.length === 0) return;
      const result = groupNodes(s.history.present, ids);
      if (result.groupId === null) return;
      commitEdit(result.doc, `Group ${ids.length} items`, [result.groupId]);
    },

    ungroupSelection: () => {
      const s = get();
      const groups = resolveSelectedIds().filter(
        (id) => getNodeKind(s.history.present, id) === 'group',
      );
      if (groups.length === 0) return;
      let next = s.history.present;
      const promoted: string[] = [];
      for (const groupId of groups) {
        for (const childId of getTopLevelSelection(next, [groupId])) {
          const kind = getNodeKind(next, childId);
          if (kind !== 'group') continue;
          const children = next.groups
            .filter((g) => g.parentId === childId)
            .map((g) => g.id)
            .concat(next.parts.filter((p) => p.groupId === childId).map((p) => p.id));
          next = ungroupNode(next, childId);
          promoted.push(...children);
        }
      }
      if (next === s.history.present) return;
      commitEdit(next, 'Ungroup', promoted);
    },

    reparentNode: (nodeId, newParentId, targetIndex) => {
      const s = get();
      const next = reparentNodeInDoc(s.history.present, nodeId, newParentId, targetIndex);
      if (next === s.history.present) return;
      commitEdit(next, 'Reparent', [nodeId]);
    },

    reorderNodes: (parentId, orderedIds) => {
      const s = get();
      const next = reorderSiblings(s.history.present, parentId, orderedIds);
      if (next === s.history.present) return;
      commitEdit(next, 'Reorder Layers');
    },

    renameNode: (id, name) => {
      const s = get();
      const trimmed = name.trim();
      if (trimmed.length === 0) return;
      const kind = getNodeKind(s.history.present, id);
      if (kind === 'group') {
        const group = getGroup(s.history.present, id);
        if (!group || group.name === trimmed) return;
        commitEdit(updateGroup(s.history.present, id, { name: trimmed }), 'Rename Group');
      } else if (kind === 'part') {
        const part = getPart(s.history.present, id);
        if (!part || part.name === trimmed) return;
        commitEdit(updatePart(s.history.present, id, { name: trimmed }), `Rename ${part.name}`);
      }
    },

    moveNode: (nodeId, newParentId, index) => {
      const s = get();
      const next = insertNodeAt(s.history.present, nodeId, newParentId, index);
      if (next === s.history.present) return;
      commitEdit(next, 'Move', [nodeId]);
    },

    toggleGroupCollapsed: (id) => {
      const s = get();
      const group = getGroup(s.history.present, id);
      if (!group) return;
      const next = updateGroup(s.history.present, id, { collapsed: !group.collapsed });
      if (next === s.history.present) return;
      // UI-only state: swap `present` in place so no undo entry is created.
      set({ history: { ...s.history, present: next } });
    },

    updateGroupLive: (id, patch) => {
      const s = get();
      const group = getGroup(s.history.present, id);
      if (!group) return;
      if (group.locked && !('locked' in patch)) return;
      const next = updateGroup(s.history.present, id, patch);
      if (next === s.history.present) return;
      set({ history: updatePreview(s.history, next) });
    },

    nudgeSelection: (dx, dy, dz) => {
      const s = get();
      if (dx === 0 && dy === 0 && dz === 0) return;
      const next = applyWorldTransformDelta(s.history.present, resolveSelectedIds(), {
        kind: 'translate',
        delta: [dx, dy, dz],
      });
      if (next === s.history.present) return;
      commitEdit(next, 'Nudge');
    },

    beginTransformPreview: (pivot) => {
      const s = get();
      const ids = resolveSelectedIds();
      if (ids.length === 0) return null;
      const centre = pivot ?? getSelectionCentroid(s.history.present, ids) ?? [0, 0, 0];
      set({
        history: beginPreview(s.history),
        transformPreview: { pivot: centre },
      });
      return centre;
    },

    applyTransformPreview: (delta) => {
      const s = get();
      const base = s.history.previewBase;
      const preview = s.transformPreview;
      if (!base || !preview) return;
      const ids = resolveSelectedIds();
      if (ids.length === 0) return;
      const next = applyWorldTransformDelta(base, ids, delta, preview.pivot);
      set({ history: updatePreview(s.history, next) });
    },

    commitTransformPreview: (label) => {
      const s = get();
      if (s.history.previewBase === null) return;
      const history = commitPreview(s.history, label ?? 'Transform');
      const synced = syncSelection(history.present, s.selectedIds);
      set({ history, transformPreview: null, ...synced });
    },

    cancelTransformPreview: () => {
      const s = get();
      if (s.history.previewBase === null) {
        if (s.transformPreview !== null) set({ transformPreview: null });
        return;
      }
      const history = cancelPreview(s.history);
      const synced = syncSelection(history.present, s.selectedIds);
      set({ history, transformPreview: null, ...synced });
    },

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

    setFlattenBase: (enabled) =>
      commitEdit(setDocFlattenBase(doc(), enabled), enabled ? 'Flatten Base' : 'Unflatten Base'),

    setPlateSize: (plateSizeMm) => commitEdit(setDocPlateSize(doc(), plateSizeMm), 'Change Build Plate'),

    applyScaleToFit: (maxTargetMm, bounds) =>
      commitEdit(
        fixScaleToFit(doc(), maxTargetMm ?? SCALE_TO_FIT_TARGET_MM, bounds ? { bounds } : {}),
        'Scale to Fit',
      ),

    applyMeltFloatingPieces: () => commitEdit(fixMeltFloatingPieces(doc()), 'Melt Floating Pieces'),

    undo: () => {
      const s = get();
      const step = undoHistory(s.history);
      const synced = syncSelection(step.state.present, s.selectedIds);
      set({
        history: step.state,
        ...synced,
        transformPreview: null,
        toast: makeToast(step.label ? `Undid ${step.label}` : 'Nothing to undo'),
      });
    },

    redo: () => {
      const s = get();
      const step = redoHistory(s.history);
      const synced = syncSelection(step.state.present, s.selectedIds);
      set({
        history: step.state,
        ...synced,
        transformPreview: null,
        toast: makeToast(step.label ? `Redid ${step.label}` : 'Nothing to redo'),
      });
    },

    selectPart: (id) => get().selectNodes(id === null ? [] : [id]),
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
        selectedIds: [],
        transformPreview: null,
        lastDirtyBounds: null,
      });
    },
  };
});
