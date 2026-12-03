// Turns a finished direct sculpt / paint stroke into ONE undo step.
//
// The live `EditableMesh` is edited in place at frame rate (no document writes). On pointer-up the
// mesh is snapshotted into the AssetStore under a fresh versioned id and the part is pointed at it
// (`shape: 'sculptedMesh'`, `params.assetId`). Undo / redo then just swap the part's asset id through
// the normal document history, so they stay bit-for-bit consistent with parametric edits, transforms
// and every other stroke; the viewport rebuilds that single part from the asset in well under 1 ms.
//
// A first stroke on a parametric part (circle, box, freehand, pipe, imported, ...) PROMOTES it to a
// `sculptedMesh`; the pre-sculpt parametric part stays in history, so Undo walks all the way back.

import { dropUnreferencedSculptAssets, getAsset, putAsset, SCULPT_ASSET_PREFIX } from '../assets/assetStore';
import { addPart, getPart, getPartIndex, nextPartId, nextPartName } from '../core/document/document';
import type { ClayDocument, DocumentPart, PartPatch } from '../core/document/types';
import { transformPoint } from '../core/geometry/transforms';
import { buildPartEditableMesh } from '../core/mesh/compilePartMesh';
import { cloneEditableMesh, computeMeshBounds, type EditableMesh } from '../core/mesh/editableMesh';
import type { SliceMode } from '../core/mesh/sliceMesh';
import { isMeshAssetShape } from '../core/sdf/importedMesh';
import type { ShapeParams } from '../core/sdf/types';
import { useDocumentStore, type MeshEditOp } from './documentStore';

let versionCounter = 0;

/** `sculpt-<partId>-<time>-<n>`: unique per snapshot, recognisable for memory GC. */
export function newSculptAssetId(partId: string): string {
  versionCounter += 1;
  return `${SCULPT_ASSET_PREFIX}${partId}-${Date.now().toString(36)}-${versionCounter}`;
}

export interface PlannedMeshCommit {
  readonly assetId: string;
  readonly patch: PartPatch;
}

/** Params that point a part at a sculpted mesh version (keeps unrelated params of sculpted parts). */
export function sculptedParams(previous: ShapeParams, assetId: string, mesh: EditableMesh): ShapeParams {
  const { min, max } = mesh.bounds;
  const hx = (max[0] - min[0]) * 0.5;
  const hy = (max[1] - min[1]) * 0.5;
  const hz = (max[2] - min[2]) * 0.5;
  const base: ShapeParams = previous.assetId !== undefined ? previous : { radius: 1, roundness: 0, halfThickness: 1 };
  return {
    ...base,
    radius: Math.max(hx, hy, hz, 1),
    roundness: 0,
    halfThickness: Math.max(hz, 0.5),
    assetId,
    meshMin: [min[0], min[1], min[2]],
    meshMax: [max[0], max[1], max[2]],
  };
}

/**
 * Stores a snapshot of `mesh` and returns the part patch that makes it current. The positions and
 * colours are copied (the live mesh keeps mutating); the index buffer is immutable and shared.
 */
export function planMeshCommit(part: DocumentPart, mesh: EditableMesh): PlannedMeshCommit {
  mesh.bounds = computeMeshBounds(mesh.positions);
  const assetId = newSculptAssetId(part.id);
  const { min, max } = mesh.bounds;
  putAsset(
    {
      assetId,
      name: part.name,
      positions: mesh.positions.slice(),
      indices: mesh.indices,
      colors: mesh.colors.slice(),
      bounds: { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] },
      triangleCount: mesh.indices.length / 3,
    },
    { persist: false },
  );
  return {
    assetId,
    patch: { shape: 'sculptedMesh', params: sculptedParams(part.params, assetId, mesh) },
  };
}

/** One sliced part: what is left on each side of the cut (see `sliceMeshByPlane`). */
export interface SlicedPart {
  readonly partId: string;
  readonly kept: EditableMesh | null;
  readonly discarded: EditableMesh | null;
}

export interface SliceCommitSummary {
  /** Parts that actually changed (plane missed the rest). */
  readonly changed: number;
  /** Number of NEW parts created by a Split. */
  readonly created: number;
  /** The newly split piece that was selected (Split only). */
  readonly selectedId: string | null;
}

/** Moves `mesh` so its bounds centre is the origin; returns that centre (the new local pivot). */
function recentre(mesh: EditableMesh): [number, number, number] {
  const b = computeMeshBounds(mesh.positions);
  const c: [number, number, number] = [
    (b.min[0] + b.max[0]) * 0.5,
    (b.min[1] + b.max[1]) * 0.5,
    (b.min[2] + b.max[2]) * 0.5,
  ];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] = mesh.positions[i]! - c[0];
    mesh.positions[i + 1] = mesh.positions[i + 1]! - c[1];
    mesh.positions[i + 2] = mesh.positions[i + 2]! - c[2];
  }
  mesh.bounds = computeMeshBounds(mesh.positions);
  return c;
}

