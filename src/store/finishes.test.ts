import { describe, expect, it } from 'vitest';
import { FINISH_PRESETS, finishColour, rgbToHex, srgbToLinear, type Rgb } from './finishes';
import type { ClayFinishId } from './uiStore';

const IDS: readonly ClayFinishId[] = ['matte', 'glossy', 'pastel', 'ceramic'];
const CLAY: Rgb = [0.784, 0.404, 0.22];
const SAMPLES: Record<string, Rgb> = {
  clay: CLAY,
  sky: [0.498, 0.69, 0.839],
  sage: [0.561, 0.663, 0.541],
  berry: [0.71, 0.278, 0.42],
};

function dist(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

describe('clay finishes', () => {
  it('matte is the identity transform', () => {
    for (const c of Object.values(SAMPLES)) {
      const out = finishColour('matte', c);
      expect(dist(out, c)).toBeLessThan(1e-9);
    }
  });

  it('swatch hex equals the finish applied to the default clay', () => {
    for (const id of IDS) {
      expect(FINISH_PRESETS[id].swatchHex).toBe(rgbToHex(finishColour(id, CLAY)));
    }
  });

  it('material tint is neutral so part colours show through', () => {
    for (const id of IDS) expect(FINISH_PRESETS[id].baseColorHex).toBe('#FFFFFF');
  });

  it('the four finishes are unmistakably distinct on every colour', () => {
    for (const [name, c] of Object.entries(SAMPLES)) {
      for (let i = 0; i < IDS.length; i++) {
        for (let j = i + 1; j < IDS.length; j++) {
          const a = finishColour(IDS[i] as ClayFinishId, c);
          const b = finishColour(IDS[j] as ClayFinishId, c);
          expect(dist(a, b), `${name}: ${IDS[i]} vs ${IDS[j]}`).toBeGreaterThan(0.05);
        }
      }
    }
  });

  it('reads as intended: glossy vivid, pastel lifted, ceramic muted', () => {
    const sat = (c: Rgb): number => Math.max(...c) - Math.min(...c);
    const luma = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const matte = finishColour('matte', CLAY);
    const glossy = finishColour('glossy', CLAY);
    const pastel = finishColour('pastel', CLAY);
    const ceramic = finishColour('ceramic', CLAY);
    expect(sat(glossy)).toBeGreaterThan(sat(matte));
    expect(luma(pastel)).toBeGreaterThan(luma(matte) + 0.1);
    expect(sat(pastel)).toBeLessThan(sat(matte));
    expect(sat(ceramic)).toBeLessThan(sat(matte) * 0.7);
    // Surface physics differ too
    expect(FINISH_PRESETS.glossy.clearcoat).toBeGreaterThan(0.5);
    expect(FINISH_PRESETS.pastel.roughness).toBeGreaterThan(FINISH_PRESETS.matte.roughness);
    expect(FINISH_PRESETS.ceramic.roughness).toBeLessThan(FINISH_PRESETS.pastel.roughness);
  });

  it('keeps charcoal and pupil colours accurate and everything in range', () => {
    const pupil: Rgb = [0.1, 0.09, 0.1];
    for (const id of IDS) {
      const out = finishColour(id, pupil);
      expect(dist(out, pupil)).toBeLessThan(id === 'pastel' ? 0.12 : 0.05);
      for (const c of [...Object.values(SAMPLES), pupil, [1, 1, 1] as Rgb, [0, 0, 0] as Rgb]) {
        for (const v of finishColour(id, c)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('Clay MatCap is a matcap finish with a true-colour (identity) transform', () => {
    const spec = FINISH_PRESETS.sculptClay;
    expect(spec.shading).toBe('matcap');
    expect(spec.label).toBe('Clay MatCap');
    expect(spec.baseColorHex).toBe('#FFFFFF');
    expect(spec.swatchHex).toBe(rgbToHex(finishColour('sculptClay', CLAY)));
    for (const c of Object.values(SAMPLES)) expect(dist(finishColour('sculptClay', c), c)).toBeLessThan(1e-9);
    for (const id of IDS) expect(FINISH_PRESETS[id].shading).toBe('pbr');
  });

  it('converts sRGB to linear for vertex colours', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 9);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.2140, 3);
  });
});
