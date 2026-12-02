import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterDocument } from '../core/document/document';
import { hexToRgb } from '../core/geometry/colour';
import type { Vec3 } from '../core/geometry/transforms';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  ACCIDENT_CANCEL_MS,
  effectiveBrush,
  GROOVE_MIN_SPACING_MM,
  pressureStrengthFactor,
  readActiveBrush,
  ringRadii,
  SculptInput,
  stampPath,
  tiltRadiusFactor,
  type BrushSettings,
  type InputSample,
  type StrokeHost,
  type SurfaceHit,
} from './sculptInput';

const SETTINGS: BrushSettings = {
  radius: 10,
  strength: 0.6,
  softness: 0.5,
  grooveWidth: 4,
  grooveDepth: 2,
  grooveProfile: 'u',
  mirrorX: false,
  paintColour: '#3D6B82',
};

const doc = () => useDocumentStore.getState();

/** Screen x maps straight onto world x along a flat wall at y = 14, z = 14. */
function makeHost(overrides: Partial<StrokeHost> = {}): StrokeHost & { starts: number; ends: number } {
  const host = {
    starts: 0,
    ends: 0,
    raycast: (x: number, y: number): SurfaceHit | null => ({ point: [x, 14 + y * 0, 14], normal: [0, 0, 1] }),
    dragPoint: (x: number, y: number): Vec3 | null => [x, 14 + y, 14],
    onStrokeStart: () => {
      host.starts += 1;
    },
    onStrokeEnd: () => {
      host.ends += 1;
    },
    onCursor: () => undefined,
    ...overrides,
  };
  return host;
}

function sample(x: number, over: Partial<InputSample> = {}): InputSample {
  return { clientX: x, clientY: 0, pressure: 0.5, tiltX: 0, tiltY: 0, pointerType: 'mouse', ...over };
}

beforeEach(() => {
  doc().resetDocument(createStarterDocument());
  useUIStore.setState({ viewMode: '3d', compact: false, activeTool3D: 'select' });
});

describe('pressure & tilt', () => {
  it('maps pressure to a strictly clamped strength factor', () => {
    expect(pressureStrengthFactor(0)).toBeCloseTo(0.45);
    expect(pressureStrengthFactor(0.5)).toBeCloseTo(0.8);
    expect(pressureStrengthFactor(1)).toBeCloseTo(1.15);
    expect(pressureStrengthFactor(5)).toBe(1.15); // a hard press can never exceed 1.15×
    expect(pressureStrengthFactor(-3)).toBe(0.45);
  });

  it('widens the radius up to 1.3× with tilt, never below 1×', () => {
    expect(tiltRadiusFactor(0, 0)).toBe(1);
    expect(tiltRadiusFactor(45, 0)).toBeCloseTo(1.15);
    expect(tiltRadiusFactor(90, 90)).toBeCloseTo(1.3);
    expect(tiltRadiusFactor(-90, 40)).toBeLessThanOrEqual(1.3);
  });

  it('only modulates Apple Pencil contact; mice and fingers pass through', () => {
    const mouse = effectiveBrush(SETTINGS, { pointerType: 'mouse', pressure: 1, tiltX: 60, tiltY: 0 });
    expect(mouse).toEqual({ radius: 10, strength: 0.6 });
    const hover = effectiveBrush(SETTINGS, { pointerType: 'pen', pressure: 0, tiltX: 60, tiltY: 0 });
    expect(hover).toEqual({ radius: 10, strength: 0.6 });
    const pen = effectiveBrush(SETTINGS, { pointerType: 'pen', pressure: 1, tiltX: 90, tiltY: 0 });
    expect(pen.strength).toBeCloseTo(0.6 * 1.15);
    expect(pen.radius).toBeCloseTo(13);
  });
});

