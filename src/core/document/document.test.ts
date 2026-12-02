import { describe, expect, it } from 'vitest';
import { computeSceneBounds, evaluateDistance } from '../sdf/evaluate';
import { DEFAULT_SCENE, type ParametricShapeKind, type ScenePart } from '../sdf/types';
import {
  addGroup,
  addPart,
  assignPartToGroup,
  computeEyeFrontZ,
  computeEyePairZ,
  computeFrontSurfaceZ,
  computeSmileFrontZ,
  convertParametricToFreehand,
  createEmptyDocument,
  createGroup,
  createStarterDocument,
  duplicatePart,
  hugSmileToSurface,
  isParametricKind,
  removeGroup,
  removePart,
  reorderParts,
  setPartCutOut,
  updateGroup,
  updatePart,
} from './document';
import {
  createEyesPart,
  createFreehandPartFromStroke,
  createLimbPart,
  createShapePart,
  createSmilePart,
} from './factories';
import { documentToSceneParts, getCutOutWireframeParts } from './toSceneParts';

const NINE: ParametricShapeKind[] = [
  'circle', 'roundedBox', 'star', 'heart', 'egg', 'capsule', 'triangle', 'drop', 'moon',
];

/** A near-perfect sphere of radius ≈ 20 at the origin. */
function sphereBody(): ScenePart {
  return {
    id: 'sphere',
    shape: 'circle',
    params: { radius: 0.001, roundness: 20, halfThickness: 20 },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    meltRadius: 2,
    colour: [0.8, 0.4, 0.2],
    operation: 'add',
  };
}

describe('starter document', () => {
  it('wraps DEFAULT_SCENE as editable parts and leaves DEFAULT_SCENE untouched', () => {
    const snapshot = JSON.stringify(DEFAULT_SCENE);
    const doc = createStarterDocument();
    expect(doc.parts.map((p) => p.id)).toEqual(DEFAULT_SCENE.map((p) => p.id));
    expect(doc.parts.every((p) => p.visible && !p.locked && p.groupId === null)).toBe(true);
    expect(doc.parts[0]?.name).toBe('Clay Body');
    expect(JSON.stringify(DEFAULT_SCENE)).toBe(snapshot);
    // The compiled scene meshes exactly like the M2 scene
    const compiled = documentToSceneParts(doc);
    expect(compiled).toHaveLength(DEFAULT_SCENE.length);
    for (const [x, y, z] of [[0, 12, 15], [20, 10, 3], [-24, 9, 3], [8, 17, 14]] as const) {
      expect(evaluateDistance(compiled, x, y, z)).toBe(evaluateDistance(DEFAULT_SCENE, x, y, z));
    }
  });

  it('createEmptyDocument is empty and valid', () => {
    const doc = createEmptyDocument('Blank');
    expect(doc.parts).toHaveLength(0);
    expect(doc.version).toBe(1);
    expect(documentToSceneParts(doc)).toEqual([]);
  });
});

