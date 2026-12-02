import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPart, createEmptyDocument, createStarterDocument } from '../core/document/document';
import { createImportedMeshPart } from '../core/document/factories';
import { SCHEMA_VERSION } from '../core/document/migrate';
import { ball, docOf } from '../core/print/printTestScenes';
import {
  assetIdsOf,
  clearProjectStorageForTests,
  deleteProject,
  duplicateProject,
  getActiveProjectId,
  getProject,
  listProjects,
  newProjectId,
  renameProject,
  saveProject,
  setActiveProjectId,
} from './projectStorage';

// Vitest runs in Node: there is no IndexedDB, so this exercises the in-memory fallback that keeps
// the gallery working in Safari Private Browsing.

describe('projectStorage', () => {
  beforeEach(() => {
    clearProjectStorageForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 14, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves a toy and reads it back with the full record shape', async () => {
    const doc = createStarterDocument();
    const saved = await saveProject({ id: 'toy-a', document: doc, thumbnailDataUrl: 'data:image/png;base64,AAAA' });

    expect(saved).toMatchObject({
      id: 'toy-a',
      title: 'Untitled Toy',
      schemaVersion: SCHEMA_VERSION,
      thumbnailDataUrl: 'data:image/png;base64,AAAA',
      assetIds: [],
    });
    expect(saved.createdAt).toBe(saved.updatedAt);
    expect(saved.document).toBe(doc);

    const loaded = await getProject('toy-a');
    expect(loaded?.document.parts).toHaveLength(doc.parts.length);
    expect(await getProject('missing')).toBeNull();
  });

  it('lists lightweight summaries, newest edit first', async () => {
    await saveProject({ id: 'old', document: docOf([ball('a', 0, 10, 0, 10)]) });
    vi.setSystemTime(new Date(2026, 9, 14, 12, 5, 0));
    await saveProject({ id: 'new', document: createEmptyDocument('Blank') });

    const list = await listProjects();
    expect(list.map((p) => p.id)).toEqual(['new', 'old']);
    expect(list[0]).toMatchObject({ title: 'Blank', partCount: 0 });
    expect(list[1]).toMatchObject({ partCount: 1 });
    // Summaries never carry the heavy document.
    expect('document' in (list[0] ?? {})).toBe(false);
  });

  it('keeps createdAt on later saves and bumps updatedAt', async () => {
    const first = await saveProject({ id: 'toy', document: createEmptyDocument('One') });
    vi.setSystemTime(new Date(2026, 9, 14, 12, 30, 0));
    const second = await saveProject({ id: 'toy', document: createEmptyDocument('Two') });
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    expect(second.title).toBe('Two');
    expect(await listProjects()).toHaveLength(1);
  });

  it('thumbnail rules: undefined keeps, a string replaces, null clears; thumbnail-only refresh keeps the date', async () => {
    const doc = createEmptyDocument('T');
    const first = await saveProject({ id: 't', document: doc, thumbnailDataUrl: 'thumb-1' });
    vi.setSystemTime(new Date(2026, 9, 14, 13, 0, 0));

    const kept = await saveProject({ id: 't', document: doc });
    expect(kept.thumbnailDataUrl).toBe('thumb-1');

    const refreshed = await saveProject({ id: 't', document: doc, thumbnailDataUrl: 'thumb-2', touchUpdatedAt: false });
    expect(refreshed.thumbnailDataUrl).toBe('thumb-2');
    expect(refreshed.updatedAt).toBe(kept.updatedAt);
    expect(refreshed.updatedAt).toBeGreaterThan(first.updatedAt);

    const cleared = await saveProject({ id: 't', document: doc, thumbnailDataUrl: null });
    expect(cleared.thumbnailDataUrl).toBeNull();
  });

  it('records the imported meshes a toy references (and only those)', async () => {
    const part = createImportedMeshPart({ id: 'imp-1', assetId: 'stl-abc', meshMin: [-5, -5, -5], meshMax: [5, 5, 5] });
    const doc = addPart(createEmptyDocument('With mesh'), part);
    expect(assetIdsOf(doc)).toEqual(['stl-abc']);
    const saved = await saveProject({ id: 'm', document: doc });
    expect(saved.assetIds).toEqual(['stl-abc']);
    expect((await listProjects())[0]?.assetIds).toEqual(['stl-abc']);
    expect(assetIdsOf(createStarterDocument())).toEqual([]);
  });

  it('renames a toy: record title and document title together; blank names are refused', async () => {
    await saveProject({ id: 'r', document: createEmptyDocument('Before') });
    vi.setSystemTime(new Date(2026, 9, 14, 12, 10, 0));
    const renamed = await renameProject('r', '  After  ');
    expect(renamed?.title).toBe('After');
    expect(renamed?.document.title).toBe('After');
    expect((await getProject('r'))?.title).toBe('After');

    expect(await renameProject('r', '   ')).toBeNull();
    expect((await getProject('r'))?.title).toBe('After');
    expect(await renameProject('nope', 'X')).toBeNull();
  });

  it('duplicates into a new, independent toy called "… copy"', async () => {
    const doc = docOf([ball('a', 0, 10, 0, 10)]);
    await saveProject({ id: 'orig', document: { ...doc, title: 'Bear' }, thumbnailDataUrl: 'thumb' });
    vi.setSystemTime(new Date(2026, 9, 14, 12, 20, 0));

    const copy = await duplicateProject('orig');
    expect(copy).not.toBeNull();
    expect(copy?.id).not.toBe('orig');
    expect(copy?.title).toBe('Bear copy');
    expect(copy?.document.title).toBe('Bear copy');
    expect(copy?.document.parts).toHaveLength(1);
    expect(copy?.thumbnailDataUrl).toBe('thumb');

    // Editing one never changes the other.
    await renameProject(copy?.id ?? '', 'Renamed');
    expect((await getProject('orig'))?.title).toBe('Bear');
    expect((await listProjects()).map((p) => p.title).sort()).toEqual(['Bear', 'Renamed']);
    expect(await duplicateProject('missing')).toBeNull();
  });

  it('deletes a toy and tolerates deleting twice', async () => {
    await saveProject({ id: 'x', document: createEmptyDocument('X') });
    await saveProject({ id: 'y', document: createEmptyDocument('Y') });
    await deleteProject('x');
    expect((await listProjects()).map((p) => p.id)).toEqual(['y']);
    expect(await getProject('x')).toBeNull();
    await expect(deleteProject('x')).resolves.toBeUndefined();
  });

  it('remembers which toy is open', async () => {
    expect(await getActiveProjectId()).toBeNull();
    await setActiveProjectId('toy-1');
    expect(await getActiveProjectId()).toBe('toy-1');
    await setActiveProjectId(null);
    expect(await getActiveProjectId()).toBeNull();
  });

  it('mints distinct project ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newProjectId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.startsWith('toy-')).toBe(true);
  });
});
