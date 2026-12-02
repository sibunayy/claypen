import { describe, expect, it } from 'vitest';
import { createStarterDocument, setSculptField } from '../document/document';
import {
  beginPreview,
  commitPreview,
  createHistory,
  undo,
  updatePreview,
} from '../history/history';
import { evaluateDistance } from './evaluate';
import {
  addOrUpdateGroove,
  applyGrabStamp,
  applyPullStamp,
  applyPushStamp,
  applySmoothStamp,
  computeSculptBounds,
  deserializeSculptField,
  EMPTY_SCULPT_FIELD,
  MAX_SCULPT_DISPLACEMENT,
  sampleSculptField,
  SCULPT_BRICK_SIZE,
  serializeSculptField,
  type GrooveStroke,
  type SculptFieldData,
} from './sculptField';
import { DEFAULT_SCENE } from './types';

const S = (field: SculptFieldData, x: number, y: number, z: number): number =>
  sampleSculptField(field, x, y, z);

function pull(field: SculptFieldData, x: number, y: number, z: number, r = 10, k = 0.5, mirror = false): SculptFieldData {
  return applyPullStamp(field, [x, y, z], r, k, mirror).field;
}

function groove(overrides: Partial<GrooveStroke> = {}): GrooveStroke {
  return {
    id: 'g1',
    points: [
      [-10, 0, 0],
      [10, 0, 0],
    ],
    width: 6,
    depth: 3,
    profile: 'v',
    mirrorX: false,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] }, // recomputed by addOrUpdateGroove
    ...overrides,
  };
}

function allValues(field: SculptFieldData): number[] {
  const out: number[] = [];
  for (const brick of field.bricks.values()) for (const v of brick) out.push(v);
  return out;
}

describe('sculpt field basics', () => {
  it('uses 8³ bricks and an empty field samples to exactly 0 (fast exit)', () => {
    expect(SCULPT_BRICK_SIZE).toBe(8);
    expect(S(EMPTY_SCULPT_FIELD, 1, 2, 3)).toBe(0);
    expect(EMPTY_SCULPT_FIELD.bricks.size).toBe(0);
    expect(EMPTY_SCULPT_FIELD.grooves.length).toBe(0);
  });

  it('Pull inflates (SDF more negative) with a quartic falloff peaking at the centre', () => {
    const f = pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 10, 0.5);
    // strength × radius × 0.28 = 1.4 mm at the lattice-aligned centre
    expect(S(f, 0, 10, 0)).toBeCloseTo(-1.4, 5);
    expect(S(f, 4, 10, 0)).toBeLessThan(0);
    expect(S(f, 4, 10, 0)).toBeGreaterThan(S(f, 0, 10, 0));
    expect(S(f, 0, 10, 11)).toBe(0); // outside the brush radius
    expect(S(f, 200, 10, 0)).toBe(0); // far away: missing bricks read as 0

    const scene = DEFAULT_SCENE;
    const base = evaluateDistance(scene, 0, 14, 0);
    const sculpted = evaluateDistance(scene, 0, 14, 0, pull(EMPTY_SCULPT_FIELD, 0, 14, 0, 10, 1));
    expect(sculpted).toBeLessThan(base);
  });

  it('Push carves (SDF more positive)', () => {
    const f = applyPushStamp(EMPTY_SCULPT_FIELD, [0, 10, 0], 10, 0.5, false).field;
    expect(S(f, 0, 10, 0)).toBeCloseTo(1.4, 5);
    const base = evaluateDistance(DEFAULT_SCENE, 0, 14, 0);
    expect(evaluateDistance(DEFAULT_SCENE, 0, 14, 0, applyPushStamp(EMPTY_SCULPT_FIELD, [0, 14, 0], 10, 1, false).field)).toBeGreaterThan(base);
  });

  it('Pull then Push cancels out and prunes the emptied bricks (field returns to empty)', () => {
    const pulled = pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 8, 0.6);
    const back = applyPushStamp(pulled, [0, 10, 0], 8, 0.6, false).field;
    expect(back.bricks.size).toBe(0);
    expect(computeSculptBounds(back)).toBeNull();
  });

  it('trilinear sampling is continuous across brick boundaries', () => {
    // Brick boundary between lattice nodes 7 and 8 sits at x = 14..16 mm (voxel 2 mm).
    const f = pull(EMPTY_SCULPT_FIELD, 14, 0, 0, 12, 1);
    let prev = S(f, 13, 0, 0);
    for (let x = 13.05; x <= 17; x += 0.05) {
      const cur = S(f, x, 0, 0);
      expect(Math.abs(cur - prev)).toBeLessThan(0.25);
      prev = cur;
    }
  });
});

