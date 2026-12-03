import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterDocument } from '../core/document/document';
import type { PaintStroke } from '../core/sdf/paintField';
import { sampleSculptField } from '../core/sdf/sculptField';
import type { GrooveStroke } from '../core/sdf/sculptTypes';
import { useDocumentStore } from './documentStore';
import { useUIStore } from './uiStore';

const store = useDocumentStore;
const doc = () => store.getState().history.present;

const ZERO_BOX = { min: [0, 0, 0], max: [0, 0, 0] } as const;

function groove(id = 'g1'): GrooveStroke {
  return {
    id,
    points: [[-6, 20, 14], [6, 20, 14]],
    width: 3,
    depth: 2,
    profile: 'v',
    mirrorX: false,
    bounds: ZERO_BOX,
  };
}

function paint(id = 'p1'): PaintStroke {
  return {
    id,
    points: [[0, 15, 15]],
    radius: 5,
    softness: 0.5,
    colour: [0.2, 0.4, 0.8],
    opacity: 1,
    mirrorX: false,
    bounds: ZERO_BOX,
  };
}

const pull = (x: number) =>
  store.getState().previewSculptStamp('pull', { center: [x, 14, 14], radius: 6, strength: 0.5, mirrorX: false });

beforeEach(() => {
  store.getState().resetDocument(createStarterDocument());
});

describe('sculpt stroke lifecycle', () => {
  it('a whole drag is ONE undo entry, with live dirty bounds + patch sequence numbers', () => {
    const s = store.getState();
    const pastBefore = s.history.past.length;
    const seqBefore = s.meshPatchSeq;

    s.beginSculptPreview();
    for (let i = 0; i < 6; i++) pull(i * 3);

    const mid = store.getState();
    expect(mid.history.previewBase).not.toBeNull();
    expect(mid.history.past.length).toBe(pastBefore); // nothing pushed mid-drag
    expect(mid.meshPatchSeq).toBe(seqBefore + 6);
    expect(mid.lastDirtyBounds).not.toBeNull();
    expect(doc().sculptField.bricks.size).toBeGreaterThan(0);

    store.getState().commitSculptStroke('Sculpt Clay');
    const done = store.getState();
    expect(done.history.past.length).toBe(pastBefore + 1);
    expect(done.history.past[done.history.past.length - 1]?.label).toBe('Sculpt Clay');
    expect(done.history.previewBase).toBeNull();
  });

  it('undo / redo restore the exact field references; parts are shared with the stroke', () => {
    const before = doc();
    store.getState().beginSculptPreview();
    pull(0);
    pull(4);
    store.getState().commitSculptStroke('Sculpt');
    const after = doc();
    expect(after.parts).toBe(before.parts);

    store.getState().undo();
    expect(doc().sculptField).toBe(before.sculptField);
    store.getState().redo();
    expect(doc().sculptField).toBe(after.sculptField);
  });

  it('cancel rolls back in O(1) and republishes the whole dirty region for re-meshing', () => {
    const before = doc();
    store.getState().beginSculptPreview();
    pull(0);
    pull(12);
    const seq = store.getState().meshPatchSeq;
    store.getState().cancelSculptStroke();

    const s = store.getState();
    expect(doc()).toBe(before);
    expect(s.history.previewBase).toBeNull();
    expect(s.history.past.length).toBe(0);
    expect(s.meshPatchSeq).toBe(seq + 1);
    // spans BOTH stamps (x = 0 and x = 12)
    expect(s.lastDirtyBounds?.min[0]).toBeLessThanOrEqual(-6);
    expect(s.lastDirtyBounds?.max[0]).toBeGreaterThanOrEqual(18);
  });

  it('a stamp that changes nothing publishes nothing (Smooth on untouched clay)', () => {
    store.getState().beginSculptPreview();
    const seq = store.getState().meshPatchSeq;
    store.getState().previewSculptStamp('smooth', { center: [0, 14, 14], radius: 6, strength: 1, mirrorX: false });
    expect(store.getState().meshPatchSeq).toBe(seq);
    store.getState().commitSculptStroke('Sculpt');
    expect(store.getState().history.past.length).toBe(0);
  });

  it('Grab uses the `to` target and mirrors across X', () => {
    store.getState().previewSculptStamp('grab', {
      center: [10, 14, 14],
      to: [16, 14, 14],
      radius: 10,
      strength: 1,
      mirrorX: true,
    });
    const f = doc().sculptField;
    expect(sampleSculptField(f, 13, 14, 14)).toBeLessThan(0);
    expect(sampleSculptField(f, -13, 14, 14)).toBeCloseTo(sampleSculptField(f, 13, 14, 14), 6);
    store.getState().commitSculptStroke('Grab');
  });
});

