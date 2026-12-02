import { describe, expect, it } from 'vitest';
import {
  MIN_CONTOUR_VERTICES,
  clampFalloff,
  edgeMidpoints,
  falloffWeight,
  insertVertex,
  moveVertexWithFalloff,
  nearestVertex,
  recentreContour,
  removeVertex,
} from './reshape';
import type { Vec2 } from './transforms';

const ring: Vec2[] = Array.from({ length: 12 }, (_, i): Vec2 => [Math.cos((i / 12) * 6.283) * 10, Math.sin((i / 12) * 6.283) * 10]);

describe('smooth vertex reshaping', () => {
  it('cosine falloff weights: 1 at the handle, 0 beyond the radius', () => {
    expect(falloffWeight(0, 3)).toBe(1);
    expect(falloffWeight(4, 3)).toBe(0);
    expect(falloffWeight(1, 3)).toBeGreaterThan(falloffWeight(2, 3));
    expect(falloffWeight(2, 3)).toBeGreaterThan(falloffWeight(3, 3));
  });

  it('moves neighbours smoothly and wraps around the ring', () => {
    const out = moveVertexWithFalloff(ring, 0, [(ring[0]?.[0] ?? 0) + 4, 0], 2);
    const moved = (i: number): number => Math.hypot((out[i]?.[0] ?? 0) - (ring[i]?.[0] ?? 0), (out[i]?.[1] ?? 0) - (ring[i]?.[1] ?? 0));
    expect(moved(0)).toBeGreaterThan(0);
    expect(moved(1)).toBeGreaterThan(0);
    expect(moved(11)).toBeGreaterThan(0);
    expect(moved(1)).toBeLessThan(moved(0));
    expect(moved(3)).toBe(0);
    expect(moved(6)).toBe(0);
    // falloff 0 = a single point
    const single = moveVertexWithFalloff(ring, 4, [0, 0], 0);
    expect(single.filter((p, i) => p !== ring[i])).toHaveLength(1);
  });

  it('never lets the falloff wrap onto itself on tiny rings', () => {
    expect(clampFalloff(10, 5)).toBe(2);
    expect(clampFalloff(-3, 12)).toBe(0);
    const tiny = ring.slice(0, 4);
    const out = moveVertexWithFalloff(tiny, 0, [20, 20], 10);
    expect(out).toHaveLength(4);
  });

  it('inserts at an edge midpoint, removes down to a floor of four points', () => {
    const mids = edgeMidpoints(ring);
    expect(mids).toHaveLength(12);
    const ins = insertVertex(ring, 3);
    expect(ins.contour).toHaveLength(13);
    expect(ins.index).toBe(4);
    expect(ins.contour[4]).toEqual(mids[3]);
    const last = insertVertex(ring, 11);
    expect(last.index).toBe(12);
    expect(removeVertex(ring, 2)).toHaveLength(11);
    expect(removeVertex(ring.slice(0, MIN_CONTOUR_VERTICES), 1)).toBeNull();
    expect(removeVertex(ring, 99)).toBeNull();
  });

  it('finds the nearest vertex within a radius and recentres contours', () => {
    expect(nearestVertex(ring, [10.2, 0.1], 1)).toBe(0);
    expect(nearestVertex(ring, [50, 50], 1)).toBe(-1);
    const shifted = ring.map((p): Vec2 => [p[0] + 30, p[1] - 8]);
    const { contour, centre } = recentreContour(shifted);
    expect(centre[0]).toBeCloseTo(30, 0);
    expect(centre[1]).toBeCloseTo(-8, 0);
    const xs = contour.map((p) => p[0]);
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0, 6);
  });
});
