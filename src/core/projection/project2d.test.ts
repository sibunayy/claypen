import { describe, expect, it } from 'vitest';
import { signedArea, boundsOfPoints } from '../geometry/polygonMath';
import type { Vec2 } from '../geometry/transforms';
import { computePartBounds } from '../sdf/evaluate';
import type { ScenePart, ShapeKind, ShapeParams } from '../sdf/types';
import {
  hitTestProjectedPart,
  hitTestProjectedParts,
  projectPart,
  projectParts,
  ROTATION_HANDLE_OFFSET_MM,
} from './project2d';

const CLAY: readonly [number, number, number] = [0.78, 0.4, 0.22];

function part(
  id: string,
  shape: ShapeKind,
  params: ShapeParams,
  transform: Partial<ScenePart['transform']> = {},
  extra: Partial<ScenePart> = {},
): ScenePart {
  return {
    id,
    shape,
    params,
    transform: {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      ...transform,
    },
    meltRadius: 2,
    colour: CLAY,
    operation: 'add',
    ...extra,
  };
}

const BOX: ShapeParams = { radius: 20, height: 10, roundness: 0.5, halfThickness: 10 };

function outlineArea(p: ReturnType<typeof projectPart>): number {
  return Math.abs(signedArea(p.bodies[0]?.outline ?? []));
}

