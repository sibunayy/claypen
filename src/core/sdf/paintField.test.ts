import { describe, expect, it } from 'vitest';
import { createStarterDocument, setPaintField, updatePart } from '../document/document';
import { documentToSceneParts } from '../document/toSceneParts';
import { evaluateScene } from './evaluate';
import {
  addOrUpdatePaintStroke,
  EMPTY_PAINT_FIELD,
  samplePaintField,
  type PaintFieldData,
  type PaintStroke,
  type Rgb,
} from './paintField';

const BASE: Rgb = [0.5, 0.5, 0.5];
const RED: Rgb = [1, 0, 0];
const BLUE: Rgb = [0, 0, 1];

function stroke(overrides: Partial<PaintStroke> = {}): PaintStroke {
  return {
    id: 's1',
    points: [[0, 10, 0]],
    radius: 6,
    softness: 0,
    colour: RED,
    opacity: 1,
    mirrorX: false,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] }, // recomputed by addOrUpdatePaintStroke
    ...overrides,
  };
}

function field(...strokes: PaintStroke[]): PaintFieldData {
  let f: PaintFieldData = EMPTY_PAINT_FIELD;
  for (const s of strokes) f = addOrUpdatePaintStroke(f, s).field;
  return f;
}

describe('paint sampling', () => {
  it('returns a copy of the base colour when there are no strokes', () => {
    const out = samplePaintField(EMPTY_PAINT_FIELD, 0, 0, 0, BASE);
    expect(out).toEqual([0.5, 0.5, 0.5]);
    expect(out).not.toBe(BASE);
  });

  it('crisp stroke (softness 0) is full colour inside the radius and untouched outside', () => {
    const f = field(stroke());
    expect(samplePaintField(f, 0, 10, 0, BASE)).toEqual([1, 0, 0]);
    expect(samplePaintField(f, 5.9, 10, 0, BASE)).toEqual([1, 0, 0]);
    expect(samplePaintField(f, 6.1, 10, 0, BASE)).toEqual([0.5, 0.5, 0.5]);
  });

  it('softness feathers the edge smoothly from centre to radius', () => {
    const f = field(stroke({ softness: 1 }));
    const centre = samplePaintField(f, 0, 10, 0, BASE);
    const mid = samplePaintField(f, 3, 10, 0, BASE);
    const near = samplePaintField(f, 5.5, 10, 0, BASE);
    expect(centre[0]).toBeCloseTo(1, 6);
    // red channel falls monotonically from 1 (centre) to the 0.5 base at the rim
    expect(mid[0]).toBeLessThan(centre[0]);
    expect(mid[0]).toBeGreaterThan(near[0]);
    expect(near[0]).toBeGreaterThan(0.5);
    expect(near[0]).toBeLessThan(0.55);
    expect(mid[0]).toBeCloseTo(0.75, 6); // smoothstep midpoint
    // Half-soft: flat core out to radius/2, then a feathered rim
    const half = field(stroke({ softness: 0.5 }));
    expect(samplePaintField(half, 2.9, 10, 0, BASE)[0]).toBeCloseTo(1, 6);
    expect(samplePaintField(half, 4.5, 10, 0, BASE)[0]).toBeLessThan(1);
  });

  it('opacity alpha-blends over the base colour', () => {
    const f = field(stroke({ opacity: 0.5 }));
    expect(samplePaintField(f, 0, 10, 0, BASE)).toEqual([0.75, 0.25, 0.25]);
  });

  it('follows a polyline stroke along its whole length', () => {
    const f = field(stroke({ points: [[0, 10, 0], [20, 10, 0]], radius: 3 }));
    expect(samplePaintField(f, 10, 12, 0, BASE)).toEqual([1, 0, 0]);
    expect(samplePaintField(f, 10, 14, 0, BASE)).toEqual([0.5, 0.5, 0.5]);
  });

  it('respects mirrorX (and does not mirror when disabled)', () => {
    const off = field(stroke({ points: [[15, 10, 0]] }));
    const on = field(stroke({ points: [[15, 10, 0]], mirrorX: true }));
    expect(samplePaintField(off, -15, 10, 0, BASE)).toEqual([0.5, 0.5, 0.5]);
    expect(samplePaintField(on, -15, 10, 0, BASE)).toEqual([1, 0, 0]);
    expect(samplePaintField(on, 15, 10, 0, BASE)).toEqual([1, 0, 0]);
    expect(on.strokes[0]?.bounds.min[0]).toBeLessThanOrEqual(-21);
  });

  it('newer strokes layer over older ones (paint order)', () => {
    const redThenBlue = field(stroke({ id: 'r' }), stroke({ id: 'b', colour: BLUE, points: [[3, 10, 0]] }));
    const blueThenRed = field(stroke({ id: 'b', colour: BLUE, points: [[3, 10, 0]] }), stroke({ id: 'r' }));
    expect(samplePaintField(redThenBlue, 2, 10, 0, BASE)).toEqual([0, 0, 1]);
    expect(samplePaintField(blueThenRed, 2, 10, 0, BASE)).toEqual([1, 0, 0]);
    // Region only the older red stroke reaches stays red
    expect(samplePaintField(redThenBlue, -5, 10, 0, BASE)).toEqual([1, 0, 0]);
  });
});