describe('part editing helpers', () => {
  it('add / update / remove / reorder / duplicate behave immutably', () => {
    const doc = createStarterDocument();
    const star = createShapePart('star', { id: 'star-1', position: [0, 30, 0] });
    const d1 = addPart(doc, star);
    expect(d1.parts).toHaveLength(5);
    expect(doc.parts).toHaveLength(4);
    expect(addPart(d1, star)).toBe(d1); // duplicate id ignored

    const d2 = updatePart(d1, 'star-1', { colour: [1, 0, 0] });
    expect(d2.parts[4]?.colour).toEqual([1, 0, 0]);
    expect(d1.parts[4]?.colour).not.toEqual([1, 0, 0]);

    const d3 = reorderParts(d2, 4, 0);
    expect(d3.parts[0]?.id).toBe('star-1');
    expect(reorderParts(d3, 0, 0)).toBe(d3);
    expect(reorderParts(d3, 9, 0)).toBe(d3);

    const dup = duplicatePart(d3, 'star-1');
    expect(dup.newId).toBe('star-2');
    expect(dup.doc.parts[1]?.id).toBe('star-2');
    expect(dup.doc.parts[1]?.name).toBe('Star copy');
    expect(dup.doc.parts[1]?.transform.position[0]).toBeCloseTo(5, 9);
    expect(dup.doc.parts[1]?.params).toBe(d3.parts[0]?.params);
    expect(duplicatePart(d3, 'ghost').newId).toBeNull();

    const d4 = removePart(dup.doc, 'star-1');
    expect(d4.parts.map((p) => p.id)).not.toContain('star-1');
    expect(removePart(d4, 'star-1')).toBe(d4);
  });

  it('groups: create, assign, visibility, mirror and removal', () => {
    let doc = createStarterDocument();
    const created = createGroup(doc, 'Head');
    doc = created.doc;
    expect(created.groupId).toBe('group-1');
    expect(addGroup(doc, doc.groups[0]!)).toBe(doc);
    doc = assignPartToGroup(doc, 'parcel-body', created.groupId);
    expect(assignPartToGroup(doc, 'parcel-body', 'nope')).toBe(doc);

    // hidden group hides members from the compiled scene
    const hidden = updateGroup(doc, created.groupId, { visible: false });
    expect(documentToSceneParts(hidden).map((p) => p.id)).not.toContain('parcel-body');
    expect(documentToSceneParts(doc).map((p) => p.id)).toContain('parcel-body');

    // group mirror folds into members
    const mirrored = updateGroup(doc, created.groupId, { mirrorX: true });
    const body = documentToSceneParts(mirrored).find((p) => p.id === 'parcel-body');
    expect(body?.mirrorX).toBe(true);
    expect(documentToSceneParts(doc).find((p) => p.id === 'parcel-body')?.mirrorX).toBe(false);

    const ungrouped = removeGroup(doc, created.groupId);
    expect(ungrouped.groups).toHaveLength(0);
    expect(ungrouped.parts.find((p) => p.id === 'parcel-body')?.groupId).toBeNull();
  });
});

describe('documentToSceneParts', () => {
  it('drops hidden parts, keeps order, and keeps compiled identity stable for untouched parts', () => {
    const doc = createStarterDocument();
    const a = documentToSceneParts(doc);
    const hidden = updatePart(doc, 'parcel-press-top', { visible: false });
    const b = documentToSceneParts(hidden);
    expect(b.map((p) => p.id)).toEqual(['parcel-body', 'parcel-lobes', 'parcel-press-front']);
    // Unchanged parts compile to the SAME object (downstream diffing / worker cache friendly)
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toBe(a[1]);
  });

  it('compiles smiles from smileMode: crease → subtract, ribbon → add', () => {
    const crease = createSmilePart({ id: 'smile-1', smileMode: 'crease' });
    const ribbon = createSmilePart({ id: 'smile-2', smileMode: 'ribbon' });
    expect(crease.operation).toBe('subtract');
    expect(ribbon.operation).toBe('add');
    const doc = addPart(addPart(createEmptyDocument(), crease), ribbon);
    expect(documentToSceneParts(doc).map((p) => p.operation)).toEqual(['subtract', 'add']);

    const flipped = setPartCutOut(doc, 'smile-2', true);
    const part = flipped.parts[1];
    expect(part?.params.smileMode).toBe('crease');
    expect(part?.operation).toBe('subtract');
    expect(documentToSceneParts(flipped)[1]?.operation).toBe('subtract');
  });

  it('getCutOutWireframeParts returns only the selected visible cut-out', () => {
    const doc = createStarterDocument();
    expect(getCutOutWireframeParts(doc, null)).toEqual([]);
    expect(getCutOutWireframeParts(doc, 'parcel-body')).toEqual([]); // additive
    const cut = getCutOutWireframeParts(doc, 'parcel-press-top');
    expect(cut).toHaveLength(1);
    expect(cut[0]?.id).toBe('parcel-press-top');
    expect(cut[0]?.operation).toBe('subtract');
    expect(getCutOutWireframeParts(updatePart(doc, 'parcel-press-top', { visible: false }), 'parcel-press-top')).toEqual([]);
    const cutMoved = setPartCutOut(doc, 'parcel-body', true);
    expect(getCutOutWireframeParts(cutMoved, 'parcel-body')).toHaveLength(1);
  });
});