describe('3D-accurate 2D projection', () => {
  it('unrotated parts project to their exact contour (front) and thickness rectangle (side)', () => {
    const p = part('box', 'roundedBox', BOX, { position: [5, 12, 3] });
    const front = projectPart(p, 'front');
    expect(front.bounds.minU).toBeCloseTo(5 - 20, 1);
    expect(front.bounds.maxU).toBeCloseTo(5 + 20, 1);
    expect(front.bounds.minV).toBeCloseTo(12 - 10, 1);
    expect(front.bounds.maxV).toBeCloseTo(12 + 10, 1);

    const side = projectPart(p, 'side');
    // Side view horizontal axis is +Z: thickness ±10 around z = 3.
    expect(side.bounds.minU).toBeCloseTo(3 - 10, 1);
    expect(side.bounds.maxU).toBeCloseTo(3 + 10, 1);
    expect(side.bounds.minV).toBeCloseTo(2, 1);
    expect(side.bounds.maxV).toBeCloseTo(22, 1);
  });

  it('a Y-rotated roundedBox projects to a TRUE silhouette tighter than the naive AABB', () => {
    const rotY = Math.PI / 3; // 60°
    const p = part('rot', 'roundedBox', BOX, { rotation: [0, rotY, 0] });
    const front = projectPart(p, 'front');
    const side = projectPart(p, 'side');

    // Exact extents of the oriented slab (contour half-width 20, half-thickness 10).
    const halfU = 20 * Math.cos(rotY) + 10 * Math.sin(rotY);
    expect(front.bounds.maxU).toBeCloseTo(halfU, 1);
    expect(front.bounds.minU).toBeCloseTo(-halfU, 1);
    const sideHalf = 20 * Math.sin(rotY) + 10 * Math.cos(rotY);
    expect(side.bounds.maxU).toBeCloseTo(sideHalf, 1);

    // Naive AABB (pre-M3 conservative bounds incl. roundness padding) is strictly looser.
    const aabb = computePartBounds(p);
    expect(front.bounds.maxU).toBeLessThan(aabb.maxX - 0.5);
    expect(side.bounds.maxU).toBeLessThan(aabb.maxZ - 0.4);
    // …and it is NOT the unrotated footprint.
    expect(front.bounds.maxU).not.toBeCloseTo(20, 0);
  });

  it('a Z-rotated roundedBox projects to a tilted outline, not an axis-aligned rectangle', () => {
    const p = part('tilt', 'roundedBox', BOX, { rotation: [0, 0, Math.PI / 4] });
    const front = projectPart(p, 'front');
    const rectArea = (front.bounds.maxU - front.bounds.minU) * (front.bounds.maxV - front.bounds.minV);
    // 40×20 box rotated 45°: area 800 inside a (42.4)² bounding rectangle → ratio ≈ 0.44.
    expect(outlineArea(front)).toBeGreaterThan(780);
    expect(outlineArea(front)).toBeLessThan(rectArea * 0.55);
    expect(front.bounds.maxU - front.bounds.minU).toBeCloseTo((20 + 10) * Math.SQRT2, 0);
  });

  it('the front view of an X-rotated part uses front/back/side sweeps (hull outline, exact pieces)', () => {
    const p = part('pitch', 'roundedBox', BOX, { rotation: [Math.PI / 6, 0, 0] });
    const front = projectPart(p, 'front');
    // Vertical extent = 10·cos30 + 10·sin30 (contour half-height 10, half-thickness 10)
    expect(front.bounds.maxV).toBeCloseTo(10 * Math.cos(Math.PI / 6) + 10 * Math.sin(Math.PI / 6), 1);
    expect(front.bodies[0]?.pieces.length).toBeGreaterThan(3);
  });

  it('honours scale, taper and asymmetric thickness in the Side view', () => {
    const p = part(
      'prof',
      'roundedBox',
      { ...BOX, frontThickness: 14, backThickness: 4, frontTaper: 0.4 },
      { scale: [1, 1, 2] },
    );
    const side = projectPart(p, 'side');
    expect(side.bounds.maxU).toBeCloseTo(14 * 2, 1);
    expect(side.bounds.minU).toBeCloseTo(-4 * 2, 1);
    // Front taper pulls the top corner in at the front face: handle sits at 10·(1 - 0.4)
    expect(side.handles.frontTaper?.[1]).toBeCloseTo(10 * 0.6, 1);
    expect(side.handles.frontTaper?.[0]).toBeCloseTo(28, 1);
    expect(side.handles.backTaper?.[1]).toBeCloseTo(10, 1);
  });

  it('projects a 3D-rotated limb to its true tapered sweep on both views', () => {
    const limb = part(
      'arm',
      'limb',
      {
        radius: 4, roundness: 0, halfThickness: 4,
        spine: [[0, 0, 0], [0, 15, 10], [0, 30, 30]],
        startThickness: 8, endThickness: 4,
      },
      { position: [10, 5, 0] },
    );
    const front = projectPart(limb, 'front');
    const side = projectPart(limb, 'side');
    // Front: spine stays at x = 10 (depth hidden); width from the thick end 8 mm
    expect(front.bounds.minU).toBeCloseTo(10 - 4, 0);
    expect(front.bounds.maxU).toBeCloseTo(10 + 4, 0);
    expect(front.bounds.maxV).toBeCloseTo(5 + 30 + 2, 0);
    // Side: z climbs 0→30 so the silhouette is a slanted tube
    expect(side.bounds.minU).toBeCloseTo(-4, 0);
    expect(side.bounds.maxU).toBeCloseTo(30 + 2, 0);
    expect(side.bodies[0]?.spine).toHaveLength(3);
    // Rotating the whole limb 90° about Y trades side depth for front width.
    const turned = projectPart({ ...limb, transform: { ...limb.transform, rotation: [0, Math.PI / 2, 0] } }, 'front');
    expect(turned.bounds.maxU - turned.bounds.minU).toBeGreaterThan(30);
  });

  it('projects mirrored parts to both sides in Front view only', () => {
    const p = part('lobe', 'circle', { radius: 6, roundness: 1, halfThickness: 5 }, { position: [20, 10, 0] }, { mirrorX: true });
    const front = projectPart(p, 'front');
    expect(front.bodies).toHaveLength(2);
    expect(front.bounds.minU).toBeLessThan(-24);
    expect(front.bounds.maxU).toBeGreaterThan(24);
    expect(projectPart(p, 'side').bodies).toHaveLength(1);
  });

  it('projects eyes as exact ellipses at both eye positions', () => {
    const eyes = part(
      'eyes',
      'eyes',
      { radius: 4, roundness: 0, halfThickness: 4, eyeSpacing: 20, eyeRadius: 4, eyeInset: 1 },
      { position: [0, 20, 14] },
    );
    const front = projectPart(eyes, 'front');
    expect(front.bounds.minU).toBeCloseTo(-14, 1);
    expect(front.bounds.maxU).toBeCloseTo(14, 1);
    expect(front.bounds.minV).toBeCloseTo(16, 1);
    expect(hitTestProjectedPart(front, 10, 20)).toBe(true);
    expect(hitTestProjectedPart(front, -10, 20)).toBe(true);
    expect(hitTestProjectedPart(front, 0, 20)).toBe(false); // gap between the eyes
    const side = projectPart(eyes, 'side');
    expect(side.bounds.maxU).toBeCloseTo(14 - 1 + 4 * 0.85, 1);
  });
});

