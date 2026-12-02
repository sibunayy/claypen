import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeEyeFrontZ,
  computeEyePairZ,
  createEmptyDocument,
  getPart,
} from '../core/document/document';
import {
  createEyesPart,
  createLimbPart,
  createShapePart,
  createSmilePart,
} from '../core/document/factories';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { evaluateDistance } from '../core/sdf/evaluate';
import {
  DEFAULT_TOOL_OPTIONS,
  selectDocument,
  selectSelectedPart,
  useDocumentStore,
} from './documentStore';
import { syncDocumentWithUI } from './documentSync';
import { useUIStore } from './uiStore';

const store = useDocumentStore;

function reset(): void {
  store.getState().resetDocument(createEmptyDocument());
  store.setState({ toast: null, selectedPartId: null, activeView2d: 'front', toolOptions: DEFAULT_TOOL_OPTIONS });
}

function parts(): readonly string[] {
  return selectDocument(store.getState()).parts.map((p) => p.id);
}

describe('document store: part CRUD', () => {
  beforeEach(reset);

  it('starts with the editable starter clay', () => {
    useDocumentStore.setState(useDocumentStore.getInitialState());
    expect(parts()).toEqual(['parcel-body', 'parcel-lobes', 'parcel-press-top', 'parcel-press-front']);
    expect(store.getState().history.past).toHaveLength(0);
    expect(store.getState().activeView2d).toBe('front');
    expect(store.getState().showPlateGuide).toBe(true);
  });

  it('adds, selects and undoes a part', () => {
    const id = store.getState().addPart(createShapePart('star', { id: 'star-1', position: [0, 20, 0] }));
    expect(id).toBe('star-1');
    expect(parts()).toEqual(['star-1']);
    expect(store.getState().selectedPartId).toBe('star-1');
    expect(selectSelectedPart(store.getState())?.name).toBe('Star');
    expect(store.getState().history.past).toHaveLength(1);

    store.getState().undo();
    expect(parts()).toEqual([]);
    expect(store.getState().selectedPartId).toBeNull(); // selection followed the undo
    store.getState().redo();
    expect(parts()).toEqual(['star-1']);
  });

  it('renames a colliding id instead of overwriting', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    const second = store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    expect(second).toBe('circle-2');
    expect(parts()).toEqual(['circle-1', 'circle-2']);
  });

  it('duplicates and deletes the selected part', () => {
    store.getState().addPart(createShapePart('heart', { id: 'heart-1' }));
    store.getState().duplicatePart();
    expect(parts()).toEqual(['heart-1', 'heart-2']);
    expect(store.getState().selectedPartId).toBe('heart-2');

    store.getState().deleteSelectedPart();
    expect(parts()).toEqual(['heart-1']);
    expect(store.getState().selectedPartId).toBeNull();
    store.getState().undo();
    expect(parts()).toEqual(['heart-1', 'heart-2']);
  });

  it('toggles cut-out, mirror, visibility and lock — each as one undo step', () => {
    store.getState().addPart(createShapePart('egg', { id: 'egg-1' }));
    const s = store.getState();
    const base = s.history.past.length;

    s.toggleCutOut();
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.operation).toBe('subtract');
    s.toggleMirror();
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.mirrorX).toBe(true);
    s.toggleVisible();
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.visible).toBe(false);
    s.toggleLocked();
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.locked).toBe(true);
    expect(store.getState().history.past).toHaveLength(base + 4);

    // locked parts refuse deletion and live edits
    store.getState().deleteSelectedPart();
    expect(parts()).toEqual(['egg-1']);
    expect(store.getState().toast?.message).toMatch(/locked/i);
    store.getState().updatePartLive('egg-1', { name: 'Hacked' });
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.name).toBe('Egg');
    expect(store.getState().history.previewBase).toBeNull();

    store.getState().toggleCutOut(); // back to additive
    expect(getPart(selectDocument(store.getState()), 'egg-1')?.operation).toBe('add');
  });

  it('smiles toggle between carved crease and raised ribbon', () => {
    store.getState().addPart(createSmilePart({ id: 'smile-1', smileMode: 'crease' }));
    expect(documentToSceneParts(selectDocument(store.getState()))[0]?.operation).toBe('subtract');
    store.getState().toggleCutOut();
    expect(getPart(selectDocument(store.getState()), 'smile-1')?.params.smileMode).toBe('ribbon');
    expect(documentToSceneParts(selectDocument(store.getState()))[0]?.operation).toBe('add');
  });

  it('groups and ungroups a part', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    store.getState().groupPart();
    const doc = selectDocument(store.getState());
    expect(doc.groups).toHaveLength(1);
    expect(getPart(doc, 'circle-1')?.groupId).toBe(doc.groups[0]?.id);
    store.getState().groupPart('circle-1', null);
    expect(getPart(selectDocument(store.getState()), 'circle-1')?.groupId).toBeNull();
  });

  it('selectPart ignores unknown ids; setToolOption / view / overlays update state', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    store.getState().selectPart('nope');
    expect(store.getState().selectedPartId).toBeNull();
    store.getState().selectPart('circle-1');
    expect(store.getState().selectedPartId).toBe('circle-1');

    store.getState().setActiveView2d('side');
    expect(store.getState().activeView2d).toBe('side');
    store.getState().setToolOption('starPoints', 7);
    store.getState().setToolOption('smileMode', 'ribbon');
    store.getState().setToolOption('shapeKind', 'moon');
    expect(store.getState().toolOptions).toMatchObject({ starPoints: 7, smileMode: 'ribbon', shapeKind: 'moon' });
    expect(DEFAULT_TOOL_OPTIONS.starPoints).toBe(5); // defaults never mutate
    store.getState().setShowGrid(false);
    store.getState().setShowSymmetryAxis(false);
    store.getState().setShowPlateGuide(false);
    expect(store.getState()).toMatchObject({ showGrid: false, showSymmetryAxis: false, showPlateGuide: false });
  });

  it('finish and title changes are undoable document edits', () => {
    store.getState().setFinish('glossy');
    expect(selectDocument(store.getState()).finish).toBe('glossy');
    store.getState().setTitle('  My Bear  ');
    expect(selectDocument(store.getState()).title).toBe('My Bear');
    store.getState().undo();
    expect(selectDocument(store.getState()).title).toBe('Untitled Toy');
    store.getState().setFinish('glossy'); // already glossy → no new step
    expect(store.getState().history.past).toHaveLength(1);
  });
});

