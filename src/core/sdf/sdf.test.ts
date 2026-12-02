import { describe, expect, it } from 'vitest';
import { evaluateDistance } from './evaluate';
import { foldSymmetryX, sminPoly } from './ops';
import {
  sdCapsule2D,
  sdCircle2D,
  sdDrop2D,
  sdEgg2D,
  sdHeart2D,
  sdMoon2D,
  sdRoundedBox2D,
  sdStar2D,
  sdTriangle2D,
} from './primitives';
import { DEFAULT_SCENE } from './types';

describe('SDF 2D primitives', () => {
  it('evaluates Circle at inside, surface, outside, and diagonal', () => {
    expect(sdCircle2D(0, 0, 10)).toBe(-10);
    expect(sdCircle2D(10, 0, 10)).toBeCloseTo(0, 6);
    expect(sdCircle2D(15, 0, 10)).toBeCloseTo(5, 6);
    expect(sdCircle2D(6, 8, 10)).toBeCloseTo(0, 6);
  });

  it('evaluates Rounded Box at inside, surface, outside, and diagonal', () => {
    expect(sdRoundedBox2D(0, 0, 10, 8, 2)).toBeLessThan(0);
    expect(sdRoundedBox2D(10, 0, 10, 8, 2)).toBeCloseTo(0, 6);
    expect(sdRoundedBox2D(13, 0, 10, 8, 2)).toBeCloseTo(3, 6);
    expect(sdRoundedBox2D(10, 8, 10, 8, 2)).toBeGreaterThan(0);
  });

  it('evaluates Star at inside, outside, and diagonal', () => {
    expect(sdStar2D(0, 0, 12, 5, 0.48)).toBeLessThan(0);
    expect(sdStar2D(0, 12, 12, 5, 0.48)).toBeCloseTo(0, 5);
    expect(sdStar2D(15, 0, 12, 5, 0.48)).toBeGreaterThan(0);
    expect(sdStar2D(12, 12, 12, 5, 0.48)).toBeGreaterThan(0);
  });

  it('evaluates Heart at inside, outside, and diagonal', () => {
    expect(sdHeart2D(0, 0, 10)).toBeLessThan(0);
    expect(sdHeart2D(0, -4.5, 10)).toBeCloseTo(0, 5);
    expect(sdHeart2D(14, 0, 10)).toBeGreaterThan(0);
    expect(sdHeart2D(10, 10, 10)).toBeGreaterThan(0);
  });

  it('evaluates Egg at inside, surface, outside, and diagonal', () => {
    expect(sdEgg2D(0, 0, 10, 14)).toBeLessThan(0);
    expect(sdEgg2D(10, -1.4, 10, 14)).toBeCloseTo(0, 4);
    expect(sdEgg2D(16, 0, 10, 14)).toBeGreaterThan(0);
    expect(sdEgg2D(12, 12, 10, 14)).toBeGreaterThan(0);
  });

  it('evaluates Capsule at inside, surface, outside, and diagonal', () => {
    expect(sdCapsule2D(0, 0, 8, 4)).toBe(-4);
    expect(sdCapsule2D(12, 0, 8, 4)).toBeCloseTo(0, 6);
    expect(sdCapsule2D(15, 0, 8, 4)).toBeCloseTo(3, 6);
    expect(sdCapsule2D(8, 4, 8, 4)).toBeCloseTo(0, 6);
  });

  it('evaluates Triangle at inside, outside, and diagonal', () => {
    expect(sdTriangle2D(0, 0, 10)).toBeLessThan(0);
    expect(sdTriangle2D(16, 0, 10)).toBeGreaterThan(0);
    expect(sdTriangle2D(10, 10, 10)).toBeGreaterThan(0);
  });

  it('evaluates Drop at inside, outside, and diagonal', () => {
    expect(sdDrop2D(0, 0, 8, 14)).toBeLessThan(0);
    expect(sdDrop2D(14, 0, 8, 14)).toBeGreaterThan(0);
    expect(sdDrop2D(10, 10, 8, 14)).toBeGreaterThan(0);
  });

  it('evaluates Moon at inside, outside, and diagonal', () => {
    expect(sdMoon2D(-6, 0, 10, 8, 5)).toBeLessThan(0);
    expect(sdMoon2D(6, 0, 10, 8, 5)).toBeGreaterThan(0);
    expect(sdMoon2D(12, 12, 10, 8, 5)).toBeGreaterThan(0);
  });

  it('is monotonically increasing radially outside a circle', () => {
    let prev = sdCircle2D(10, 0, 10);
    for (let r = 11; r <= 25; r += 1) {
      const next = sdCircle2D(r, 0, 10);
      expect(next).toBeGreaterThan(prev);
      prev = next;
    }
  });
});

describe('SDF ops & DEFAULT_SCENE', () => {
  it('sminPoly is continuous and bounded by [min(a,b) - k/4, min(a,b)]', () => {
    const k = 6;
    for (let a = -10; a <= 10; a += 2) {
      for (let b = -10; b <= 10; b += 2) {
        const res = sminPoly(a, b, k);
        const minAB = Math.min(a, b);
        expect(res.distance).toBeLessThanOrEqual(minAB + 1e-9);
        expect(res.distance).toBeGreaterThanOrEqual(minAB - k / 4 - 1e-9);
      }
    }
  });

  it('folds symmetry across X = 0', () => {
    expect(foldSymmetryX(-12.5)).toBe(12.5);
    expect(foldSymmetryX(12.5)).toBe(12.5);
  });

  it('DEFAULT_SCENE is X-symmetric', () => {
    const samples: Array<[number, number, number]> = [
      [14, 12, 5],
      [22, 10, -4],
      [8, 20, 9],
    ];
    for (const [x, y, z] of samples) {
      const dPos = evaluateDistance(DEFAULT_SCENE, x, y, z);
      const dNeg = evaluateDistance(DEFAULT_SCENE, -x, y, z);
      expect(dPos).toBeCloseTo(dNeg, 6);
    }
  });
});