describe('aligned transform handles', () => {
  it('corners, axes and rotation handle follow the part\'s 3D orientation', () => {
    const angle = Math.PI / 6;
    const p = part('h', 'roundedBox', BOX, { position: [10, 20, 0], rotation: [0, 0, angle] });
    const { handles } = projectPart(p, 'front');
    const [ll, lr, ur, ul] = handles.corners;

    // Bottom edge direction == rotated local X axis
    const ex = Math.atan2(lr[1] - ll[1], lr[0] - ll[0]);
    expect(ex).toBeCloseTo(angle, 6);
    expect(handles.axisU[0]).toBeCloseTo(Math.cos(angle), 6);
    expect(handles.axisU[1]).toBeCloseTo(Math.sin(angle), 6);
    // Local Y axis is 90° further round
    expect(handles.axisV[0]).toBeCloseTo(-Math.sin(angle), 6);
    expect(handles.axisV[1]).toBeCloseTo(Math.cos(angle), 6);
    // Box dims 40 × 20 preserved
    expect(Math.hypot(lr[0] - ll[0], lr[1] - ll[1])).toBeCloseTo(40, 1);
    expect(Math.hypot(ul[0] - ll[0], ul[1] - ll[1])).toBeCloseTo(20, 1);
    expect(handles.center[0]).toBeCloseTo(10, 1);
    expect(handles.center[1]).toBeCloseTo(20, 1);
    // Rotation handle floats ROTATION_HANDLE_OFFSET_MM beyond the top edge along the local up axis
    const topMid: Vec2 = [(ul[0] + ur[0]) / 2, (ul[1] + ur[1]) / 2];
    const off: Vec2 = [handles.rotation[0] - topMid[0], handles.rotation[1] - topMid[1]];
    expect(Math.hypot(off[0], off[1])).toBeCloseTo(ROTATION_HANDLE_OFFSET_MM, 6);
    expect(off[0] / ROTATION_HANDLE_OFFSET_MM).toBeCloseTo(handles.axisV[0], 6);
    expect(off[1] / ROTATION_HANDLE_OFFSET_MM).toBeCloseTo(handles.axisV[1], 6);
    // Front view has no side-only handles
    expect(handles.frontThickness).toBeNull();
    expect(handles.zOffset).toBeNull();
  });

  it('Side view exposes thickness, Z-offset and taper handles in the rotated frame', () => {
    const p = part(
      's',
      'roundedBox',
      { ...BOX, frontThickness: 12, backThickness: 6, frontTaper: 0.2, backTaper: -0.1 },
      { position: [0, 14, 5] },
    );
    const h = projectPart(p, 'side').handles;
    expect(h.frontThickness?.[0]).toBeCloseTo(5 + 12, 1);
    expect(h.backThickness?.[0]).toBeCloseTo(5 - 6, 1);
    expect(h.frontThickness?.[1]).toBeCloseTo(14, 1);
    // back flare (-0.1) makes the silhouette's lowest point 10 × 1.1 below the centre line
    expect(h.zOffset?.[1]).toBeCloseTo(14 - 11, 1);
    expect(h.frontTaper?.[1]).toBeCloseTo(14 + 10 * 0.8, 1);
    expect(h.backTaper?.[1]).toBeCloseTo(14 + 10 * 1.1, 1);

    // When the part pitches, side handles pitch with it (no longer on the vertical plane lines).
    const pitched = projectPart({ ...p, transform: { ...p.transform, rotation: [Math.PI / 4, 0, 0] } }, 'side').handles;
    expect(pitched.frontThickness?.[1]).not.toBeCloseTo(14, 0);
    expect(pitched.axisV[0]).not.toBeCloseTo(0, 1);
  });
});

