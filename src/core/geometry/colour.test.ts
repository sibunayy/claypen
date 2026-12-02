import { describe, expect, it } from 'vitest';
import { hexToRgb, hsbToRgb, rgbToHex, rgbToHsb } from './colour';

describe('hex ↔ rgb', () => {
  it('round-trips and tolerates the missing #', () => {
    expect(hexToRgb('#C86738')).toEqual([200 / 255, 103 / 255, 56 / 255]);
    expect(rgbToHex(hexToRgb('#3d6b82') ?? [0, 0, 0])).toBe('#3d6b82');
    expect(hexToRgb('3D6B82')).not.toBeNull();
  });

  it('rejects malformed codes', () => {
    for (const bad of ['', '#fff', '#12345g', 'red', '#1234567']) expect(hexToRgb(bad)).toBeNull();
  });
});

describe('HSB ↔ rgb', () => {
  it('maps the primaries', () => {
    expect(rgbToHsb([1, 0, 0])).toEqual({ h: 0, s: 1, b: 1 });
    expect(rgbToHsb([0, 1, 0]).h).toBeCloseTo(120);
    expect(rgbToHsb([0, 0, 1]).h).toBeCloseTo(240);
    expect(rgbToHsb([0.5, 0.5, 0.5])).toEqual({ h: 0, s: 0, b: 0.5 });
    expect(rgbToHsb([0, 0, 0])).toEqual({ h: 0, s: 0, b: 0 });
  });

  it('round-trips arbitrary colours', () => {
    for (const hex of ['#C86738', '#3D6B82', '#F2EDE3', '#7A3F66', '#9FD4B8']) {
      const rgb = hexToRgb(hex);
      expect(rgb).not.toBeNull();
      if (!rgb) continue;
      const back = hsbToRgb(rgbToHsb(rgb));
      back.forEach((v, i) => expect(v).toBeCloseTo(rgb[i] ?? 0, 6));
    }
  });

  it('wraps hue and clamps saturation / brightness', () => {
    expect(hsbToRgb({ h: 360, s: 1, b: 1 })).toEqual(hsbToRgb({ h: 0, s: 1, b: 1 }));
    expect(hsbToRgb({ h: -120, s: 1, b: 1 })[2]).toBeCloseTo(1);
    expect(hsbToRgb({ h: 0, s: 5, b: 9 })).toEqual([1, 0, 0]);
  });
});
