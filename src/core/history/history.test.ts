import { describe, expect, it } from 'vitest';
import {
  createGroup,
  createStarterDocument,
  setSculptField,
  updateGroup,
  updatePart,
} from '../document/document';
import type { ClayDocument, DocumentPart } from '../document/types';
import { applyPullStamp } from '../sdf/sculptField';
import {
  beginPreview,
  cancelPreview,
  canRedo,
  canUndo,
  commitPreview,
  createHistory,
  DEFAULT_MAX_HISTORY,
  documentsEqual,
  isPreviewing,
  peekRedoLabel,
  peekUndoLabel,
  pushChange,
  redo,
  undo,
  updatePreview,
  type HistoryState,
} from './history';

function nudge(doc: ClayDocument, id: string, dx: number): ClayDocument {
  const part = doc.parts.find((p) => p.id === id);
  if (!part) throw new Error(`missing ${id}`);
  return updatePart(doc, id, {
    transform: {
      ...part.transform,
      position: [part.transform.position[0] + dx, part.transform.position[1], part.transform.position[2]],
    },
  });
}

describe('structural sharing', () => {
  it('replaces only the touched part reference; untouched parts stay ===', () => {
    const prev = createStarterDocument();
    const next = nudge(prev, 'parcel-lobes', 3);
    expect(next).not.toBe(prev);
    expect(next.parts).not.toBe(prev.parts);
    prev.parts.forEach((p, i) => {
      const n = next.parts[i] as DocumentPart;
      if (p.id === 'parcel-lobes') {
        expect(n).not.toBe(p);
        // Even inside the touched part, untouched nested records are shared.
        expect(n.params).toBe(p.params);
        expect(n.colour).toBe(p.colour);
        expect(n.transform).not.toBe(p.transform);
      } else {
        expect(n).toBe(p);
      }
    });
    expect(next.groups).toBe(prev.groups);
  });

  it('no-op updates return the very same document', () => {
    const doc = createStarterDocument();
    const part = doc.parts[0] as DocumentPart;
    expect(updatePart(doc, part.id, { name: part.name, transform: part.transform })).toBe(doc);
    expect(updatePart(doc, 'nope', { visible: false })).toBe(doc);
  });

  it('keeps untouched parts identical across the whole history stack', () => {
    let h = createHistory(createStarterDocument());
    const first = h.present;
    for (let i = 0; i < 25; i++) h = pushChange(h, nudge(h.present, 'parcel-lobes', 1), `Move ${i}`);
    for (const entry of h.past) {
      expect(entry.doc.parts[0]).toBe(first.parts[0]); // parcel-body never touched
      expect(entry.doc.parts[2]).toBe(first.parts[2]);
      expect(entry.doc.parts[3]).toBe(first.parts[3]);
    }
    // 25 entries, 25 distinct lobes records, still only ONE body record.
    const lobeRefs = new Set(h.past.map((e) => e.doc.parts[1]));
    expect(lobeRefs.size).toBe(25);
    expect(new Set(h.past.map((e) => e.doc.parts[0])).size).toBe(1);
  });
});

