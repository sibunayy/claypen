import { describe, expect, it } from 'vitest';
import { toLocalPoint, type LocalPoint } from '../sdf/ops';
import type { PartTransform } from '../sdf/types';
import { buildFreehandContour, buildLimbSpine } from './freehand';
import { traceIsoContours } from './isoContour';
import {
  cleanupContour,
  ensureCounterClockwise,
  isSimplePolygon,
  isValidContour,
} from './polygonCleanup';
import { pointInPolygon, segmentIntersection, signedArea } from './polygonMath';
import {
  catmullRom2D,
  closeStroke,
  pathLength,
  resampleUniform2D,
  shouldAutoClose,
  simplifyDouglasPeucker,
} from './spline';
import {
  composeInverseTransformMatrix,
  composeTransformMatrix,
  inverseTransformPoint,
  mat3Mul,
  mat3Transpose,
  mat4TransformPoint,
  rotationMatrixZYX,
  transformPoint,
  type Vec2,
  type Vec3,
} from './transforms';

function expectValidCcw(contour: readonly Vec2[], minArea: number = 1): void {
  expect(contour.length).toBeGreaterThanOrEqual(3);
  expect(isValidContour(contour, minArea)).toBe(true);
  expect(isSimplePolygon(contour)).toBe(true);
  expect(signedArea(contour)).toBeGreaterThan(0);
}

describe('polygon self-intersection cleanup', () => {
  it('untangles a figure-8 bow-tie into its larger simple lobe', () => {
    const bowTie: Vec2[] = [
      [0, 0],
      [40, 22],
      [34, 0],
      [0, 26],
    ];
    const hit = segmentIntersection(bowTie[0] as Vec2, bowTie[1] as Vec2, bowTie[2] as Vec2, bowTie[3] as Vec2);
    expect(hit).not.toBeNull();
    const x: Vec2 = [hit?.x ?? 0, hit?.y ?? 0];
    const lobeA = Math.abs(signedArea([x, bowTie[1] as Vec2, bowTie[2] as Vec2]));
    const lobeB = Math.abs(signedArea([bowTie[0] as Vec2, x, bowTie[3] as Vec2]));

    const res = cleanupContour(bowTie);
    expectValidCcw(res.contour);
    expect(res.splits).toBe(1);
    expect(res.fallback).toBe('none');
    expect(res.area).toBeCloseTo(Math.max(lobeA, lobeB), 6);
    expect(res.discardedLoops).toBe(1);
  });

  it('is deterministic: same input always yields the same contour', () => {
    const bowTie: Vec2[] = [
      [0, 0],
      [30, 30],
      [30, 0],
      [0, 30],
    ];
    const a = cleanupContour(bowTie).contour;
    const b = cleanupContour(bowTie.slice()).contour;
    expect(a).toEqual(b);
    expectValidCcw(a);
  });

  it('removes a loop-back curl and keeps the big outer loop', () => {
    const withCurl: Vec2[] = [
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
      [-5, 20],
      [6, -6],
    ];
    const res = cleanupContour(withCurl);
    expectValidCcw(res.contour);
    expect(res.area).toBeGreaterThan(1300);
    expect(pointInPolygon(20, 20, res.contour)).toBe(true);
    // The curl lobe below the bottom edge was discarded.
    expect(pointInPolygon(5, -3, res.contour)).toBe(false);
    expect(res.splits).toBeGreaterThanOrEqual(1);
  });

  it('removes zero-width spikes and collinear vertices', () => {
    const spiky: Vec2[] = [
      [0, 0],
      [20, 0],
      [20, -30],
      [20, 0.0001],
      [40, 0],
      [40, 40],
      [0, 40],
    ];
    const res = cleanupContour(spiky);
    expectValidCcw(res.contour);
    expect(res.contour).toHaveLength(4);
    expect(res.area).toBeCloseTo(1600, 6);
    for (const p of res.contour) expect(p[1]).toBeGreaterThanOrEqual(-1e-6);
  });

  it('merges near-coincident duplicate vertices', () => {
    const dup: Vec2[] = [
      [0, 0],
      [0.01, 0],
      [30, 0],
      [30, 0.02],
      [30, 30],
      [0, 30],
      [0, 30.01],
    ];
    const res = cleanupContour(dup);
    expectValidCcw(res.contour);
    expect(res.contour).toHaveLength(4);
  });

  it('normalises clockwise winding to counter-clockwise', () => {
    const cw: Vec2[] = [
      [0, 0],
      [0, 20],
      [30, 20],
      [30, 0],
    ];
    expect(signedArea(cw)).toBeLessThan(0);
    const res = cleanupContour(cw);
    expectValidCcw(res.contour);
    expect(res.area).toBeCloseTo(600, 6);
    expect(signedArea(ensureCounterClockwise(cw))).toBeCloseTo(600, 6);
  });

  it('always returns a valid polygon, even for degenerate input', () => {
    const line: Vec2[] = [
      [0, 0],
      [10, 0],
      [20, 0],
      [30, 0],
    ];
    const lineRes = cleanupContour(line);
    expectValidCcw(lineRes.contour);
    expect(lineRes.fallback).toBe('stadium');

    const dot = cleanupContour([[5, 5]]);
    expectValidCcw(dot.contour);
    expect(dot.fallback).toBe('stadium');

    const nan = cleanupContour([
      [Number.NaN, 0],
      [1, Number.POSITIVE_INFINITY],
    ]);
    expectValidCcw(nan.contour);
  });

  it('caps vertex count without introducing crossings', () => {
    const many: Vec2[] = Array.from({ length: 600 }, (_, i): Vec2 => {
      const a = (i / 600) * Math.PI * 2;
      return [Math.cos(a) * 30, Math.sin(a) * 30];
    });
    const res = cleanupContour(many, { maxVertices: 80 });
    expectValidCcw(res.contour);
    expect(res.contour.length).toBeLessThanOrEqual(120);
    expect(res.area).toBeGreaterThan(Math.PI * 30 * 30 * 0.97);
  });

  it('leaves an already-clean polygon untouched', () => {
    const square: Vec2[] = [
      [0, 0],
      [30, 0],
      [30, 30],
      [0, 30],
    ];
    const res = cleanupContour(square);
    expect(res.changed).toBe(false);
    expect(res.contour).toEqual(square);
  });
});