describe('sculpt brushes', () => {
  it('Smooth relaxes a peak: lower peak and lower variance over the brush region', () => {
    const peak = pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 6, 1);
    const smoothed = applySmoothStamp(applySmoothStamp(peak, [0, 10, 0], 10, 1, false).field, [0, 10, 0], 10, 1, false).field;

    const variance = (f: SculptFieldData): number => {
      const vals: number[] = [];
      for (let x = -10; x <= 10; x += 2) {
        for (let y = 0; y <= 20; y += 2) {
          for (let z = -10; z <= 10; z += 2) vals.push(S(f, x, y, z));
        }
      }
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      return vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
    };

    expect(Math.abs(S(smoothed, 0, 10, 0))).toBeLessThan(Math.abs(S(peak, 0, 10, 0)));
    expect(variance(smoothed)).toBeLessThan(variance(peak));
  });

  it('Smooth on an untouched field changes nothing and allocates nothing', () => {
    const r = applySmoothStamp(EMPTY_SCULPT_FIELD, [0, 0, 0], 8, 1, false);
    expect(r.field).toBe(EMPTY_SCULPT_FIELD);
  });

  it('Grab shifts clay directionally: grows ahead of the drag, recedes behind it', () => {
    const f = applyGrabStamp(EMPTY_SCULPT_FIELD, [0, 10, 0], [6, 10, 0], 12, 1, false).field;
    expect(S(f, 4, 10, 0)).toBeLessThan(0); // ahead (+X): inflated
    expect(S(f, -4, 10, 0)).toBeGreaterThan(0); // behind (-X): carved
    expect(Math.abs(S(f, 0, 10, 0))).toBeLessThan(1e-6); // dipole is odd about the centre
    expect(S(f, 0, 25, 0)).toBe(0);
  });

  it('Grab caps its step so a huge drag stays bounded and finite', () => {
    const short = applyGrabStamp(EMPTY_SCULPT_FIELD, [0, 10, 0], [9, 10, 0], 12, 1, false).field;
    const huge = applyGrabStamp(EMPTY_SCULPT_FIELD, [0, 10, 0], [5000, 10, 0], 12, 1, false).field;
    for (const v of allValues(huge)) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(MAX_SCULPT_DISPLACEMENT);
    }
    // Step is capped at 0.75 × radius = 9 mm, so a 5 m drag does no more than a 9 mm one.
    expect(S(huge, 4, 10, 0)).toBeCloseTo(S(short, 4, 10, 0), 5);
  });

  it('Grab mirrors both endpoints across X = 0', () => {
    const f = applyGrabStamp(EMPTY_SCULPT_FIELD, [10, 10, 0], [16, 10, 0], 10, 1, true).field;
    expect(S(f, 13, 10, 0)).toBeLessThan(0);
    expect(S(f, -13, 10, 0)).toBeCloseTo(S(f, 13, 10, 0), 6);
    expect(S(f, -7, 10, 0)).toBeCloseTo(S(f, 7, 10, 0), 6);
  });

  it('MAX_SCULPT_DISPLACEMENT clamp holds under extreme strength and repeats', () => {
    let f: SculptFieldData = EMPTY_SCULPT_FIELD;
    for (let i = 0; i < 60; i++) f = applyPullStamp(f, [0, 10, 0], 28, 50, false).field;
    const vals = allValues(f);
    expect(Math.min(...vals)).toBe(-MAX_SCULPT_DISPLACEMENT);
    for (const v of vals) expect(Math.abs(v)).toBeLessThanOrEqual(MAX_SCULPT_DISPLACEMENT);

    let g: SculptFieldData = EMPTY_SCULPT_FIELD;
    for (let i = 0; i < 60; i++) g = applyPushStamp(g, [0, 10, 0], 28, 50, false).field;
    expect(Math.max(...allValues(g))).toBe(MAX_SCULPT_DISPLACEMENT);
  });

  it('ignores degenerate / non-finite brushes without touching the field', () => {
    for (const [r, k] of [[0, 1], [-3, 1], [8, 0], [Number.NaN, 1], [8, Number.NaN]] as const) {
      expect(applyPullStamp(EMPTY_SCULPT_FIELD, [0, 0, 0], r, k, false).field).toBe(EMPTY_SCULPT_FIELD);
    }
  });

  it('mirrorX produces an exactly symmetric field; an on-axis stamp does not double up', () => {
    const f = pull(EMPTY_SCULPT_FIELD, 12, 10, 3, 9, 0.7, true);
    for (const [x, y, z] of [[12, 10, 3], [9, 11, 1], [15, 8, 5], [6, 10, 3]] as const) {
      expect(S(f, -x, y, z)).toBeCloseTo(S(f, x, y, z), 6);
    }
    const onAxisMirror = pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 8, 0.5, true);
    const onAxisPlain = pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 8, 0.5, false);
    expect(S(onAxisMirror, 0, 10, 0)).toBeCloseTo(S(onAxisPlain, 0, 10, 0), 8);
    // Overlapping mirrored spheres use the larger falloff (no double-strength near the axis).
    const nearAxis = pull(EMPTY_SCULPT_FIELD, 2, 10, 0, 10, 0.5, true);
    expect(S(nearAxis, 0, 10, 0)).toBeGreaterThan(-0.5 * 10 * 0.28 - 1e-9);
  });
});