describe('document store: convertSelectedToFreehand', () => {
  beforeEach(reset);

  it('turns the selected parametric shape into an editable freehand contour (one undo step)', () => {
    store.getState().addPart(createShapePart('heart', { id: 'heart-1', position: [0, 20, 0] }));
    const before = getPart(selectDocument(store.getState()), 'heart-1');
    const steps = store.getState().history.past.length;

    store.getState().convertSelectedToFreehand();
    const after = getPart(selectDocument(store.getState()), 'heart-1');
    expect(after?.shape).toBe('freehand');
    expect(after?.sourceKind).toBe('heart');
    expect((after?.params.contour ?? []).length).toBeGreaterThan(20);
    expect(after?.transform).toBe(before?.transform); // structural sharing
    expect(store.getState().history.past).toHaveLength(steps + 1);

    // the converted clay still occupies the heart's space
    const scene = documentToSceneParts(selectDocument(store.getState()));
    expect(evaluateDistance(scene, 0, 20, 0)).toBeLessThan(0);
    expect(evaluateDistance(scene, 0, 20 + 30, 0)).toBeGreaterThan(5);

    // converting again explains itself and changes nothing
    const stepsAfter = store.getState().history.past.length;
    store.getState().convertSelectedToFreehand();
    expect(store.getState().history.past).toHaveLength(stepsAfter);
    expect(store.getState().toast?.message).toMatch(/already freehand/i);

    store.getState().undo();
    expect(getPart(selectDocument(store.getState()), 'heart-1')?.shape).toBe('heart');
  });

  it('refuses non-parametric parts with a friendly toast', () => {
    store.getState().addPart(createEyesPart({ id: 'eyes-1' }));
    store.getState().convertSelectedToFreehand();
    expect(getPart(selectDocument(store.getState()), 'eyes-1')?.shape).toBe('eyes');
    expect(store.getState().toast?.message).toMatch(/can't be converted/i);
  });
});

describe('document store: live edits (drag, slider, accidental stroke)', () => {
  beforeEach(reset);

  it('many updatePartLive calls + commit = a single undo entry', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1', position: [0, 20, 0] }));
    const steps = store.getState().history.past.length;
    const original = getPart(selectDocument(store.getState()), 'circle-1');
    const body = createShapePart('roundedBox', { id: 'box-1' });
    store.getState().addPart(body);
    const base = store.getState().history.past.length;
    const boxBefore = getPart(selectDocument(store.getState()), 'box-1');

    for (let i = 1; i <= 50; i++) {
      const part = getPart(selectDocument(store.getState()), 'circle-1');
      store.getState().updatePartLive('circle-1', {
        transform: { ...(part?.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }), position: [i, 20, 0] },
      });
    }
    expect(store.getState().history.past).toHaveLength(base); // nothing pushed mid-drag
    expect(getPart(selectDocument(store.getState()), 'circle-1')?.transform.position[0]).toBe(50);
    // Sibling parts are not even touched during the drag
    expect(getPart(selectDocument(store.getState()), 'box-1')).toBe(boxBefore);

    store.getState().commitPartChange('Move Circle');
    expect(store.getState().history.past).toHaveLength(base + 1);
    expect(steps).toBeLessThan(base);

    store.getState().undo();
    expect(getPart(selectDocument(store.getState()), 'circle-1')).toBe(original);
    expect(store.getState().toast?.message).toBe('Undid Move Circle');
  });

  it('cancelLiveEdit rolls back a tentative stroke and a tentative new part (120 ms cancel)', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    const settledDoc = selectDocument(store.getState());
    const settledPast = store.getState().history.past;

    store.getState().addPartLive(createShapePart('star', { id: 'star-1' }));
    expect(parts()).toEqual(['circle-1', 'star-1']);
    expect(store.getState().selectedPartId).toBe('star-1');

    store.getState().cancelLiveEdit();
    expect(selectDocument(store.getState())).toBe(settledDoc);
    expect(store.getState().history.past).toBe(settledPast);
    expect(store.getState().selectedPartId).toBeNull(); // selection of the vanished part cleared
    store.getState().cancelLiveEdit(); // idempotent
    expect(selectDocument(store.getState())).toBe(settledDoc);
  });

  it('committing a live add creates one undo step', () => {
    store.getState().addPartLive(createLimbPart([[0, 0, 0], [10, 10, 0]], { id: 'limb-1' }));
    store.getState().commitPartChange('Add Limb');
    expect(store.getState().history.past).toHaveLength(1);
    expect(parts()).toEqual(['limb-1']);
  });
});

