import { beforeEach, describe, expect, it } from 'vitest';
import { buildCutPlane, planeToLocal, removedSidePolygon, SliceGesture, SLICE_MIN_DRAG_PX, useSliceDraft } from './sliceInput';

const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

describe('buildCutPlane', () => {
  // Camera at +Z looking toward -Z; x right, y up. A drag left→right along screen centre.
  const origin = [0, 0, 100] as const;
  const dirA = [0, 0, -1] as const;
  const dirB = [0.1, 0, -0.995] as const;

  it('perspective: the plane passes through the camera and contains both rays', () => {
    const plane = buildCutPlane(
      { orthographic: false, originA: origin, dirA, originB: origin, dirB, forward: [0, 0, -1] },
      false,
    )!;
    expect(Math.hypot(...plane.normal)).toBeCloseTo(1, 9);
    expect(dot(plane.normal, origin) - plane.offset).toBeCloseTo(0, 9);
    expect(dot(plane.normal, dirA)).toBeCloseTo(0, 9);
    expect(dot(plane.normal, dirB)).toBeCloseTo(0, 9);
  });

  it('keeps the RIGHT-hand side of the drag by default and flips on request', () => {
    const input = { orthographic: false, originA: origin, dirA, originB: origin, dirB, forward: [0, 0, -1] } as const;
    const plane = buildCutPlane(input, false)!;
    // A point BELOW the horizontal line (screen right-hand side of a left→right drag).
    const below = [0, -10, 0] as const;
    const above = [0, 10, 0] as const;
    expect(dot(plane.normal, below) - plane.offset).toBeGreaterThan(0);
    expect(dot(plane.normal, above) - plane.offset).toBeLessThan(0);
    const flipped = buildCutPlane(input, true)!;
    expect(dot(flipped.normal, below) - flipped.offset).toBeLessThan(0);
    expect(dot(flipped.normal, above) - flipped.offset).toBeGreaterThan(0);
  });

  it('orthographic: plane contains the view direction and the dragged segment', () => {
    const plane = buildCutPlane(
      {
        orthographic: true,
        originA: [-5, 0, 100],
        dirA: [0, 0, -1],
        originB: [15, 0, 100],
        dirB: [0, 0, -1],
        forward: [0, 0, -1],
      },
      false,
    )!;
    expect(plane.normal[0]).toBeCloseTo(0, 9);
    expect(plane.normal[2]).toBeCloseTo(0, 9);
    expect(plane.normal[1]).toBeCloseTo(-1, 9);
    expect(dot(plane.normal, [-5, 0, 100]) - plane.offset).toBeCloseTo(0, 9);
    expect(dot(plane.normal, [0, -3, 0]) - plane.offset).toBeGreaterThan(0);
  });

  it('degenerate drags give no plane', () => {
    expect(
      buildCutPlane({ orthographic: false, originA: origin, dirA, originB: origin, dirB: dirA, forward: [0, 0, -1] }, false),
    ).toBeNull();
  });
});

describe('planeToLocal', () => {
  it('matches evaluating the world plane at the transformed point (rotation + scale + translation)', () => {
    // local → world: scale (2, 3, 1.5), then rotate about Z by 0.7, then translate.
    const c = Math.cos(0.7);
    const s = Math.sin(0.7);
    const m = [
      c * 2, s * 2, 0, 0,
      -s * 3, c * 3, 0, 0,
      0, 0, 1.5, 0,
      10, -4, 6, 1,
    ];
    const world = { normal: [0.36, 0.48, 0.8] as const, offset: 3 };
    const local = planeToLocal(world, m);
    const apply = (p: readonly [number, number, number]): [number, number, number] => [
      m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
      m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
      m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
    ];
    for (const p of [[1, 2, 3], [-4, 0.5, 2], [0, 0, 0]] as const) {
      const sWorld = dot(world.normal, apply(p)) - world.offset;
      const sLocal = dot(local.normal, p) - local.offset;
      expect(sLocal).toBeCloseTo(sWorld, 9);
    }
  });
});

describe('SliceGesture', () => {
  beforeEach(() => useSliceDraft.getState().set(null));

  it('publishes the live line and ignores drags under the minimum', () => {
    const g = new SliceGesture();
    g.begin(10, 10);
    expect(g.active).toBe(true);
    g.move(10 + SLICE_MIN_DRAG_PX - 1, 10);
    expect(useSliceDraft.getState().draft).toEqual({ ax: 10, ay: 10, bx: 10 + SLICE_MIN_DRAG_PX - 1, by: 10 });
    expect(g.end(true)).toBeNull();
    expect(useSliceDraft.getState().draft).toBeNull();
  });

  it('returns the line for a real drag and nothing when cancelled (Escape)', () => {
    const g = new SliceGesture();
    g.begin(0, 0);
    g.move(40, 30);
    expect(g.end(true)).toEqual({ ax: 0, ay: 0, bx: 40, by: 30 });
    g.begin(0, 0);
    g.move(40, 30);
    expect(g.end(false)).toBeNull();
    expect(g.active).toBe(false);
  });
});

describe('removedSidePolygon', () => {
  it('shades the LEFT of the drag (smaller y for a left→right drag) and swaps on flip', () => {
    const d = { ax: 100, ay: 200, bx: 300, by: 200 };
    const poly = removedSidePolygon(d, false, { width: 800, height: 600 });
    expect(poly).toHaveLength(4);
    expect(Math.max(...poly.map((p) => p[1]))).toBeLessThanOrEqual(200 + 1e-6);
    expect(Math.min(...poly.map((p) => p[1]))).toBeLessThan(0);
    const flipped = removedSidePolygon(d, true, { width: 800, height: 600 });
    expect(Math.min(...flipped.map((p) => p[1]))).toBeGreaterThanOrEqual(200 - 1e-6);
    expect(Math.max(...flipped.map((p) => p[1]))).toBeGreaterThan(600);
    expect(removedSidePolygon({ ax: 1, ay: 1, bx: 1, by: 1 }, false, { width: 10, height: 10 })).toEqual([]);
  });
});