describe('convertParametricToFreehand', () => {
  it('samples each of the 9 shapes into an equivalent editable contour', () => {
    for (const kind of NINE) {
      const original = createShapePart(kind, { id: `${kind}-1`, position: [0, 20, 0] });
      const converted = convertParametricToFreehand(original);
      expect(converted.shape).toBe('freehand');
      expect(converted.sourceKind).toBe(kind);
      expect(converted.transform).toBe(original.transform);
      const contour = converted.params.contour ?? [];
      expect(contour.length).toBeGreaterThanOrEqual(12);

      // The freehand clay occupies the same space as the parametric clay.
      const a = [{ ...original, shape: original.shape } as ScenePart];
      const b = [{ ...converted } as ScenePart];
      let mismatches = 0;
      let samples = 0;
      for (let x = -26; x <= 26; x += 2.3) {
        for (let y = -26; y <= 26; y += 2.3) {
          for (const z of [-3, 0, 3]) {
            const da = evaluateDistance(a, x, 20 + y, z);
            const db = evaluateDistance(b, x, 20 + y, z);
            samples++;
            if (Math.abs(da) > 0.7 && da < 0 !== db < 0) mismatches++;
          }
        }
      }
      expect(mismatches / samples).toBeLessThan(0.002);
    }
  });

  it('keeps rounded-box corners and star tips', () => {
    const star = convertParametricToFreehand(createShapePart('star', { id: 's' }, { size: 20 }));
    const tipR = Math.max(...(star.params.contour ?? []).map((p) => Math.hypot(p[0], p[1])));
    expect(tipR).toBeGreaterThan(20 + (star.params.roundness ?? 0) - 0.6);
    const box = convertParametricToFreehand(createShapePart('roundedBox', { id: 'b' }, { size: 20 }));
    const xs = (box.params.contour ?? []).map((p) => p[0]);
    expect(Math.max(...xs)).toBeCloseTo(20, 0);
  });

  it('is idempotent for non-parametric parts and recognises parametric kinds', () => {
    const fh = createFreehandPartFromStroke(
      [[0, 0], [20, 0], [20, 20], [0, 20]],
      { id: 'fh-1' },
    );
    expect(convertParametricToFreehand(fh)).toBe(fh);
    const eyes = createEyesPart({ id: 'eyes-1' });
    expect(convertParametricToFreehand(eyes)).toBe(eyes);
    expect(isParametricKind('star')).toBe(true);
    expect(isParametricKind('limb')).toBe(false);
  });
});

