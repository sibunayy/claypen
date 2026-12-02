import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, getPart } from '../core/document/document';
import { createShapePart } from '../core/document/factories';
import { getChildIds } from '../core/document/hierarchy';
import { selectDocument, useDocumentStore } from './documentStore';

const store = useDocumentStore;

function reset(): void {
  store.getState().resetDocument(createEmptyDocument());
  store.setState({ toast: null });
}

function part(id: string, x: number) {
  return createShapePart('circle', { id, position: [x, 10, 0] }, { size: 6 });
}

function present() {
  return selectDocument(store.getState());
}

describe('document store: M5A multi-select, hierarchy & transform transactions', () => {
  beforeEach(reset);

  it('keeps selectedIds and the legacy single selectedPartId in sync', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().addPart(part('b-1', 20));

    store.getState().selectNodes(['a-1', 'b-1']);
    expect(store.getState().selectedIds).toEqual(['a-1', 'b-1']);
    expect(store.getState().selectedPartId).toBeNull();

    store.getState().toggleNodeSelection('b-1');
    expect(store.getState().selectedIds).toEqual(['a-1']);
    expect(store.getState().selectedPartId).toBe('a-1');

    store.getState().toggleNodeSelection('b-1');
    store.getState().selectPart('b-1');
    expect(store.getState().selectedIds).toEqual(['b-1']);
    store.getState().selectNodes(['ghost-1']);
    expect(store.getState().selectedIds).toEqual([]);
  });

  it('groups and ungroups the multi-selection as single undo steps', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().addPart(part('b-1', 20));
    store.getState().selectNodes(['a-1', 'b-1']);
    const steps = store.getState().history.past.length;

    store.getState().groupSelection();
    const grouped = present();
    expect(grouped.groups).toHaveLength(1);
    const groupId = grouped.groups[0]?.id ?? '';
    expect(store.getState().selectedIds).toEqual([groupId]);
    expect(getPart(grouped, 'a-1')?.groupId).toBe(groupId);
    expect(store.getState().history.past).toHaveLength(steps + 1);

    store.getState().ungroupSelection();
    const ungrouped = present();
    expect(ungrouped.groups).toHaveLength(0);
    expect(getPart(ungrouped, 'a-1')?.groupId).toBeNull();
    expect(store.getState().selectedIds.sort()).toEqual(['a-1', 'b-1']);
    expect(store.getState().history.past).toHaveLength(steps + 2);
  });

  it('nudges the selection by mm with a single undo entry', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().selectPart('a-1');
    const before = getPart(present(), 'a-1')?.transform.position[0] ?? 0;

    store.getState().nudgeSelection(5, 2, 0);
    expect(getPart(present(), 'a-1')?.transform.position[0]).toBeCloseTo(before + 5, 5);
    expect(store.getState().history.past).toHaveLength(2); // add + nudge

    store.getState().undo();
    expect(getPart(present(), 'a-1')?.transform.position[0]).toBeCloseTo(before, 5);
  });

  it('applies absolute transform previews from the drag base and commits once', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().selectPart('a-1');
    const before = getPart(present(), 'a-1')?.transform.position[0] ?? 0;
    const steps = store.getState().history.past.length;

    const pivot = store.getState().beginTransformPreview();
    expect(pivot).not.toBeNull();
    expect(store.getState().transformPreview?.pivot).toEqual(pivot);
    expect(store.getState().history.previewBase).not.toBeNull();

    // Two updates with the same absolute delta must not accumulate.
    store.getState().applyTransformPreview({ kind: 'translate', delta: [10, 0, 0] });
    store.getState().applyTransformPreview({ kind: 'translate', delta: [10, 0, 0] });
    expect(getPart(present(), 'a-1')?.transform.position[0]).toBeCloseTo(before + 10, 5);
    expect(store.getState().history.past).toHaveLength(steps);

    store.getState().commitTransformPreview('Move Circle');
    expect(store.getState().history.past).toHaveLength(steps + 1);
    expect(store.getState().history.past[steps]?.label).toBe('Move Circle');
    expect(store.getState().transformPreview).toBeNull();
    expect(getPart(present(), 'a-1')?.transform.position[0]).toBeCloseTo(before + 10, 5);
  });

  it('cancels a live transform preview and restores the pre-drag document', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().selectPart('a-1');
    const settled = present();

    store.getState().beginTransformPreview();
    store.getState().applyTransformPreview({ kind: 'translate', delta: [30, 0, 0] });
    expect(present()).not.toBe(settled);

    store.getState().cancelTransformPreview();
    expect(present()).toBe(settled);
    expect(store.getState().history.previewBase).toBeNull();
    expect(store.getState().transformPreview).toBeNull();
  });

  it('duplicates the whole selection, offsets copies +6 mm and selects them', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().addPart(part('b-1', 20));
    store.getState().selectNodes(['a-1', 'b-1']);
    const steps = store.getState().history.past.length;

    store.getState().duplicateSelection();
    const doc = present();
    expect(doc.parts).toHaveLength(4);
    expect(store.getState().history.past).toHaveLength(steps + 1);
    expect(store.getState().selectedIds).toHaveLength(2);
    for (const id of store.getState().selectedIds) {
      const copy = getPart(doc, id);
      const original = id.endsWith('2') ? (id.startsWith('a') ? 'a-1' : 'b-1') : null;
      if (original && copy) {
        expect(copy.transform.position[0]).toBeCloseTo(
          (getPart(doc, original)?.transform.position[0] ?? 0) + 6,
          5,
        );
      }
    }
  });

  it('reorders and reparents through the store', () => {
    store.getState().addPart(part('a-1', -20));
    store.getState().addPart(part('b-1', 20));
    store.getState().reorderNodes(null, ['b-1', 'a-1']);
    expect(getChildIds(present(), null)).toEqual(['b-1', 'a-1']);

    store.getState().selectNodes(['a-1']);
    store.getState().groupSelection();
    const groupId = present().groups[0]?.id ?? '';
    store.getState().reparentNode('b-1', groupId);
    expect(getPart(present(), 'b-1')?.groupId).toBe(groupId);
  });
});
