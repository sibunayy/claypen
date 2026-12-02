// File import: routes `.stl` and `.claypen.json` into the document.
//
// STL parsing, hashing and BVH building all happen in the ONE geometry worker (the scheduler the
// studio owns); this module only coordinates the AssetStore, the worker registry and the store.

import {
  hasAsset,
  putAsset,
  registerAssetInWorker,
  syncAssetsToWorker,
  type AssetWorkerLike,
} from '../assets/assetStore';
import { nextPartId, nextPartName } from '../core/document/document';
import { createImportedMeshPart } from '../core/document/factories';
import { useDocumentStore } from '../store/documentStore';
import { importProjectDocument } from '../store/galleryStore';
import { studioBus } from '../viewport3d/studioBus';
import type { StlParsedResponse } from '../worker/protocol';
import { ProjectFileError, parseProjectJson } from './projectJson';

/** The slice of `GeometryScheduler` an import needs. */
export interface ImportScheduler extends AssetWorkerLike {
  parseStl(
    buffer: ArrayBuffer,
    options?: { zUpToYUp?: boolean; groundBase?: boolean },
  ): Promise<StlParsedResponse | null>;
}

export type ImportOutcome =
  | { readonly kind: 'stl'; readonly partId: string; readonly deduplicated: boolean; readonly scaled: boolean }
  | { readonly kind: 'project'; readonly title: string }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'failed'; readonly message: string };

/** Models larger than this (any side, mm) are shrunk on import … */
const OVERSIZED_MM = 100;
/** … down to this longest side. */
const FIT_TARGET_MM = 80;
const MAX_FILE_BYTES = 120 * 1024 * 1024;

export const UNSUPPORTED_FILE_MESSAGE = 'Drop a .stl or .claypen.json file';

function toast(message: string): void {
  useDocumentStore.getState().showToast(message);
}

/** "Rocket Ship.stl" → "Rocket Ship" (also strips `.claypen.json`). */
export function displayNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.claypen\.json$/i, '').replace(/\.stl$/i, '').trim();
  return base.length > 0 ? base.slice(0, 40) : 'Imported Model';
}

/**
 * Adds an STL (already in memory) as a new, selected, grounded part. Re-importing identical bytes
 * reuses the stored mesh instead of keeping a second copy.
 */
export async function importStlBuffer(
  buffer: ArrayBuffer,
  name: string,
  scheduler: ImportScheduler,
): Promise<ImportOutcome> {
  let parsed: StlParsedResponse | null;
  try {
    // Z-up (CAD / slicer) files become ClayPen's Y-up; the hash is of the bytes, so it is stable.
    parsed = await scheduler.parseStl(buffer, { zUpToYUp: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Couldn't read that STL file";
    toast(message);
    return { kind: 'failed', message };
  }
  if (!parsed) return { kind: 'failed', message: 'Import was cancelled' };

  const { asset, deduplicated } = putAsset({
    assetId: parsed.assetId,
    name,
    positions: parsed.positions,
    indices: parsed.indices,
    bounds: parsed.bounds,
    triangleCount: parsed.triangleCount,
  });

  // The worker must hold the mesh before the first build that references it is posted.
  try {
    await registerAssetInWorker(scheduler, asset.assetId);
  } catch {
    const message = "Couldn't prepare that model";
    toast(message);
    return { kind: 'failed', message };
  }

  const longest = Math.max(parsed.sizeMm[0], parsed.sizeMm[1], parsed.sizeMm[2], 1e-6);
  const scaled = longest > OVERSIZED_MM;
  const s = scaled ? FIT_TARGET_MM / longest : 1;
  const store = useDocumentStore.getState();
  const doc = store.history.present;
  const part = createImportedMeshPart({
    id: nextPartId(doc, 'imported'),
    name: nextPartName(doc, name),
    // Grounded: the (centred) mesh bottom sits exactly on Y = 0.
    position: [0, -asset.bounds.min[1] * s, 0],
    scale: [s, s, s],
    assetId: asset.assetId,
    meshMin: asset.bounds.min,
    meshMax: asset.bounds.max,
  });
  const partId = store.addPart(part, { label: `Import ${name}`, select: true });
  toast(scaled ? `Imported ${name} (scaled to fit)` : `Imported ${name}`);
  return { kind: 'stl', partId, deduplicated, scaled };
}

async function openProjectText(text: string, scheduler: ImportScheduler): Promise<ImportOutcome> {
  let parsed;
  try {
    parsed = parseProjectJson(text);
  } catch (err) {
    const message = err instanceof ProjectFileError ? err.message : "Couldn't open that project";
    toast(message);
    return { kind: 'failed', message };
  }

  for (const asset of parsed.assets) putAsset(asset);
  try {
    await syncAssetsToWorker(scheduler, parsed.document);
  } catch {
    toast("Couldn't prepare the imported models in that project");
    return { kind: 'failed', message: 'worker' };
  }

  // An opened file becomes its own saved toy, so it is autosaved from here on and shows up in
  // My Toys (and the toy that was open stays safely in the gallery).
  try {
    await importProjectDocument(parsed.document, parsed.document.title);
  } catch {
    toast("Couldn't open that project");
    return { kind: 'failed', message: 'storage' };
  }
  studioBus.frameAll();
  const stillMissing = parsed.missingAssetIds.filter((id) => !hasAsset(id));
  const title = parsed.document.title;
  toast(stillMissing.length > 0 ? `Opened ${title} (some imported models are missing)` : `Opened ${title}`);
  return { kind: 'project', title };
}

/** `importFile` on the studio's shared geometry worker (the one every surface uses). */
export async function importFileViaStudio(file: File): Promise<ImportOutcome> {
  const scheduler = studioBus.getScheduler();
  if (!scheduler) {
    const message = 'The 3D studio is still starting — try again in a moment';
    toast(message);
    return { kind: 'failed', message };
  }
  return importFile(file, scheduler);
}

/** Imports a dropped / picked file. Always resolves; problems become a friendly toast. */
export async function importFile(file: File, scheduler: ImportScheduler): Promise<ImportOutcome> {
  const lower = file.name.toLowerCase();
  const isProject = lower.endsWith('.claypen.json');
  const isStl = lower.endsWith('.stl');
  if (!isProject && !isStl) {
    toast(UNSUPPORTED_FILE_MESSAGE);
    return { kind: 'unsupported' };
  }
  if (file.size > MAX_FILE_BYTES) {
    const message = 'That file is too big to import';
    toast(message);
    return { kind: 'failed', message };
  }
  try {
    if (isProject) return await openProjectText(await file.text(), scheduler);
    return await importStlBuffer(await file.arrayBuffer(), displayNameFromFile(file.name), scheduler);
  } catch {
    const message = "Couldn't read that file";
    toast(message);
    return { kind: 'failed', message };
  }
}
