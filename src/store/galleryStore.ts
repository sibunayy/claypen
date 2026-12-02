// My Toys: the list of saved toys, the active one, and every gallery action.
//
// The document store stays the single source of truth for the toy being edited; this store only
// knows WHICH saved toy that is and keeps the card list fresh. Switching toys always:
//   1. flushes any pending autosave so no edit is lost,
//   2. pauses autosave (so loading a toy can never overwrite another one),
//   3. swaps the document in (clearing undo, like opening a file),
//   4. points autosave at the new toy and schedules a fresh thumbnail.

import { create } from 'zustand';
import { migrateDocument } from '../core/document/migrate';
import type { ClayDocument } from '../core/document/types';
import { getStarterPreset } from '../core/presets/starterPresets';
import { initAssetStore } from '../assets/assetStore';
import {
  cancelPendingAutosave,
  flushAutosave,
  refreshThumbnailNow,
  scheduleThumbnailRefresh,
  setAutosaveListener,
  setAutosaveTarget,
  startAutosave,
} from '../storage/autosave';
import {
  deleteProject as deleteStoredProject,
  duplicateProject as duplicateStoredProject,
  getActiveProjectId,
  getProject,
  listProjects,
  newProjectId,
  renameProject as renameStoredProject,
  saveProject,
  setActiveProjectId,
  type ProjectSummary,
} from '../storage/projectStorage';
import { studioBus } from '../viewport3d/studioBus';
import { useDocumentStore } from './documentStore';
import { useUIStore } from './uiStore';

export interface GalleryState {
  /** True once the saved toys have been read and the active one is loaded. */
  ready: boolean;
  /** Saved toys, newest edit first. */
  projects: ProjectSummary[];
  activeProjectId: string | null;

  /** Reads storage, loads the last toy (or saves the starting toy as the first one) and starts autosave. */
  initGallery: () => Promise<void>;
  /** Re-reads the card list. */
  refreshProjects: () => Promise<void>;
  /** Captures a fresh thumbnail of the open toy so its card is current before the gallery shows. */
  refreshActiveThumbnail: () => Promise<void>;
  openProject: (id: string) => Promise<boolean>;
  createFromPreset: (presetId: string) => Promise<string | null>;
  renameProject: (id: string, title: string) => Promise<void>;
  duplicateProject: (id: string) => Promise<string | null>;
  deleteProject: (id: string) => Promise<void>;
  /** Saves `doc` as a NEW toy and opens it (used when a `.claypen.json` file is opened). */
  importProjectDocument: (doc: ClayDocument, title?: string) => Promise<string>;
}

const FALLBACK_TITLE = 'Untitled Toy';

function toast(message: string): void {
  useDocumentStore.getState().showToast(message);
}