describe('no-op drags never create undo entries (M3 reviewer fix)', () => {
  it('begin → value-identical updatePart → commit adds ZERO undo entries', () => {
    const start = createHistory(createStarterDocument());
    const lobes = start.present.parts[1] as DocumentPart;

    let h = beginPreview(start);
    // A drag handler that rebuilt an identical transform / params (new objects, same values).
    const same = updatePart(h.present, lobes.id, {
      transform: {
        position: [...lobes.transform.position],
        rotation: [...lobes.transform.rotation],
        scale: [...lobes.transform.scale],
      },
      params: { ...lobes.params },
      colour: [...lobes.colour],
    });
    expect(same).toBe(h.present); // value-equal patch returns the exact same document
    h = updatePreview(h, same);
    h = commitPreview(h, 'Move Side Lobes');

    expect(h.past.length).toBe(0);
    expect(canUndo(h)).toBe(false);
    expect(h.present).toBe(start.present);
    expect(h.previewBase).toBeNull();
  });

  it('a drag that returns to its start values also commits nothing', () => {
    const start = createHistory(createStarterDocument());
    let h = beginPreview(start);
    h = updatePreview(h, nudge(h.present, 'parcel-lobes', 4));
    h = updatePreview(h, updatePart(h.present, 'parcel-lobes', start.present.parts[1] as DocumentPart));
    h = commitPreview(h, 'Move');
    expect(h.past.length).toBe(0);
  });

  it('updateGroup with value-equal fields is also a no-op', () => {
    const base = createStarterDocument();
    const { doc, groupId } = createGroup(base, 'Head');
    expect(updateGroup(doc, groupId, { name: 'Head', visible: true })).toBe(doc);
    expect(updateGroup(doc, groupId, { name: 'Face' })).not.toBe(doc);
  });

  it('documentsEqual compares sculpt / paint field references too', () => {
    const doc = createStarterDocument();
    expect(documentsEqual(doc, { ...doc })).toBe(true);
    expect(documentsEqual(doc, { ...doc, parts: doc.parts.slice() })).toBe(true); // same records
    expect(documentsEqual(doc, setSculptField(doc, applyPullStamp(doc.sculptField, [0, 10, 0], 6, 1, false).field))).toBe(false);
    expect(documentsEqual(doc, { ...doc, paintField: { strokes: [] } })).toBe(false);
  });

  it('a real edit is still committed as exactly one entry', () => {
    let h = beginPreview(createHistory(createStarterDocument()));
    h = updatePreview(h, nudge(h.present, 'parcel-lobes', 4));
    h = commitPreview(h, 'Move');
    expect(h.past.length).toBe(1);
  });
});

describe('drag preview transactions', () => {
  it('many live updates + one commit create exactly ONE undo step', () => {
    const start = createHistory(createStarterDocument());
    let h = beginPreview(start);
    expect(isPreviewing(h)).toBe(true);
    for (let i = 1; i <= 60; i++) {
      h = updatePreview(h, nudge(h.present, 'parcel-lobes', 0.25));
    }
    expect(h.past).toHaveLength(0); // nothing pushed during the drag
    expect(h.present).not.toBe(start.present);

    h = commitPreview(h, 'Move Side Lobes');
    expect(isPreviewing(h)).toBe(false);
    expect(h.past).toHaveLength(1);
    expect(h.past[0]?.label).toBe('Move Side Lobes');
    expect(h.past[0]?.doc).toBe(start.present);

    const step = undo(h);
    expect(step.label).toBe('Move Side Lobes');
    expect(step.state.present).toBe(start.present); // exact original reference
    expect(step.state.past).toHaveLength(0);
    expect(canRedo(step.state)).toBe(true);
  });

  it('updatePreview opens the transaction implicitly', () => {
    const start = createHistory(createStarterDocument());
    const h = updatePreview(start, nudge(start.present, 'parcel-body', 2));
    expect(isPreviewing(h)).toBe(true);
    expect(h.previewBase).toBe(start.present);
    expect(commitPreview(h, 'Move').past).toHaveLength(1);
  });

  it('commit of an unchanged drag is a no-op (no empty undo step)', () => {
    const start = createHistory(createStarterDocument());
    let h = beginPreview(start);
    h = updatePreview(h, nudge(h.present, 'parcel-body', 5));
    h = updatePreview(h, start.present); // dragged back to where it began
    h = commitPreview(h, 'Move');
    expect(h.past).toHaveLength(0);
    expect(h.present).toBe(start.present);
    expect(isPreviewing(h)).toBe(false);
  });

  it('cancelPreview restores the exact prior document with 0 extra entries', () => {
    let h = createHistory(createStarterDocument());
    h = pushChange(h, nudge(h.present, 'parcel-body', 1), 'Move');
    const before = h;
    let live = beginPreview(h);
    for (let i = 0; i < 40; i++) live = updatePreview(live, nudge(live.present, 'parcel-lobes', 0.5));
    const cancelled = cancelPreview(live);
    expect(cancelled.present).toBe(before.present);
    expect(cancelled.past).toBe(before.past); // same array, nothing appended
    expect(cancelled.future).toBe(before.future);
    expect(cancelled.previewBase).toBeNull();
    // Cancel with no transaction open is a no-op returning the same state.
    expect(cancelPreview(cancelled)).toBe(cancelled);
  });

  it('a new commit after undo clears the redo stack', () => {
    let h = createHistory(createStarterDocument());
    h = pushChange(h, nudge(h.present, 'parcel-body', 1), 'A');
    h = undo(h).state;
    expect(canRedo(h)).toBe(true);
    h = pushChange(h, nudge(h.present, 'parcel-body', 2), 'B');
    expect(canRedo(h)).toBe(false);
    expect(h.past).toHaveLength(1);
  });

  it('undo during a live drag first rolls the drag back', () => {
    let h = createHistory(createStarterDocument());
    h = pushChange(h, nudge(h.present, 'parcel-body', 1), 'First');
    const settled = h.present;
    h = updatePreview(h, nudge(h.present, 'parcel-body', 9));
    const step = undo(h);
    // The tentative drag is discarded, then the last committed step is undone.
    expect(step.label).toBe('First');
    expect(step.state.present).not.toBe(settled);
    expect(step.state.previewBase).toBeNull();
  });
});