describe('document store: undo / redo toasts', () => {
  beforeEach(reset);

  it('emits an id-bumping toast for every undo and redo', () => {
    store.getState().addPart(createShapePart('triangle', { id: 'tri-1' }));
    store.getState().toggleMirror();

    store.getState().undo();
    const first = store.getState().toast;
    expect(first?.message).toBe('Undid Mirror Triangle');

    store.getState().undo();
    const second = store.getState().toast;
    expect(second?.message).toBe('Undid Add Triangle');
    expect(second?.id).toBeGreaterThan(first?.id ?? 0);

    store.getState().redo();
    expect(store.getState().toast?.message).toBe('Redid Add Triangle');

    store.getState().undo();
    store.getState().undo(); // nothing left
    expect(store.getState().toast?.message).toBe('Nothing to undo');
    store.getState().redo();
    store.getState().redo();
    store.getState().redo();
    expect(store.getState().toast?.message).toBe('Nothing to redo');

    store.getState().clearToast();
    expect(store.getState().toast).toBeNull();
    store.getState().showToast('Hello');
    expect(store.getState().toast?.message).toBe('Hello');
  });
});

describe('document store: eyes hug the front surface', () => {
  beforeEach(reset);

  it('computeEyeFrontZ follows the live body and eyes land on the face', () => {
    store.getState().resetDocument();
    const scene = documentToSceneParts(selectDocument(store.getState()));

    // Starter body is a (rotated 0.05 rad) rounded slab ~ ±15.6 thick in Z
    const z = computeEyeFrontZ(scene, 0, 12) ?? Number.NaN;
    expect(z).toBeGreaterThan(14);
    expect(z).toBeLessThan(17);
    // The returned Z IS the zero crossing of the additive SDF
    expect(Math.abs(evaluateDistance(scene.filter((p) => p.operation === 'add'), 0, 12, z))).toBeLessThan(0.05);
    expect(evaluateDistance(scene.filter((p) => p.operation === 'add'), 0, 12, z + 0.5)).toBeGreaterThan(0);
    expect(evaluateDistance(scene.filter((p) => p.operation === 'add'), 0, 12, z - 0.5)).toBeLessThan(0);

    // Placing eyes there through the store gives clay that merges into the body
    const spacing = 18;
    const eyeZ = computeEyePairZ(scene, 0, 12, spacing) ?? z;
    store.getState().addPart(createEyesPart({ id: 'eyes-1', eyeSpacing: spacing, position: [0, 12, eyeZ] }));
    const withEyes = documentToSceneParts(selectDocument(store.getState()));
    expect(withEyes.map((p) => p.shape)).toContain('eyes');
    const eyeFront = eyeZ - 1.575 + 4.5 * 0.85;
    expect(evaluateDistance(withEyes, spacing / 2, 12, eyeFront - 0.3)).toBeLessThan(0);
    // Hiding the eyes removes them from the compiled scene
    store.getState().toggleVisible('eyes-1');
    expect(documentToSceneParts(selectDocument(store.getState())).map((p) => p.shape)).not.toContain('eyes');
  });

  it('resetDocument starts a fresh history', () => {
    store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
    store.getState().resetDocument(createEmptyDocument('Fresh'));
    expect(selectDocument(store.getState()).title).toBe('Fresh');
    expect(store.getState().history.past).toHaveLength(0);
    expect(store.getState().selectedPartId).toBeNull();
  });
});

describe('document ⇄ UI store bridge (M3B wiring helper)', () => {
  beforeEach(reset);

  it('mirrors finish and selection both ways without touching uiStore itself', () => {
    const stop = syncDocumentWithUI();
    try {
      store.getState().setFinish('ceramic');
      expect(useUIStore.getState().clayFinish).toBe('ceramic');

      useUIStore.getState().setClayFinish('pastel');
      expect(selectDocument(store.getState()).finish).toBe('pastel');

      store.getState().addPart(createShapePart('circle', { id: 'circle-1' }));
      expect(useUIStore.getState().pickedPartId).toBe('circle-1');
      useUIStore.getState().setPickedPartId(null);
      expect(store.getState().selectedPartId).toBeNull();
    } finally {
      stop();
    }
    store.getState().setFinish('matte');
    expect(useUIStore.getState().clayFinish).not.toBe('matte');
  });
});
