import { describe, expect, it } from 'vitest';
import { createShapePart } from '../../core/document/factories';
import { updatePart, addPart, createEmptyDocument } from '../../core/document/document';
import {
  CLAY_SWATCHES,
  backThicknessPatch,
  colourPatch,
  degToRad,
  depthOffsetPatch,
  frontThicknessPatch,
  hexToRgb,
  meltPatch,
  paramsPatch,
  rgbToHex,
  sizePatch,
  taperPatch,
  thicknessPatch,
  totalThickness,
  transformComponentPatch,
  transformComponentValue,
} from './partPatches';

const star = createShapePart('star', { id: 'star-1', position: [3, 12, 0] }, { size: 16 });

describe('inspector patches', () => {
  it('thickness sets both faces symmetrically and clears front/back overrides', () => {
    const profiled = { ...star, params: { ...star.params, frontThickness: 9, backThickness: 4 } };
    const patch = thicknessPatch(profiled, 20);
    expect(patch.params?.halfThickness).toBe(10);
    expect(patch.params?.frontThickness).toBeUndefined();
    expect('frontThickness' in (patch.params ?? {})).toBe(false);
    expect(totalThickness({ ...profiled, ...patch, params: patch.params ?? profiled.params })).toBe(20);
  });

  it('front/back thickness and taper clamp to safe ranges', () => {
    expect(frontThicknessPatch(star, 500).params?.frontThickness).toBe(80);
    expect(backThicknessPatch(star, -3).params?.backThickness).toBe(0.5);
    expect(taperPatch(star, 'front', 2).params?.frontTaper).toBe(0.5);
    expect(taperPatch(star, 'back', -2).params?.backTaper).toBe(-0.5);
    expect(taperPatch(star, 'back', 0.2).params?.backTaper).toBeCloseTo(0.2, 9);
  });

  it('size scales height proportionally and keeps unrelated params by reference', () => {
    const egg = createShapePart('egg', { id: 'egg-1' }, { size: 10 });
    const patch = sizePatch(egg, (egg.params.radius ?? 1) * 2);
    expect(patch.params?.height).toBeCloseTo((egg.params.height ?? 0) * 2, 9);
    expect(patch.params?.roundness).toBe(egg.params.roundness);
    const keep = paramsPatch(star, { roundness: 3 });
    expect(keep.params?.points).toBe(star.params.points);
  });

  it('transform components convert degrees↔radians and floor scale', () => {
    const rot = transformComponentPatch(star, 'rotation', 2, 90);
    expect(rot.transform?.rotation[2]).toBeCloseTo(Math.PI / 2, 9);
    expect(transformComponentValue({ ...star, transform: rot.transform ?? star.transform }, 'rotation', 2)).toBeCloseTo(90, 9);
    expect(transformComponentPatch(star, 'scale', 0, 0).transform?.scale[0]).toBe(0.15);
    expect(transformComponentPatch(star, 'scale', 1, 99).transform?.scale[1]).toBe(5);
    const pos = transformComponentPatch(star, 'position', 1, 33.5);
    expect(pos.transform?.position).toEqual([3, 33.5, 0]);
    // untouched records keep identity
    expect(pos.transform?.scale).toBe(star.transform.scale);
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
  });

  it('depth offset moves only Z; melt clamps', () => {
    expect(depthOffsetPatch(star, 7).transform?.position).toEqual([3, 12, 7]);
    expect(depthOffsetPatch(star, 400).transform?.position[2]).toBe(60);
    expect(meltPatch(99).meltRadius).toBe(12);
    expect(meltPatch(-1).meltRadius).toBe(0);
  });

  it('colours round-trip hex and match the curated swatches', () => {
    expect(CLAY_SWATCHES).toHaveLength(8);
    const terra = CLAY_SWATCHES[0]?.rgb ?? [0, 0, 0];
    expect(rgbToHex(terra)).toBe('#c86738');
    expect(hexToRgb('#c86738')?.[0]).toBeCloseTo(terra[0], 2);
    expect(hexToRgb('nope')).toBeNull();
    expect(colourPatch([0.1, 0.2, 0.3]).colour).toEqual([0.1, 0.2, 0.3]);
  });

  it('patches apply through the document layer with structural sharing', () => {
    let doc = addPart(createEmptyDocument(), star);
    const other = createShapePart('circle', { id: 'circle-1' });
    doc = addPart(doc, other);
    const next = updatePart(doc, 'star-1', meltPatch(8));
    expect(next.parts[1]).toBe(doc.parts[1]);
    expect(next.parts[0]?.meltRadius).toBe(8);
    expect(next.parts[0]?.params).toBe(doc.parts[0]?.params);
  });
});
