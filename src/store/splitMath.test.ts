import { describe, expect, it } from 'vitest';
import {
  applyMagneticDetent,
  clampSplitRatio,
  MIN_PANE_PX,
  resolveLayoutMode,
  settleSplitRatio,
} from './splitMath';

describe('resolveLayoutMode', () => {
  it('resolves landscape wide iPad viewport', () => {
    expect(resolveLayoutMode(1194, 834)).toEqual({
      orientation: 'landscape',
      compact: false,
    });
  });

  it('resolves portrait wide iPad viewport', () => {
    expect(resolveLayoutMode(834, 1194)).toEqual({
      orientation: 'portrait',
      compact: false,
    });
  });

  it('switches to compact mode below 700px width (Slide Over / narrow Split)', () => {
    expect(resolveLayoutMode(375, 812)).toEqual({
      orientation: 'portrait',
      compact: true,
    });
    expect(resolveLayoutMode(699, 600)).toEqual({
      orientation: 'landscape',
      compact: true,
    });
  });

  it('keeps non-compact mode at exactly 700px width', () => {
    expect(resolveLayoutMode(700, 900)).toEqual({
      orientation: 'portrait',
      compact: false,
    });
  });
});

describe('clampSplitRatio', () => {
  it('enforces minimum 220px pane size on both sides', () => {
    const container = 1000;
    const min = MIN_PANE_PX / container; // 0.22
    expect(clampSplitRatio(0.05, container)).toBeCloseTo(min, 5);
    expect(clampSplitRatio(0.95, container)).toBeCloseTo(1 - min, 5);
    expect(clampSplitRatio(0.5, container)).toBe(0.5);
  });

  it('returns 0.5 when container cannot fit two 220px panes', () => {
    expect(clampSplitRatio(0.2, 400)).toBe(0.5);
    expect(clampSplitRatio(0.8, 440)).toBe(0.5);
  });
});

describe('applyMagneticDetent & settleSplitRatio', () => {
  it('pulls toward 50% detent during drag when close', () => {
    const res = applyMagneticDetent(0.51, 1000);
    expect(res.ratio).toBe(0.5);
    expect(res.activeDetent).toBe(0.5);
  });

  it('pulls toward 33% and 67% detents when near them', () => {
    const low = applyMagneticDetent(0.34, 1000);
    expect(low.activeDetent).toBeCloseTo(1 / 3, 5);

    const high = applyMagneticDetent(0.66, 1000);
    expect(high.activeDetent).toBeCloseTo(2 / 3, 5);
  });

  it('clamps before applying detents so no pane drops below 220px', () => {
    // At 500px container, minRatio is 220/500 = 0.44, so 1/3 (0.333) and 2/3 (0.667) are invalid!
    const settledLow = settleSplitRatio(0.1, 500);
    expect(settledLow).toBe(0.5);

    const dragLow = applyMagneticDetent(0.1, 500);
    expect(dragLow.ratio * 500).toBeGreaterThanOrEqual(MIN_PANE_PX - 1e-6);
  });

  it('is continuous at the magnetic zone edge and monotonic across the zone', () => {
    const container = 1000;
    const edge = 0.5 + 0.065;
    const justInside = applyMagneticDetent(edge - 0.0001, container).ratio;
    const justOutside = applyMagneticDetent(edge + 0.0001, container).ratio;
    expect(Math.abs(justOutside - justInside)).toBeLessThan(0.001);

    let prev = applyMagneticDetent(0.5 - 0.07, container).ratio;
    for (let r = 0.5 - 0.069; r <= 0.5 + 0.07; r += 0.002) {
      const next = applyMagneticDetent(r, container).ratio;
      expect(next).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = next;
    }
  });

  it('settles to nearest valid detent on release', () => {
    expect(settleSplitRatio(0.3, 1200)).toBeCloseTo(1 / 3, 5);
    expect(settleSplitRatio(0.48, 1200)).toBe(0.5);
    expect(settleSplitRatio(0.72, 1200)).toBeCloseTo(2 / 3, 5);
  });
});