describe('stampPath', () => {
  it('starts with a single stamp, then spaces stamps no further apart than the spacing', () => {
    expect(stampPath(null, [1, 2, 3], 3.5, 10)).toEqual([[1, 2, 3]]);

    const path = stampPath([0, 0, 0], [20, 0, 0], 3.5, 50);
    expect(path.length).toBe(6); // ceil(20 / 3.5)
    expect(path[path.length - 1]).toEqual([20, 0, 0]);
    let prev: Vec3 = [0, 0, 0];
    for (const p of path) {
      expect(Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2])).toBeLessThanOrEqual(3.5 + 1e-9);
      prev = p;
    }
  });

  it('emits nothing for a stationary pointer and caps absurdly long jumps', () => {
    expect(stampPath([5, 5, 5], [5, 5, 5], 3, 10)).toEqual([]);
    expect(stampPath([0, 0, 0], [10_000, 0, 0], 1, 10).length).toBe(10);
  });
});

describe('hover ring radii', () => {
  it('shows strength for sculpt brushes, groove half-width, and the solid core for paint', () => {
    expect(ringRadii('pull', SETTINGS)).toEqual({ radius: 10, inner: 6 });
    expect(ringRadii('groove', SETTINGS)).toEqual({ radius: 2, inner: 0 });
    expect(ringRadii('paint', SETTINGS)).toEqual({ radius: 10, inner: 5 });
  });
});

describe('active brush resolution', () => {
  it('is null for Select / 2D context and the tool id for a live 3D brush', () => {
    expect(readActiveBrush()).toBeNull(); // Select
    useUIStore.setState({ activeTool3D: 'push' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ viewMode: '2d' });
    expect(readActiveBrush()).toBeNull();
    useUIStore.setState({ viewMode: 'split', railContext: '2d' });
    expect(readActiveBrush()).toBeNull();
    useUIStore.setState({ railContext: '3d' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ activeTool3D: 'move' });
    expect(readActiveBrush()).toBeNull();
  });
});