describe('paint field editing', () => {
  it('replaces a stroke with the same id in place and unions old + new dirty bounds', () => {
    const a = addOrUpdatePaintStroke(EMPTY_PAINT_FIELD, stroke({ id: 'a' }));
    const b = addOrUpdatePaintStroke(a.field, stroke({ id: 'b', points: [[30, 0, 0]] }));
    const moved = addOrUpdatePaintStroke(b.field, stroke({ id: 'a', points: [[0, 40, 0]] }));

    expect(moved.field.strokes.map((s) => s.id)).toEqual(['a', 'b']); // paint-order slot kept
    expect(moved.dirtyBounds.min[1]).toBeLessThanOrEqual(4);
    expect(moved.dirtyBounds.max[1]).toBeGreaterThanOrEqual(46);
    // Original field is untouched (undo target) and the unchanged stroke is shared by reference.
    expect(b.field.strokes[0]?.points).toEqual([[0, 10, 0]]);
    expect(moved.field.strokes[1]).toBe(b.field.strokes[1]);
  });

  it('is structurally shared with the document: only the paint field reference changes', () => {
    const doc = createStarterDocument();
    const painted = setPaintField(doc, field(stroke()));
    expect(painted).not.toBe(doc);
    expect(painted.parts).toBe(doc.parts);
    expect(painted.sculptField).toBe(doc.sculptField);
    expect(setPaintField(painted, painted.paintField)).toBe(painted);
  });
});

function expectColour(actual: readonly number[], expected: readonly number[]): void {
  expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, 6));
}

describe('paint survives underlying clay edits', () => {
  // A point on the front face of the starter parcel body, well inside the stroke.
  const P: readonly [number, number, number] = [0, 12.5, 15.5];

  it('keeps its colour through Melt and Thickness changes', () => {
    const paint = field(stroke({ points: [[0, 12.5, 15.5]], radius: 5, colour: [0.2, 0.7, 0.3] }));
    const doc = createStarterDocument();

    const colourAt = (parts: ReturnType<typeof documentToSceneParts>): readonly number[] => {
      const r = evaluateScene(parts, P[0], P[1], P[2], undefined, paint);
      return [r.r, r.g, r.b];
    };

    const original = colourAt(documentToSceneParts(doc));
    expectColour(original, [0.2, 0.7, 0.3]);

    const body = doc.parts[0];
    expect(body).toBeDefined();
    if (!body) return;
    const melted = updatePart(doc, body.id, { meltRadius: body.meltRadius + 4 });
    const thicker = updatePart(doc, body.id, {
      params: { ...body.params, halfThickness: body.params.halfThickness + 3, roundness: body.params.roundness + 1 },
    });

    expectColour(colourAt(documentToSceneParts(melted)), [0.2, 0.7, 0.3]);
    expectColour(colourAt(documentToSceneParts(thicker)), [0.2, 0.7, 0.3]);

    // ...while the underlying geometry genuinely changed
    const d0 = evaluateScene(documentToSceneParts(doc), 0, 12.5, 17).distance;
    const d1 = evaluateScene(documentToSceneParts(thicker), 0, 12.5, 17).distance;
    expect(d1).not.toBeCloseTo(d0, 3);
  });

  it('is skipped entirely (base colour) outside every stroke', () => {
    const paint = field(stroke({ points: [[40, 40, 40]], radius: 2 }));
    const parts = documentToSceneParts(createStarterDocument());
    const without = evaluateScene(parts, P[0], P[1], P[2]);
    const withPaint = evaluateScene(parts, P[0], P[1], P[2], undefined, paint);
    expect([withPaint.r, withPaint.g, withPaint.b]).toEqual([without.r, without.g, without.b]);
  });
});