function upsertSummary(list: readonly ProjectSummary[], summary: ProjectSummary): ProjectSummary[] {
  const without = list.filter((p) => p.id !== summary.id);
  return [summary, ...without].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

/** Replaces the live document with a loaded toy and resets view state that belonged to the last one. */
function applyDocument(doc: ClayDocument): void {
  useDocumentStore.getState().resetDocument(doc);
  useDocumentStore.getState().setActiveView2d('front');
  const ui = useUIStore.getState();
  ui.setPrintStatus('unknown');
  ui.closeContextPill();
  studioBus.setPrintHighlights(null);
  studioBus.frameAll();
}

let initPromise: Promise<void> | null = null;

export const useGalleryStore = create<GalleryState>((set, get) => {
  /** Persists the toy under `id`, makes it the open one and wires autosave to it. */
  const activate = async (id: string, doc: ClayDocument, alreadyApplied: boolean): Promise<void> => {
    setAutosaveTarget(null);
    if (!alreadyApplied) applyDocument(doc);
    const live = useDocumentStore.getState().history.present;
    setAutosaveTarget(id, live);
    await setActiveProjectId(id);
    set({ activeProjectId: id });
    scheduleThumbnailRefresh();
  };

  const refresh = async (): Promise<void> => {
    const projects = await listProjects();
    set({ projects });
  };

  /** Creates a fresh toy record from `doc`, opens it, and returns its id. */
  const createAndOpen = async (doc: ClayDocument, thumbnail: string | null = null): Promise<string> => {
    await flushAutosave();
    const id = newProjectId();
    const record = await saveProject({ id, document: doc, thumbnailDataUrl: thumbnail });
    await activate(id, record.document, false);
    await refresh();
    return id;
  };

  return {
    ready: false,
    projects: [],
    activeProjectId: null,

    initGallery: () => {
      if (initPromise) return initPromise;
      initPromise = (async () => {
        try {
          await initAssetStore();

          // 1. Reopen the toy the child was last editing, else the most recently edited one.
          let loaded: { id: string; doc: ClayDocument } | null = null;
          const activeId = await getActiveProjectId();
          if (activeId) {
            const record = await getProject(activeId);
            if (record) loaded = { id: record.id, doc: record.document };
          }
          if (!loaded) {
            for (const summary of await listProjects()) {
              const record = await getProject(summary.id);
              if (record) {
                loaded = { id: record.id, doc: record.document };
                break;
              }
            }
          }

          if (loaded) {
            await activate(loaded.id, loaded.doc, false);
          } else {
            // 2. First run: the starting toy is saved under a real id from minute one.
            const id = newProjectId();
            const doc = useDocumentStore.getState().history.present;
            const record = await saveProject({ id, document: doc });
            await activate(id, record.document, true);
          }
          setAutosaveListener((summary) =>
            set((s) => ({ projects: upsertSummary(s.projects, summary) })),
          );
          startAutosave();
          await refresh();
        } catch {
          // Storage trouble must never stop the studio from opening; autosave just stays off.
        } finally {
          set({ ready: true });
        }
      })();
      return initPromise;
    },

    refreshProjects: refresh,

    refreshActiveThumbnail: async () => {
      await flushAutosave();
      await refreshThumbnailNow();
    },

    openProject: async (id) => {
      if (id === get().activeProjectId) return true;
      await flushAutosave();
      const record = await getProject(id);
      if (!record) {
        toast("Couldn't open that toy");
        await refresh();
        return false;
      }
      await activate(record.id, record.document, false);
      toast(`Opened ${record.title}`);
      await refresh();
      return true;
    },

    createFromPreset: async (presetId) => {
      const preset = getStarterPreset(presetId);
      if (!preset) return null;
      const id = await createAndOpen(preset.createDocument());
      toast(preset.id === 'blankStudio' ? 'A clean plate, ready to sketch' : `${preset.name} is ready`);
      return id;
    },

    renameProject: async (id, title) => {
      const trimmed = title.trim().slice(0, 48);
      if (trimmed.length === 0) return;
      if (id === get().activeProjectId) {
        // The open toy renames through the document (one undo step) and saves right away.
        useDocumentStore.getState().setTitle(trimmed);
        await flushAutosave();
        const present = useDocumentStore.getState().history.present;
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? { ...p, title: present.title } : p)),
        }));
        return;
      }
      await renameStoredProject(id, trimmed);
      await refresh();
    },

    duplicateProject: async (id) => {
      if (id === get().activeProjectId) await flushAutosave();
      const copy = await duplicateStoredProject(id);
      if (!copy) {
        toast("Couldn't copy that toy");
        return null;
      }
      await refresh();
      toast(`Copied to ${copy.title}`);
      return copy.id;
    },

    deleteProject: async (id) => {
      const wasActive = id === get().activeProjectId;
      if (wasActive) {
        // The toy is going away: nothing pending for it may be written back.
        cancelPendingAutosave();
        setAutosaveTarget(null);
      }
      await deleteStoredProject(id);
      const remaining = (await listProjects()).filter((p) => p.id !== id);
      set({ projects: remaining });
      if (!wasActive) return;

      for (const summary of remaining) {
        const record = await getProject(summary.id);
        if (record) {
          await activate(record.id, record.document, false);
          await refresh();
          toast(`Opened ${record.title}`);
          return;
        }
      }
      // Nothing left: a fresh blank plate, so there is always an open toy.
      const blank = getStarterPreset('blankStudio')?.createDocument() ?? null;
      if (!blank) return;
      const newId = newProjectId();
      const record = await saveProject({ id: newId, document: blank });
      await activate(newId, record.document, false);
      await refresh();
      toast('A clean plate, ready to sketch');
    },

    importProjectDocument: async (doc, title) => {
      const migrated = migrateDocument(doc);
      const name = (title ?? migrated.title).trim().slice(0, 48) || FALLBACK_TITLE;
      return createAndOpen({ ...migrated, title: name });
    },
  };
});

// Plain-function entry points for code outside React (file import, bootstrap, tests).
export const initGallery = (): Promise<void> => useGalleryStore.getState().initGallery();
export const openProject = (id: string): Promise<boolean> => useGalleryStore.getState().openProject(id);
export const createFromPreset = (presetId: string): Promise<string | null> =>
  useGalleryStore.getState().createFromPreset(presetId);
export const renameProject = (id: string, title: string): Promise<void> =>
  useGalleryStore.getState().renameProject(id, title);
export const duplicateProject = (id: string): Promise<string | null> =>
  useGalleryStore.getState().duplicateProject(id);
export const deleteProject = (id: string): Promise<void> => useGalleryStore.getState().deleteProject(id);
export const importProjectDocument = (doc: ClayDocument, title?: string): Promise<string> =>
  useGalleryStore.getState().importProjectDocument(doc, title);

/** Test-only: forget initialisation and saved state. */
export function resetGalleryForTests(): void {
  initPromise = null;
  useGalleryStore.setState({ ready: false, projects: [], activeProjectId: null });
}
