import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyDocument } from '../core/document/document';
import { ball, docOf } from '../core/print/printTestScenes';
import { resetAutosaveForTests, flushAutosave, getAutosaveTarget } from '../storage/autosave';
import { clearProjectStorageForTests, getActiveProjectId, getProject } from '../storage/projectStorage';
import { useDocumentStore } from './documentStore';
import { resetGalleryForTests, useGalleryStore } from './galleryStore';

const gallery = useGalleryStore;
const docs = useDocumentStore;

function present() {
  return docs.getState().history.present;
}

describe('galleryStore (memory-backed)', () => {
  beforeEach(() => {
    clearProjectStorageForTests();
    resetAutosaveForTests();
    resetGalleryForTests();
    docs.getState().resetDocument(createEmptyDocument('Starting Toy'));
  });

  afterEach(() => {
    resetAutosaveForTests();
  });

  it('first run saves the starting toy under a real id and points autosave at it', async () => {
    await gallery.getState().initGallery();
    const { activeProjectId, projects, ready } = gallery.getState();
    expect(ready).toBe(true);
    expect(activeProjectId).toMatch(/^toy-/);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.title).toBe('Starting Toy');
    expect(getAutosaveTarget()).toBe(activeProjectId);
    expect(await getActiveProjectId()).toBe(activeProjectId);
  });

  it('createFromPreset opens a brand-new saved toy and swaps the live document', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId;

    const id = await gallery.getState().createFromPreset('cuteBear');
    expect(id).not.toBeNull();
    expect(id).not.toBe(startId);
    expect(present().title).toBe('Cute Bear');
    expect(present().parts.length).toBeGreaterThan(5);
    expect(gallery.getState().activeProjectId).toBe(id);
    expect(gallery.getState().projects.map((p) => p.title).sort()).toEqual(['Cute Bear', 'Starting Toy']);
    // Loading a toy starts a clean undo history.
    expect(docs.getState().history.past).toHaveLength(0);

    expect(await gallery.getState().createFromPreset('nope')).toBeNull();
  });

  it('Blank Studio gives a clean empty plate', async () => {
    await gallery.getState().initGallery();
    await gallery.getState().createFromPreset('blankStudio');
    expect(present().parts).toEqual([]);
    expect(present().groups).toEqual([]);
  });

  it('switching toys saves the one you are leaving first', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    docs.getState().resetDocument(docOf([ball('b', 0, 10, 0, 10)]));
    // An edit that autosave has not written yet:
    docs.getState().setTitle('Edited Title');

    await gallery.getState().createFromPreset('rocketShip');
    const stored = await getProject(startId);
    expect(stored?.document.title).toBe('Edited Title');
    expect(stored?.document.parts).toHaveLength(1);

    // And it can be reopened exactly as it was.
    expect(await gallery.getState().openProject(startId)).toBe(true);
    expect(present().title).toBe('Edited Title');
    expect(present().parts).toHaveLength(1);
    expect(gallery.getState().activeProjectId).toBe(startId);
  });

  it('opening a missing toy fails politely and changes nothing', async () => {
    await gallery.getState().initGallery();
    const before = gallery.getState().activeProjectId;
    expect(await gallery.getState().openProject('ghost')).toBe(false);
    expect(gallery.getState().activeProjectId).toBe(before);
  });

  it('renames the open toy through the document and any other toy in storage', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    await gallery.getState().renameProject(startId, '  Sunny  ');
    expect(present().title).toBe('Sunny');
    expect(gallery.getState().projects.find((p) => p.id === startId)?.title).toBe('Sunny');
    expect((await getProject(startId))?.title).toBe('Sunny');

    const otherId = (await gallery.getState().createFromPreset('deskCharm')) ?? '';
    await gallery.getState().renameProject(startId, 'Sunny Day');
    expect(gallery.getState().projects.find((p) => p.id === startId)?.title).toBe('Sunny Day');
    expect(present().title).toBe('Desk Charm');
    expect(gallery.getState().activeProjectId).toBe(otherId);

    await gallery.getState().renameProject(startId, '   ');
    expect(gallery.getState().projects.find((p) => p.id === startId)?.title).toBe('Sunny Day');
  });

  it('duplicates without opening the copy', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId;
    const copyId = await gallery.getState().duplicateProject(startId ?? '');
    expect(copyId).not.toBeNull();
    expect(gallery.getState().activeProjectId).toBe(startId);
    expect(gallery.getState().projects.map((p) => p.title).sort()).toEqual(['Starting Toy', 'Starting Toy copy']);
  });

  it('deleting a toy that is not open just removes it', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    const bearId = (await gallery.getState().createFromPreset('cuteBear')) ?? '';
    await gallery.getState().deleteProject(startId);
    expect(gallery.getState().projects.map((p) => p.id)).toEqual([bearId]);
    expect(gallery.getState().activeProjectId).toBe(bearId);
    expect(present().title).toBe('Cute Bear');
  });

  it('deleting the open toy switches to the next saved one', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    const bearId = (await gallery.getState().createFromPreset('cuteBear')) ?? '';
    await gallery.getState().deleteProject(bearId);
    expect(gallery.getState().activeProjectId).toBe(startId);
    expect(present().title).toBe('Starting Toy');
    expect(gallery.getState().projects.map((p) => p.id)).toEqual([startId]);
  });

  it('deleting the very last toy opens a fresh Blank Studio', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    await gallery.getState().deleteProject(startId);
    const { projects, activeProjectId } = gallery.getState();
    expect(projects).toHaveLength(1);
    expect(activeProjectId).not.toBe(startId);
    expect(present().parts).toEqual([]);
    expect(await getProject(startId)).toBeNull();
  });

  it('a deleted toy is never written back by a late autosave', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    await gallery.getState().createFromPreset('cuteBear');
    docs.getState().setTitle('Late Edit');
    await gallery.getState().deleteProject(gallery.getState().activeProjectId ?? '');
    await flushAutosave();
    expect(gallery.getState().projects.find((p) => p.title === 'Late Edit')).toBeUndefined();
    expect(gallery.getState().activeProjectId).toBe(startId);
  });

  it('importProjectDocument saves a file as its own toy and opens it', async () => {
    await gallery.getState().initGallery();
    const id = await gallery.getState().importProjectDocument(docOf([ball('i', 0, 8, 0, 8)]), 'From File');
    expect(gallery.getState().activeProjectId).toBe(id);
    expect(present().title).toBe('From File');
    expect(present().parts).toHaveLength(1);
    expect((await getProject(id))?.title).toBe('From File');
    expect(gallery.getState().projects).toHaveLength(2);
  });

  it('autosave writes edits to the open toy on flush', async () => {
    await gallery.getState().initGallery();
    const startId = gallery.getState().activeProjectId ?? '';
    docs.getState().setTitle('Autosaved');
    const summary = await flushAutosave();
    expect(summary?.title).toBe('Autosaved');
    expect((await getProject(startId))?.document.title).toBe('Autosaved');
    // Nothing new to write the second time.
    expect(await flushAutosave()).toBeNull();
  });
});
