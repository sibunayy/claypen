import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyDocument } from '../core/document/document';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { getPrintSettings } from '../core/document/types';
import { ball, docOf } from '../core/print/printTestScenes';
import { selectDocument, useDocumentStore } from './documentStore';

const store = useDocumentStore;

function present() {
  return selectDocument(store.getState());
}

describe('document store: M6A print actions (each one undo step)', () => {
  beforeEach(() => {
    store.getState().resetDocument(createEmptyDocument());
    store.setState({ toast: null });
  });

  it('Flatten Base toggles in one undo step and recompiles into the live scene', () => {
    store.getState().resetDocument(docOf([ball('a', 0, 10, 0, 10)]));
    expect(getPrintSettings(present()).flattenBase).toBe(false);

    store.getState().setFlattenBase(true);
    expect(getPrintSettings(present()).flattenBase).toBe(true);
    expect(documentToSceneParts(present())[0]?.flattenBaseY).toBe(0);
    expect(store.getState().history.past).toHaveLength(1);

    store.getState().setFlattenBase(true); // no-op: no extra undo entry
    expect(store.getState().history.past).toHaveLength(1);

    store.getState().undo();
    expect(getPrintSettings(present()).flattenBase).toBe(false);
    expect(documentToSceneParts(present())[0]?.flattenBaseY).toBeUndefined();
    store.getState().redo();
    expect(getPrintSettings(present()).flattenBase).toBe(true);
  });

  it('plate size is clamped and undoable', () => {
    store.getState().resetDocument(docOf([ball('a', 0, 10, 0, 10)]));
    store.getState().setPlateSize([256, 5000, 3]);
    expect(getPrintSettings(present()).plateSizeMm).toEqual([256, 1000, 10]);
    store.getState().undo();
    expect(getPrintSettings(present()).plateSizeMm).toEqual([100, 100, 100]);
  });

  it('Scale to Fit and Melt Floating Pieces are single undoable steps', () => {
    store.getState().resetDocument(docOf([ball('big', 40, 80, 20, 60)]));
    const before = present();
    store.getState().applyScaleToFit();
    expect(present()).not.toBe(before);
    expect(present().parts[0]?.transform.scale[0] ?? 1).toBeLessThan(1);
    expect(store.getState().history.past).toHaveLength(1);
    store.getState().undo();
    expect(present()).toBe(before);

    store.getState().resetDocument(docOf([ball('a', 0, 10, 0, 10), ball('b', 40, 30, 0, 8)]));
    const apart = present();
    store.getState().applyMeltFloatingPieces();
    expect(present()).not.toBe(apart);
    expect(store.getState().history.past).toHaveLength(1);
    store.getState().undo();
    expect(present()).toBe(apart);
  });
});