describe('front-surface hugging', () => {
  it('computeFrontSurfaceZ finds the exact sphere front under any (x, y)', () => {
    const body = [sphereBody()];
    for (const [x, y] of [[0, 0], [10, 0], [5, -12], [-14, 3]] as const) {
      const expected = 0.1 + Math.sqrt(400 - x * x - y * y);
      expect(computeFrontSurfaceZ(body, x, y)).toBeCloseTo(expected, 2);
    }
    expect(computeFrontSurfaceZ(body, 30, 0)).toBeNull(); // misses the clay
    expect(computeFrontSurfaceZ([], 0, 0)).toBeNull();
  });

  it('eyes / smiles ignore each other and cut-outs when finding the body surface', () => {
    const body = sphereBody();
    const eyes = { ...createEyesPart({ id: 'e', position: [0, 5, 22] }) } as ScenePart;
    const withEyes = [body, eyes];
    const base = computeEyeFrontZ([body], 0, 5);
    expect(computeEyeFrontZ(withEyes, 0, 5)).toBeCloseTo(base ?? 0, 6);
    const crease = { ...createSmilePart({ id: 'c' }) } as ScenePart;
    expect(computeSmileFrontZ([body, crease], 0, 5)).toBeCloseTo(base ?? 0, 6);
  });

  it('computeEyePairZ averages the two eye surfaces on a curved head', () => {
    const body = [sphereBody()];
    const mid = computeEyePairZ(body, 0, 4, 20);
    const centre = computeEyeFrontZ(body, 0, 4) ?? 0;
    const side = computeEyeFrontZ(body, 10, 4) ?? 0;
    expect(mid).toBeCloseTo(side, 6);
    expect(mid).toBeLessThan(centre - 1);
    expect(computeEyePairZ(body, 18, 0, 20)).not.toBeNull(); // one eye on clay, one off
    expect(computeEyePairZ(body, 60, 0, 20)).toBeNull();
  });

  it('hugSmileToSurface puts the arc ends and midpoint on the surface', () => {
    const body = [sphereBody()];
    const fit = hugSmileToSurface(body, [-8, 5, 0], [0, -2, 0], [8, 5, 0]);
    const zOf = (x: number, y: number): number => 0.1 + Math.sqrt(400 - x * x - y * y);
    expect(fit.start[2]).toBeCloseTo(zOf(-8, 5), 2);
    expect(fit.end[2]).toBeCloseTo(zOf(8, 5), 2);
    // Bezier midpoint: ¼a + ½c + ¼b
    const midZ = 0.25 * fit.start[2] + 0.5 * fit.control[2] + 0.25 * fit.end[2];
    expect(midZ).toBeCloseTo(zOf(0, 1.5), 2);
  });

  it('eyes placed on the surface merge with the body and show a bump', () => {
    const body = sphereBody();
    const z = computeEyePairZ([body], 0, 6, 16) ?? 0;
    const eyes: ScenePart = { ...(createEyesPart({ id: 'e', eyeSpacing: 16, eyeRadius: 4, eyeInset: 1.4, position: [0, 6, z] }) as ScenePart) };
    const eyeFront = z - 1.4 + 4 * 0.85; // local centre z + depth
    // The eye front sits in front of where the body surface is at x = 8
    const surface = computeFrontSurfaceZ([body], 8, 6) ?? 0;
    expect(eyeFront).toBeGreaterThan(surface);
    expect(evaluateDistance([body], 8, 6, eyeFront - 0.2)).toBeGreaterThan(0);
    expect(evaluateDistance([body, eyes], 8, 6, eyeFront - 0.2)).toBeLessThan(0);
    // and the scene bounds grow to include the bump
    expect(computeSceneBounds([body, eyes]).maxZ).toBeGreaterThanOrEqual(computeSceneBounds([body]).maxZ);
  });
});

describe('factories', () => {
  it('limb / eyes / freehand parts carry their tool parameters', () => {
    const limb = createLimbPart([[0, 0, 0], [10, 10, 0]], { id: 'limb-1', startThickness: 8, endThickness: 3 });
    expect(limb.shape).toBe('limb');
    expect(limb.params.spine).toHaveLength(2);
    expect(limb.params.roundCaps).toBe(true);

    const eyes = createEyesPart({ id: 'eyes-1', pupilColour: [0, 0, 0] });
    expect(eyes.params.pupilColour).toEqual([0, 0, 0]);
    expect(eyes.colour[0]).toBeGreaterThan(0.9); // clay-white default

    const fh = createFreehandPartFromStroke(
      Array.from({ length: 60 }, (_, i): [number, number] => [Math.cos((i / 60) * 6.2) * 15, Math.sin((i / 60) * 6.2) * 15]),
      { id: 'fh-1' },
    );
    expect(fh.shape).toBe('freehand');
    expect((fh.params.contour ?? []).length).toBeGreaterThan(8);
  });
});