describe('undo / redo stack', () => {
  it('round-trips cleanly with exact document references', () => {
    const d0 = createStarterDocument();
    let h = createHistory(d0);
    const docs: ClayDocument[] = [d0];
    for (let i = 1; i <= 10; i++) {
      h = pushChange(h, nudge(h.present, 'parcel-body', i), `Step ${i}`);
      docs.push(h.present);
    }
    expect(canUndo(h)).toBe(true);
    expect(peekUndoLabel(h)).toBe('Step 10');

    for (let i = 10; i >= 1; i--) {
      const step = undo(h);
      h = step.state;
      expect(step.label).toBe(`Step ${i}`);
      expect(h.present).toBe(docs[i - 1]);
    }
    expect(canUndo(h)).toBe(false);
    expect(undo(h).label).toBeNull();
    expect(peekRedoLabel(h)).toBe('Step 1');

    for (let i = 1; i <= 10; i++) {
      const step = redo(h);
      h = step.state;
      expect(step.label).toBe(`Step ${i}`);
      expect(h.present).toBe(docs[i]);
    }
    expect(canRedo(h)).toBe(false);
    expect(redo(h).label).toBeNull();
  });

  it('pushChange ignores unchanged documents', () => {
    const h = createHistory(createStarterDocument());
    expect(pushChange(h, h.present, 'nothing')).toBe(h);
    expect(pushChange(h, { ...h.present }, 'copy').past).toHaveLength(0);
  });

  it('caps history at 100 entries (drops the oldest)', () => {
    expect(createHistory(createStarterDocument()).maxEntries).toBe(DEFAULT_MAX_HISTORY);
    let h: HistoryState = createHistory(createStarterDocument());
    const docs: ClayDocument[] = [h.present];
    for (let i = 1; i <= 130; i++) {
      h = pushChange(h, nudge(h.present, 'parcel-body', 1), `Step ${i}`);
      docs.push(h.present);
    }
    expect(h.past).toHaveLength(100);
    expect(h.past[0]?.label).toBe('Step 31'); // steps 1–30 fell off the front
    expect(h.past[0]?.doc).toBe(docs[30]);

    let undone = 0;
    while (canUndo(h)) {
      h = undo(h).state;
      undone++;
    }
    expect(undone).toBe(100);
    expect(h.present).toBe(docs[30]);
    expect(h.future).toHaveLength(100);
  });

  it('honours a custom maxEntries and caps on redo too', () => {
    let h = createHistory(createStarterDocument(), 3);
    for (let i = 1; i <= 8; i++) h = pushChange(h, nudge(h.present, 'parcel-body', 1), `S${i}`);
    expect(h.past).toHaveLength(3);
    h = undo(h).state;
    h = undo(h).state;
    h = redo(h).state;
    expect(h.past.length).toBeLessThanOrEqual(3);
  });
});