describe('grooves', () => {
  it('V profile is a crisp crease; U profile is a rounder channel', () => {
    const v = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ profile: 'v' })).field;
    const u = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ profile: 'u' })).field;

    expect(S(v, 0, 0, 0)).toBeCloseTo(3, 6);
    expect(S(u, 0, 0, 0)).toBeCloseTo(3, 6);
    // t = d / halfWidth = 0.75 / 3 = 0.25
    expect(S(v, 0, 0.75, 0)).toBeCloseTo(3 * 0.75, 6);
    expect(S(u, 0, 0.75, 0)).toBeCloseTo(3 * 0.5 * (1 + Math.cos(Math.PI * 0.25)), 6);
    expect(S(u, 0, 0.75, 0)).toBeGreaterThan(S(v, 0, 0.75, 0));
    // Width: nothing beyond the half-width, along the whole polyline
    expect(S(v, 0, 3.01, 0)).toBe(0);
    expect(S(u, 0, 0, 3.01)).toBe(0);
    expect(S(v, 5, 0, 1)).toBeGreaterThan(0);
    // End caps are rounded off at the polyline tips
    expect(S(v, 13.5, 0, 0)).toBe(0);
  });

  it('carves the SDF (positive delta) and widens with the width parameter', () => {
    const narrow = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ width: 2 })).field;
    const wide = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ width: 8 })).field;
    expect(S(narrow, 0, 2, 0)).toBe(0);
    expect(S(wide, 0, 2, 0)).toBeGreaterThan(0);
    expect(evaluateDistance(DEFAULT_SCENE, 0, 25, 14, wide)).toBeGreaterThanOrEqual(
      evaluateDistance(DEFAULT_SCENE, 0, 25, 14),
    );
  });

  it('mirrorX carves the reflected side only when enabled', () => {
    const stroke = groove({ points: [[10, 0, 0], [20, 0, 0]], mirrorX: true });
    const mirrored = addOrUpdateGroove(EMPTY_SCULPT_FIELD, stroke).field;
    const plain = addOrUpdateGroove(EMPTY_SCULPT_FIELD, { ...stroke, mirrorX: false }).field;

    expect(S(mirrored, 15, 0, 0)).toBeCloseTo(3, 6);
    expect(S(mirrored, -15, 0, 0)).toBeCloseTo(3, 6);
    expect(S(plain, -15, 0, 0)).toBe(0);
    // mirrored bounds cover both halves
    const b = mirrored.grooves[0]?.bounds;
    expect(b?.min[0]).toBeLessThanOrEqual(-20);
    expect(b?.max[0]).toBeGreaterThanOrEqual(20);
  });

  it('overlapping grooves combine with max (no double carving)', () => {
    const a = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ id: 'a' })).field;
    const both = addOrUpdateGroove(a, groove({ id: 'b' })).field;
    expect(both.grooves.length).toBe(2);
    expect(S(both, 0, 0, 0)).toBeCloseTo(3, 6);
    expect(S(both, 0, 1, 0)).toBeCloseTo(S(a, 0, 1, 0), 8);
  });

  it('replaces a groove with the same id in place and reports old + new dirty bounds', () => {
    const first = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove());
    const moved = addOrUpdateGroove(first.field, groove({ points: [[-10, 20, 0], [10, 20, 0]] }));
    expect(moved.field.grooves.length).toBe(1);
    expect(S(moved.field, 0, 0, 0)).toBe(0);
    expect(S(moved.field, 0, 20, 0)).toBeCloseTo(3, 6);
    // dirty region spans where the groove used to be AND where it is now
    expect(moved.dirtyBounds.min[1]).toBeLessThanOrEqual(-3);
    expect(moved.dirtyBounds.max[1]).toBeGreaterThanOrEqual(23);
    // bricks map is shared by reference (no copy for a groove-only edit)
    expect(moved.field.bricks).toBe(first.field.bricks);
  });

  it('handles a single-point groove (a dimple)', () => {
    const dimple = addOrUpdateGroove(EMPTY_SCULPT_FIELD, groove({ points: [[0, 0, 0]], width: 4, depth: 2 })).field;
    expect(S(dimple, 0, 0, 0)).toBeCloseTo(2, 6);
    expect(S(dimple, 2.5, 0, 0)).toBe(0);
  });
});