describe('groove + paint strokes', () => {
  it('groove preview updates one record in place; commit = one entry labelled Groove', () => {
    store.getState().beginGroovePreview();
    store.getState().previewGrooveStroke(groove());
    store.getState().previewGrooveStroke({ ...groove(), points: [[-6, 20, 14], [6, 20, 14], [6, 26, 14]] });
    expect(doc().sculptField.grooves.length).toBe(1);
    expect(doc().sculptField.grooves[0]?.points.length).toBe(3);
    store.getState().commitGrooveStroke();

    const s = store.getState();
    expect(s.history.past.length).toBe(1);
    expect(s.history.past[0]?.label).toBe('Groove');
    s.undo();
    expect(doc().sculptField.grooves.length).toBe(0);
  });

  it('paint stroke: commit once, cancel rolls back', () => {
    store.getState().beginPaintPreview();
    store.getState().previewPaintStroke(paint());
    store.getState().previewPaintStroke({ ...paint(), points: [[0, 15, 15], [4, 15, 15]] });
    expect(doc().paintField.strokes.length).toBe(1);
    store.getState().commitPaintStroke();
    expect(store.getState().history.past.length).toBe(1);
    expect(store.getState().history.past[0]?.label).toBe('Paint');

    store.getState().beginPaintPreview();
    store.getState().previewPaintStroke(paint('p2'));
    expect(doc().paintField.strokes.length).toBe(2);
    store.getState().cancelPaintStroke();
    expect(doc().paintField.strokes.length).toBe(1);
    expect(store.getState().history.past.length).toBe(1);
  });

  it('clearSculpt / clearPaint are undoable with plain-English labels and no-op when empty', () => {
    store.getState().clearSculpt();
    store.getState().clearPaint();
    expect(store.getState().history.past.length).toBe(0);

    pull(0);
    store.getState().previewGrooveStroke(groove());
    store.getState().commitSculptStroke('Sculpt');
    store.getState().beginPaintPreview();
    store.getState().previewPaintStroke(paint());
    store.getState().commitPaintStroke();
    const pastBefore = store.getState().history.past.length;
    const sculptBefore = doc().sculptField;
    const paintBefore = doc().paintField;

    store.getState().clearSculpt();
    expect(doc().sculptField.bricks.size).toBe(0);
    expect(doc().sculptField.grooves.length).toBe(0);
    expect(store.getState().lastDirtyBounds).not.toBeNull();
    expect(store.getState().history.past[pastBefore]?.label).toBe('Clear Sculpt');

    store.getState().clearPaint();
    expect(doc().paintField.strokes.length).toBe(0);
    expect(store.getState().history.past[pastBefore + 1]?.label).toBe('Clear Paint');

    store.getState().undo();
    expect(doc().paintField).toBe(paintBefore);
    store.getState().undo();
    expect(doc().sculptField).toBe(sculptBefore);
  });
});

describe('3D brush UI state', () => {
  beforeEach(() => {
    useUIStore.setState({
      activeTool3D: 'pull',
      previousTool3D: 'smooth',
      brushRadius: 10,
      brushStrength: 0.55,
    });
  });

  it('has the specified defaults', () => {
    const s = useUIStore.getInitialState();
    expect(s.brushStrength).toBe(0.35);
    expect(s.paintOpacity).toBe(0.45);
    expect(s.brushSoftness).toBe(0.65);
    expect(s.grooveWidth).toBe(3.5);
    expect(s.grooveDepth).toBe(2.5);
    expect(s.grooveProfile).toBe('v');
    expect(s.sculptMirrorX).toBe(true);
    expect(s.paintColour).toBe('#3D6B82');
    expect(s.activeTool3D).toBe('select'); // brushes are an explicit choice
    expect(s.railContext).toBe('2d');
    expect(s.pencilDrawsFingersNavigate).toBe(true);
  });

  it('clamps every numeric brush setting', () => {
    const s = useUIStore.getState();
    s.setBrushRadius(500);
    expect(useUIStore.getState().brushRadius).toBe(28);
    s.setBrushRadius(-4);
    expect(useUIStore.getState().brushRadius).toBe(2);
    s.setBrushRadius(Number.NaN);
    expect(useUIStore.getState().brushRadius).toBe(2);
    s.setBrushStrength(9);
    expect(useUIStore.getState().brushStrength).toBe(1);
    s.setBrushStrength(0);
    expect(useUIStore.getState().brushStrength).toBe(0.02);
    s.setPaintOpacity(9);
    expect(useUIStore.getState().paintOpacity).toBe(1);
    s.setPaintOpacity(0);
    expect(useUIStore.getState().paintOpacity).toBe(0.02);
    s.setBrushSoftness(5);
    expect(useUIStore.getState().brushSoftness).toBe(1);
    s.setBrushSoftness(-1);
    expect(useUIStore.getState().brushSoftness).toBe(0);
    s.setGrooveWidth(100);
    expect(useUIStore.getState().grooveWidth).toBe(12);
    s.setGrooveWidth(0);
    expect(useUIStore.getState().grooveWidth).toBe(1.5);
    s.setGrooveDepth(100);
    expect(useUIStore.getState().grooveDepth).toBe(8);
    s.setGrooveDepth(0);
    expect(useUIStore.getState().grooveDepth).toBe(0.8);
  });

  it('adjustBrushRadius steps and clamps; invalid colours are rejected', () => {
    const s = useUIStore.getState();
    s.adjustBrushRadius(3);
    expect(useUIStore.getState().brushRadius).toBe(13);
    s.adjustBrushRadius(-100);
    expect(useUIStore.getState().brushRadius).toBe(2);
    s.adjustBrushRadius(100);
    expect(useUIStore.getState().brushRadius).toBe(28);

    s.setPaintColour('#abcdef');
    expect(useUIStore.getState().paintColour).toBe('#ABCDEF');
    s.setPaintColour('red');
    expect(useUIStore.getState().paintColour).toBe('#ABCDEF');
  });

  it('Pencil double-tap toggles the current brush <-> Smooth and back', () => {
    const s = useUIStore.getState();
    s.setActiveTool3D('push');
    expect(useUIStore.getState().previousTool3D).toBe('pull');

    s.toggleSecondaryTool3D();
    expect(useUIStore.getState().activeTool3D).toBe('smooth');
    expect(useUIStore.getState().previousTool3D).toBe('push');

    s.toggleSecondaryTool3D();
    expect(useUIStore.getState().activeTool3D).toBe('push');

    // Non-brush tools never toggle
    s.setActiveTool3D('move');
    s.toggleSecondaryTool3D();
    expect(useUIStore.getState().activeTool3D).toBe('move');
  });
});