describe('SculptInput strokes', () => {
  it('Pull drag = ONE undo entry labelled "Pull Clay", with densely spaced stamps', () => {
    const host = makeHost();
    const input = new SculptInput(host, () => SETTINGS);
    const seq = doc().meshPatchSeq;

    expect(input.begin('pull', sample(0))).toBe(true);
    expect(doc().history.previewBase).not.toBeNull();
    input.move([sample(10), sample(20), sample(30)]);
    expect(input.active).toBe(true);

    // 30 mm of travel at <= 3.5 mm spacing: at least 9 stamps beyond the first.
    expect(doc().meshPatchSeq - seq).toBeGreaterThanOrEqual(9);
    expect(doc().history.past.length).toBe(0);

    input.end();
    const s = doc();
    expect(s.history.past.length).toBe(1);
    expect(s.history.past[0]?.label).toBe('Pull Clay');
    expect(s.history.present.sculptField.bricks.size).toBeGreaterThan(0);
    expect([host.starts, host.ends]).toEqual([1, 1]);
    expect(input.active).toBe(false);
  });

  it('a miss starts nothing (the caller orbits instead)', () => {
    const host = makeHost({ raycast: () => null });
    const input = new SculptInput(host, () => SETTINGS);
    expect(input.begin('pull', sample(0))).toBe(false);
    expect(doc().history.previewBase).toBeNull();
    expect(host.starts).toBe(0);
  });

  it('cancel rolls the whole stroke back in O(1) and still ends the interactive remesh', () => {
    const before = doc().history.present;
    const host = makeHost();
    const input = new SculptInput(host, () => SETTINGS);
    input.begin('push', sample(0), 1000);
    input.move([sample(8), sample(16)]);
    expect(doc().history.present).not.toBe(before);

    input.cancel();
    expect(doc().history.present).toBe(before);
    expect(doc().history.past.length).toBe(0);
    expect(host.ends).toBe(1);
    expect(input.active).toBe(false);
  });

  it('records when and with what a stroke began (for the 120 ms accident rule)', () => {
    const input = new SculptInput(makeHost(), () => SETTINGS);
    input.begin('smooth', sample(0, { pointerType: 'touch' }), 4242);
    expect(input.startedAt).toBe(4242);
    expect(input.startedWith).toBe('touch');
    expect(ACCIDENT_CANCEL_MS).toBe(120);
    input.cancel();
  });

  it('slides off the clay and back without losing the stroke', () => {
    let onClay = true;
    const host = makeHost({
      raycast: (x) => (onClay ? { point: [x, 14, 14], normal: [0, 0, 1] } : null),
    });
    const input = new SculptInput(host, () => SETTINGS);
    input.begin('pull', sample(0));
    onClay = false;
    input.move([sample(10)]);
    onClay = true;
    input.move([sample(20)]);
    input.end();
    expect(doc().history.past.length).toBe(1);
  });

  it('Grab drags clay along the camera plane using the previous and next points', () => {
    const input = new SculptInput(makeHost(), () => SETTINGS);
    const seq = doc().meshPatchSeq;
    input.begin('grab', sample(0));
    expect(doc().meshPatchSeq).toBe(seq); // pointer-down alone moves nothing
    input.move([sample(4), sample(8), sample(12)]);
    input.end();
    expect(doc().history.past[0]?.label).toBe('Grab Clay');
    expect(doc().history.present.sculptField.bricks.size).toBeGreaterThan(0);
  });

  it('Groove records points at least 1.2 mm apart as ONE live stroke record', () => {
    const input = new SculptInput(makeHost(), () => SETTINGS);
    input.begin('groove', sample(0));
    const xs = Array.from({ length: 41 }, (_, i) => i * 0.5); // 0.5 mm raw spacing
    input.move(xs.map((x) => sample(x)));
    input.end();

    const grooves = doc().history.present.sculptField.grooves;
    expect(grooves.length).toBe(1);
    const g = grooves[0];
    expect(g?.width).toBe(4);
    expect(g?.depth).toBe(2);
    expect(g?.profile).toBe('u');
    const pts = g?.points ?? [];
    expect(pts.length).toBeGreaterThan(5);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as Vec3;
      const b = pts[i] as Vec3;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThanOrEqual(GROOVE_MIN_SPACING_MM - 1e-9);
    }
    expect(doc().history.past[0]?.label).toBe('Groove');
  });

  it('Paint stores a non-destructive colour stroke in sRGB with 0.9 opacity and Mirror X', () => {
    const input = new SculptInput(makeHost(), () => ({ ...SETTINGS, mirrorX: true }));
    input.begin('paint', sample(0));
    input.move([sample(10), sample(20)]);
    input.end();

    const strokes = doc().history.present.paintField.strokes;
    expect(strokes.length).toBe(1);
    const s = strokes[0];
    expect(s?.opacity).toBe(0.9);
    expect(s?.mirrorX).toBe(true);
    expect(s?.softness).toBe(0.5);
    expect(s?.radius).toBe(10);
    expect(s?.colour).toEqual(hexToRgb('#3D6B82'));
    expect(doc().history.past[0]?.label).toBe('Paint');
    // The clay shape itself was never touched
    expect(doc().history.present.sculptField.bricks.size).toBe(0);
  });

  it('Pencil pressure scales stamps by the clamped factor (a hard press is never > 1.15x)', () => {
    const centreDepth = (pressure: number): number => {
      doc().resetDocument(createStarterDocument());
      const input = new SculptInput(makeHost(), () => SETTINGS);
      input.begin('pull', sample(0, { pointerType: 'pen', pressure }));
      input.end();
      let min = 0;
      for (const b of doc().history.present.sculptField.bricks.values()) for (const v of b) min = Math.min(min, v);
      return Math.abs(min);
    };
    const hard = centreDepth(1);
    const slam = centreDepth(50); // wildly over-range pressure value
    const light = centreDepth(0.05);
    expect(hard).toBeGreaterThan(0);
    expect(slam).toBeCloseTo(hard, 6); // clamped
    expect(light / hard).toBeCloseTo((0.45 + 0.7 * 0.05) / 1.15, 2);
  });
});