/**
 * Commits Slice results as ONE undo step.
 *  - `trim`: each sliced part becomes its trimmed `sculptedMesh` (or disappears when nothing is left).
 *  - `split`: each sliced part becomes TWO independent `sculptedMesh` parts, each re-centred on its own
 *    pivot; the new piece is selected.
 * Returns null when no part actually changed.
 */
export function commitSliceResults(
  results: readonly SlicedPart[],
  mode: SliceMode,
): SliceCommitSummary | null {
  const store = useDocumentStore.getState();
  const doc = store.history.present;
  const ops: MeshEditOp[] = [];
  let scratch = doc;
  let created = 0;
  let selectedId: string | null = null;

  for (const result of results) {
    const part = getPart(doc, result.partId);
    if (!part) continue;
    const { kept, discarded } = result;

    if (mode === 'trim') {
      if (kept === null) {
        ops.push({ kind: 'remove', id: part.id });
      } else {
        ops.push({ kind: 'update', id: part.id, patch: planMeshCommit(part, kept).patch });
      }
      continue;
    }

    // Split: re-centre each piece on its own local pivot and place its part there.
    const place = (piece: EditableMesh, source: DocumentPart): PartPatch => {
      const pivot = recentre(piece);
      const position = transformPoint(source.transform, pivot);
      const patch = planMeshCommit(source, piece).patch;
      return { ...patch, transform: { ...source.transform, position } };
    };
    if (kept && discarded) {
      ops.push({ kind: 'update', id: part.id, patch: place(kept, part) });
      const id = nextPartId(scratch, 'slice');
      const pieceName = nextPartName(scratch, `${part.name} Piece`);
      const donor: DocumentPart = { ...part, id, name: pieceName };
      const patch = place(discarded, donor);
      const piece: DocumentPart = { ...donor, ...patch };
      scratch = addPart(scratch, piece);
      ops.push({ kind: 'add', part: piece, index: getPartIndex(doc, part.id) + 1 });
      created++;
      selectedId = id;
    } else if (kept) {
      ops.push({ kind: 'update', id: part.id, patch: place(kept, part) });
    } else if (discarded) {
      ops.push({ kind: 'update', id: part.id, patch: place(discarded, part) });
    }
  }
  if (ops.length === 0) return null;

  const label = mode === 'trim' ? 'Trim Clay' : 'Split Clay';
  const changed = store.applyMeshEdits(ops, label, selectedId !== null ? [selectedId] : undefined);
  collectSculptGarbage();
  return changed ? { changed: results.length, created, selectedId } : null;
}

/**
 * Bake for Sculpting: turns a parametric part (a Pipe) into a real `sculptedMesh` of exactly the same
 * shape, so every brush works on it. ONE undo step; returns false when the part is gone or already baked.
 */
export function bakePartToSculpt(partId: string, label: string): boolean {
  const store = useDocumentStore.getState();
  const part = getPart(store.history.present, partId);
  if (!part || isMeshAssetShape(part.shape)) return false;
  const mesh = cloneEditableMesh(buildPartEditableMesh(part, getAsset));
  const { patch } = planMeshCommit(part, mesh);
  store.commitMeshEdit(partId, patch, label);
  collectSculptGarbage();
  return true;
}

function referencedAssetIds(doc: ClayDocument, into: Set<string>): void {
  for (const part of doc.parts) {
    if (isMeshAssetShape(part.shape) && part.params.assetId !== undefined) into.add(part.params.assetId);
  }
}

/** Frees sculpt mesh versions that no undo / redo state (or the live document) references. */
export function collectSculptGarbage(): number {
  const { history } = useDocumentStore.getState();
  const keep = new Set<string>();
  referencedAssetIds(history.present, keep);
  if (history.previewBase) referencedAssetIds(history.previewBase, keep);
  for (const entry of history.past) referencedAssetIds(entry.doc, keep);
  for (const entry of history.future) referencedAssetIds(entry.doc, keep);
  return dropUnreferencedSculptAssets(keep);
}

/**
 * Commits one finished stroke on `partId` as a single undo step. `adopt` runs just BEFORE the
 * document changes, so the viewport can keep the live (already edited) mesh instead of rebuilding
 * it from the snapshot. Returns false when the part vanished mid-stroke.
 */
export function commitMeshStroke(
  partId: string,
  mesh: EditableMesh,
  label: string,
  adopt?: (patch: Required<Pick<PartPatch, 'shape' | 'params'>>) => void,
): boolean {
  const store = useDocumentStore.getState();
  const part = getPart(store.history.present, partId);
  if (!part) return false;
  const { patch } = planMeshCommit(part, mesh);
  if (adopt && patch.shape !== undefined && patch.params !== undefined) {
    adopt({ shape: patch.shape, params: patch.params });
  }
  store.commitMeshEdit(partId, patch, label);
  collectSculptGarbage();
  return true;
}