describe('structural sharing & undo', () => {
  it('untouched bricks keep the identical Float32Array reference across stamps', () => {
    const a = pull(EMPTY_SCULPT_FIELD, 0, 0, 0, 6, 0.6);
    const ab = pull(a, 40, 0, 0, 6, 0.6);
    const before = new Map(ab.bricks);

    const next = applyPullStamp(ab, [40, 0, 0], 6, 0.6, false).field;
    expect(next).not.toBe(ab);
    expect(next.bricks).not.toBe(ab.bricks);

    let shared = 0;
    let cloned = 0;
    for (const [key, brick] of before) {
      const nb = next.bricks.get(key);
      if (nb === brick) shared += 1;
      else cloned += 1;
    }
    expect(shared).toBeGreaterThan(0);
    expect(cloned).toBeGreaterThan(0);
    // Every brick near the ORIGIN is untouched by a stamp 40 mm away.
    for (const [key, brick] of a.bricks) expect(next.bricks.get(key)).toBe(brick);
    // The source field is never mutated (still a valid undo target).
    for (const [key, brick] of before) expect(ab.bricks.get(key)).toBe(brick);
    const snapshot = serializeSculptField(ab);
    applyPullStamp(ab, [40, 0, 0], 6, 0.6, false);
    expect(serializeSculptField(ab).bricks.map((b) => Array.from(b.data))).toEqual(
      snapshot.bricks.map((b) => Array.from(b.data)),
    );
  });

  it('one continuous stroke is ONE undo entry; undo restores the exact pre-stroke field reference', () => {
    const doc = createStarterDocument();
    let h = createHistory(doc);
    h = beginPreview(h);
    for (let i = 0; i < 8; i++) {
      const d = h.present;
      const r = applyPullStamp(d.sculptField, [i * 3, 14, 20], 6, 0.5, false);
      h = updatePreview(h, setSculptField(d, r.field));
    }
    h = commitPreview(h, 'Sculpt');
    expect(h.past.length).toBe(1);
    expect(h.present.sculptField.bricks.size).toBeGreaterThan(0);
    // untouched document parts are shared, not cloned
    expect(h.present.parts).toBe(doc.parts);

    const undone = undo(h).state;
    expect(undone.present.sculptField).toBe(doc.sculptField);
    expect(undone.present.sculptField.bricks.size).toBe(0);
  });
});

describe('bounds & serialization', () => {
  it('computeSculptBounds is null when empty and tracks pulled clay (plus grooves)', () => {
    expect(computeSculptBounds(EMPTY_SCULPT_FIELD)).toBeNull();
    const f = pull(EMPTY_SCULPT_FIELD, 30, 10, 0, 8, 1);
    const b = computeSculptBounds(f);
    expect(b).not.toBeNull();
    if (!b) return;
    expect(b.max[0]).toBeGreaterThanOrEqual(30 + 8 - 2);
    expect(b.min[0]).toBeLessThanOrEqual(30 - 8 + 2);
    expect(b.max[0]).toBeLessThan(30 + 8 + 4); // tight, not whole-brick padded
    const withGroove = addOrUpdateGroove(f, groove({ points: [[-30, 0, 0], [-25, 0, 0]] })).field;
    const bg = computeSculptBounds(withGroove);
    expect(bg?.min[0]).toBeLessThanOrEqual(-33);
    expect(bg?.max[0]).toBeGreaterThanOrEqual(b.max[0]);
  });

  it('round-trips through the worker form; default copy never aliases main-thread bricks', () => {
    const f = addOrUpdateGroove(pull(EMPTY_SCULPT_FIELD, 0, 10, 0, 9, 0.8), groove()).field;
    const copy = serializeSculptField(f);
    for (const b of copy.bricks) expect(b.data).not.toBe(f.bricks.get(b.key));

    // Transferring the COPY neuters only the copy
    const buffers = copy.bricks.map((b) => b.data.buffer);
    structuredClone(copy, { transfer: buffers });
    for (const b of f.bricks.values()) expect(b.byteLength).toBeGreaterThan(0);

    const restored = deserializeSculptField(serializeSculptField(f));
    for (const [x, y, z] of [[0, 10, 0], [3, 8, 2], [0, 0, 0], [9, 10, 0]] as const) {
      expect(S(restored, x, y, z)).toBeCloseTo(S(f, x, y, z), 8);
    }

    const alias = serializeSculptField(f, { copy: false });
    for (const b of alias.bricks) expect(b.data).toBe(f.bricks.get(b.key));
  });
});
