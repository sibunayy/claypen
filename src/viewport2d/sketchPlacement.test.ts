import { describe, expect, it } from 'vitest';
import { addPart, createEmptyDocument, createStarterDocument } from '../core/document/document';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { isValidContour } from '../core/geometry/polygonCleanup';
import type { Vec2 } from '../core/geometry/transforms';
import { evaluateDistance } from '../core/sdf/evaluate';
import { DEFAULT_TOOL_OPTIONS } from '../store/documentStore';
import {
  freehandFromStroke,
  limbFromStroke,
  placeEyes,
  placeShape,
  placeSmile,
  snapToSymmetry,
} from './sketchPlacement';

const opts = DEFAULT_TOOL_OPTIONS;

describe('shape placement', () => {
  it('a tap places the default size at the tap point; a drag sizes it', () => {
    const doc = createEmptyDocument();
    const tap = placeShape(doc, [12, 40], null, { ...opts, shapeKind: 'star' });
    expect(tap.shape).toBe('star');
    expect(tap.transform.position).toEqual([12, 40, 0]);
    expect(tap.params.radius).toBe(14);
    const dragged = placeShape(doc, [12, 40], [12 + 30, 40], { ...opts, shapeKind: 'star' });
    expect(dragged.params.radius).toBe(30);
    expect(placeShape(doc, [0, 0], [200, 0], opts).params.radius).toBeLessThanOrEqual(48);
    expect(placeShape(doc, [0, 0], [0.1, 0], opts).params.radius).toBeGreaterThanOrEqual(4);
  });

  it('uses the tool options (star points, colour) and gives unique ids and names', () => {
    let doc = createEmptyDocument();
    const a = placeShape(doc, [0, 0], null, { ...opts, shapeKind: 'star', starPoints: 8, activeColour: [0.1, 0.2, 0.3] });
    expect(a.params.points).toBe(8);
    expect(a.colour).toEqual([0.1, 0.2, 0.3]);
    doc = addPart(doc, a);
    const b = placeShape(doc, [5, 5], null, { ...opts, shapeKind: 'star' });
    expect(b.id).not.toBe(a.id);
    expect(b.name).toBe('Star 2');
  });
});

describe('eyes and smile hug the body', () => {
  const doc = createStarterDocument();
  const scene = documentToSceneParts(doc);

  it('snaps to the symmetry axis and sits on the front surface', () => {
    expect(snapToSymmetry(2.5)).toBe(0);
    expect(snapToSymmetry(5)).toBe(5);
    const eyes = placeEyes(doc, scene, [1.8, 14], null, opts);
    expect(eyes.transform.position[0]).toBe(0);
    expect(eyes.transform.position[2]).toBeGreaterThan(12); // front of the clay body, not z = 0
    const withEyes = documentToSceneParts(addPart(doc, eyes));
    expect(evaluateDistance(withEyes, opts.eyeSpacing / 2, 14, eyes.transform.position[2])).toBeLessThan(0);
  });

  it('dragging sets the spacing; off-body placement falls back to z = 0', () => {
    const wide = placeEyes(doc, scene, [0, 14], [20, 14], opts);
    expect(wide.params.eyeSpacing).toBe(40);
    const off = placeEyes(doc, scene, [0, 90], null, opts);
    expect(off.transform.position[2]).toBe(0);
  });

  it('smile: tap = default width; drag = start→end with a downward bow; ends ride the surface', () => {
    const tap = placeSmile(doc, scene, [0, 10], null, opts);
    expect(tap.shape).toBe('smile');
    expect(tap.operation).toBe('subtract'); // carved groove by default
    expect(tap.params.smileStart?.[0]).toBe(-9);
    expect(tap.params.smileEnd?.[0]).toBe(9);
    expect(tap.params.smileStart?.[2]).toBeGreaterThan(10);

    const drag = placeSmile(doc, scene, [-12, 12], [12, 12], { ...opts, smileMode: 'ribbon' });
    expect(drag.operation).toBe('add');
    expect(drag.params.smileControl?.[1]).toBeLessThan(12); // bows below the chord
    expect(drag.params.smileStart?.[0]).toBe(-12);
    expect(drag.params.smileEnd?.[0]).toBe(12);
    // right-to-left drags still bow downward
    const rtl = placeSmile(doc, scene, [12, 12], [-12, 12], opts);
    expect(rtl.params.smileControl?.[1]).toBeLessThan(12);
  });
});

describe('stroke tools', () => {
  const doc = createEmptyDocument();
  const circle: Vec2[] = Array.from({ length: 80 }, (_, i): Vec2 => {
    const a = (i / 80) * Math.PI * 2 * 0.98;
    return [30 + Math.cos(a) * 12, 70 + Math.sin(a) * 12];
  });

  it('a loop becomes a valid freehand part centred on its own origin', () => {
    const part = freehandFromStroke(doc, circle, opts);
    expect(part).not.toBeNull();
    if (!part) return;
    expect(part.shape).toBe('freehand');
    expect(part.transform.position[0]).toBeCloseTo(30, 0);
    expect(part.transform.position[1]).toBeCloseTo(70, 0);
    const contour = (part.params.contour ?? []).map((c): Vec2 => [c[0], c[1]]);
    expect(isValidContour(contour)).toBe(true);
    const xs = contour.map((c) => c[0]);
    expect(Math.abs(Math.max(...xs) + Math.min(...xs))).toBeLessThan(1);
  });

  it('tiny strokes are ignored', () => {
    expect(freehandFromStroke(doc, [[0, 0], [1, 1], [2, 0]], opts)).toBeNull();
    expect(limbFromStroke(doc, [[0, 0], [3, 3]], opts)).toBeNull();
  });

  it('a stroke becomes a tapered limb using the tool thicknesses', () => {
    const raw: Vec2[] = Array.from({ length: 20 }, (_, i): Vec2 => [i * 2, 50 + i]);
    const limb = limbFromStroke(doc, raw, { ...opts, limbStartThickness: 12, limbEndThickness: 3 });
    expect(limb?.shape).toBe('limb');
    expect(limb?.params.startThickness).toBe(12);
    expect(limb?.params.endThickness).toBe(3);
    expect((limb?.params.spine ?? []).length).toBeGreaterThan(5);
    expect(limb?.transform.position[0]).toBeCloseTo(19, 0);
  });
});