describe('spline & stroke pipeline', () => {
  it('Douglas-Peucker collapses a noisy straight line to its endpoints', () => {
    const noisy: Vec2[] = Array.from({ length: 50 }, (_, i): Vec2 => [i, Math.sin(i) * 0.02]);
    const out = simplifyDouglasPeucker(noisy, 0.1);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(noisy[0]);
    expect(out[1]).toEqual(noisy[49]);
  });

  it('Douglas-Peucker keeps corners', () => {
    const corner: Vec2[] = [
      [0, 0],
      [10, 0],
      [20, 0],
      [20, 10],
      [20, 20],
    ];
    expect(simplifyDouglasPeucker(corner, 0.1)).toHaveLength(3);
  });

  it('centripetal Catmull-Rom passes through its control points', () => {
    const pts: Vec2[] = [
      [0, 0],
      [10, 8],
      [22, 2],
      [30, 12],
    ];
    const curve = catmullRom2D(pts, 8, false);
    for (const p of pts) {
      const near = curve.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6);
      expect(near).toBe(true);
    }
  });

  it('resamples uniformly by arc length', () => {
    const pts: Vec2[] = [
      [0, 0],
      [30, 0],
      [30, 10],
    ];
    const out = resampleUniform2D(pts, 9, false);
    expect(out).toHaveLength(9);
    const step = pathLength(pts) / 8;
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1] as Vec2;
      const b = out[i] as Vec2;
      // Corner cuts shorten at most one chord; all others equal the arc step.
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThanOrEqual(step + 1e-9);
    }
    expect(out[0]).toEqual([0, 0]);
    expect(out[8]).toEqual([30, 10]);
  });

  it('auto-close triggers near the start or when forced', () => {
    const circleArc: Vec2[] = Array.from({ length: 40 }, (_, i): Vec2 => {
      const a = (i / 40) * Math.PI * 2 * 0.97;
      return [Math.cos(a) * 20, Math.sin(a) * 20];
    });
    expect(shouldAutoClose(circleArc, { thresholdMm: 8 })).toBe(true);
    const open: Vec2[] = Array.from({ length: 40 }, (_, i): Vec2 => [i * 2, Math.sin(i / 5) * 4]);
    expect(shouldAutoClose(open, { thresholdMm: 8 })).toBe(false);
    expect(shouldAutoClose(open, { thresholdMm: 8, force: true })).toBe(true);
    expect(shouldAutoClose([[0, 0], [1, 1]], { thresholdMm: 8, force: true })).toBe(false);
    expect(closeStroke([[0, 0], [5, 5], [0, 0]])).toHaveLength(2);
  });

  it('turns a messy, nearly-closed hand-drawn blob into a valid smooth CCW contour', () => {
    const r = 20;
    const raw: Vec2[] = Array.from({ length: 160 }, (_, i): Vec2 => {
      const a = (i / 160) * Math.PI * 2 * 0.96;
      // Clockwise stroke with jitter
      return [Math.cos(-a) * r + Math.sin(i * 12.9898) * 0.25, Math.sin(-a) * r + Math.cos(i * 78.233) * 0.25];
    });
    const res = buildFreehandContour(raw);
    expect(res.autoClosed).toBe(true);
    expectValidCcw(res.contour);
    expect(Math.abs(res.cleanup.area - Math.PI * r * r) / (Math.PI * r * r)).toBeLessThan(0.1);
    expect(res.contour.length).toBeLessThanOrEqual(160);
  });

  it('untangles an open scribble that crosses itself on release', () => {
    const raw: Vec2[] = [
      [0, 0],
      [30, 5],
      [32, 30],
      [5, 28],
      [-3, 12],
      [38, 14],
    ];
    const res = buildFreehandContour(raw);
    expectValidCcw(res.contour);
  });

  it('builds a smooth uniformly spaced limb spine', () => {
    const spine = buildLimbSpine([[0, 0], [10, 12], [24, 14], [36, 4]] as Vec2[], { spacingMm: 3, z: 2 });
    expect(spine.length).toBeGreaterThan(8);
    for (const p of spine) expect(p[2]).toBeCloseTo(2, 6);
    const gaps = spine.slice(1).map((p, i) => {
      const q = spine[i] as Vec3;
      return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    });
    // Equal ARC spacing → chord lengths differ only by tiny curvature effects (<3 % of spacing).
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.09);
  });
});