describe('2D hit testing', () => {
  const body = part('body', 'roundedBox', { radius: 20, height: 12, roundness: 1, halfThickness: 8 }, { position: [0, 12, 0] });
  const nose = part('nose', 'circle', { radius: 4, roundness: 1, halfThickness: 3 }, { position: [0, 12, 8] });
  const arm = part(
    'arm',
    'limb',
    { radius: 3, roundness: 0, halfThickness: 3, spine: [[20, 12, 0], [34, 12, 0]], startThickness: 5, endThickness: 5 },
  );

  it('returns the topmost hit partId and null on empty space', () => {
    const list = projectParts([body, nose, arm], 'front');
    expect(hitTestProjectedParts(list, 0, 12)).toBe('nose'); // overlap → later part on top
    expect(hitTestProjectedParts(list, -12, 12)).toBe('body');
    expect(hitTestProjectedParts(list, 28, 12)).toBe('arm');
    expect(hitTestProjectedParts(list, 28, 30)).toBeNull();
    expect(hitTestProjectedParts(list, 100, 100)).toBeNull();
  });

  it('thin limb strokes are tappable via hit slop', () => {
    const list = projectParts([arm], 'front');
    expect(hitTestProjectedParts(list, 28, 12 + 4)).toBeNull();
    expect(hitTestProjectedParts(list, 28, 12 + 4, 3)).toBe('arm');
  });

  it('is exact for concave shapes (crescent notch misses)', () => {
    const moon = part('moon', 'moon', { radius: 20, roundness: 0.5, halfThickness: 5, innerRadius: 16, cutOffset: 9 });
    const list = projectParts([moon], 'front');
    expect(hitTestProjectedParts(list, -15, 0)).toBe('moon'); // thick part of the crescent
    expect(hitTestProjectedParts(list, 9, 0)).toBeNull(); // inside the carved-out bite
  });

  it('hits rotated geometry where it really is, not in the unrotated footprint', () => {
    const rotated = part('r', 'roundedBox', { radius: 20, height: 4, roundness: 0.5, halfThickness: 4 }, { rotation: [0, 0, Math.PI / 2] });
    const list = projectParts([rotated], 'front');
    expect(hitTestProjectedParts(list, 0, 17)).toBe('r'); // now tall
    expect(hitTestProjectedParts(list, 17, 0)).toBeNull(); // used to be wide
  });

  it('hits mirrored copies in Front view', () => {
    const lobe = part('lobe', 'circle', { radius: 6, roundness: 1, halfThickness: 5 }, { position: [22, 10, 0] }, { mirrorX: true });
    const list = projectParts([lobe], 'front');
    expect(hitTestProjectedParts(list, 22, 10)).toBe('lobe');
    expect(hitTestProjectedParts(list, -22, 10)).toBe('lobe');
    expect(hitTestProjectedParts(list, 0, 10)).toBeNull();
  });

  it('hits in the Side view along Z', () => {
    const list = projectParts([body], 'side');
    expect(hitTestProjectedParts(list, 7, 12)).toBe('body');
    expect(hitTestProjectedParts(list, 9, 12)).toBeNull();
  });

  it('memoises per part and keeps bounds consistent with pieces', () => {
    const a = projectPart(body, 'front');
    expect(projectPart(body, 'front')).toBe(a);
    const all = a.bodies.flatMap((b) => b.pieces.flat());
    const bb = boundsOfPoints(all);
    expect(a.bounds.minU).toBeCloseTo(bb.minX, 9);
    expect(a.bounds.maxV).toBeCloseTo(bb.maxY, 9);
  });
});