describe('iso-contour tracer', () => {
  it('recovers a circle from its SDF', () => {
    const loops = traceIsoContours((x, y) => Math.hypot(x, y) - 12, -20, -20, 20, 20, 0.5, 0);
    expect(loops).toHaveLength(1);
    const loop = loops[0] ?? [];
    for (const p of loop) expect(Math.hypot(p[0], p[1])).toBeCloseTo(12, 1);
    expect(Math.abs(signedArea(loop))).toBeCloseTo(Math.PI * 144, -1);
  });

  it('separates two disjoint blobs into two loops', () => {
    const loops = traceIsoContours(
      (x, y) => Math.min(Math.hypot(x - 10, y) - 4, Math.hypot(x + 10, y) - 4),
      -20,
      -10,
      20,
      10,
      0.5,
    );
    expect(loops).toHaveLength(2);
  });
});

describe('transform helpers', () => {
  const t: PartTransform = {
    position: [3, -4, 7],
    rotation: [0.4, -0.7, 1.1],
    scale: [1.3, 0.8, 1.6],
  };

  it('rotation matrices are orthonormal', () => {
    const r = rotationMatrixZYX(0.4, -0.7, 1.1);
    const i = mat3Mul(r, mat3Transpose(r));
    const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    i.forEach((v, k) => expect(v).toBeCloseTo(id[k] ?? 0, 10));
  });

  it('inverseTransformPoint undoes transformPoint', () => {
    const p: Vec3 = [5, -2, 9];
    const back = inverseTransformPoint(t, transformPoint(t, p));
    expect(back[0]).toBeCloseTo(p[0], 9);
    expect(back[1]).toBeCloseTo(p[1], 9);
    expect(back[2]).toBeCloseTo(p[2], 9);
  });

  it('agrees exactly with ops.ts:toLocalPoint (ZYX Euler)', () => {
    const local: Vec3 = [4, 6, -3];
    const world = transformPoint(t, local);
    const out: LocalPoint = { x: 0, y: 0, z: 0, minScale: 1 };
    toLocalPoint(world[0], world[1], world[2], t, out);
    expect(out.x).toBeCloseTo(local[0], 9);
    expect(out.y).toBeCloseTo(local[1], 9);
    expect(out.z).toBeCloseTo(local[2], 9);
  });

  it('4×4 forward and inverse matrices match the point helpers', () => {
    const p: Vec3 = [1.5, 2.5, -3.5];
    const fwd = mat4TransformPoint(composeTransformMatrix(t), p);
    const ref = transformPoint(t, p);
    expect(fwd[0]).toBeCloseTo(ref[0], 9);
    expect(fwd[1]).toBeCloseTo(ref[1], 9);
    expect(fwd[2]).toBeCloseTo(ref[2], 9);
    const inv = mat4TransformPoint(composeInverseTransformMatrix(t), fwd);
    expect(inv[0]).toBeCloseTo(p[0], 9);
    expect(inv[1]).toBeCloseTo(p[1], 9);
    expect(inv[2]).toBeCloseTo(p[2], 9);
  });
});
