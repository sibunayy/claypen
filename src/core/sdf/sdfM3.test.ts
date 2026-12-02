import { describe, expect, it } from 'vitest';
import { cleanupContour } from '../geometry/polygonCleanup';
import type { Vec2 } from '../geometry/transforms';
import { buildSceneChunks } from '../mesher/chunkManager';
import { computePartBounds, computeSceneBounds, evaluateDistance, evaluateScene } from './evaluate';
import { sdLimb3D } from './limb';
import { sdPolygon2D } from './polygon';
import { evaluateShape2D, extrudeShape3D, profileScaleAt, resolveSideProfile } from './primitives';
import { sdSmile3D } from './smile';
import type { ScenePart, ShapeKind, ShapeParams } from './types';

const CLAY: readonly [number, number, number] = [0.78, 0.4, 0.22];
const IDENT = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } as const;

function part(
  id: string,
  shape: ShapeKind,
  params: ShapeParams,
  extra: Partial<ScenePart> = {},
): ScenePart {
  return {
    id,
    shape,
    params,
    transform: IDENT,
    meltRadius: 2,
    colour: CLAY,
    operation: 'add',
    ...extra,
  };
}

/** Every mesh edge shared by exactly two triangles after welding coincident vertices. */
function expectWatertight(parts: readonly ScenePart[], voxel: number): number {
  const res = buildSceneChunks(parts, voxel);
  expect(res.chunks.length).toBeGreaterThan(0);
  const weld = new Map<string, number>();
  const edges = new Map<string, number>();
  const id = (x: number, y: number, z: number): number => {
    const k = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let v = weld.get(k);
    if (v === undefined) {
      v = weld.size;
      weld.set(k, v);
    }
    return v;
  };
  let tris = 0;
  for (const c of res.chunks) {
    for (let t = 0; t < c.indices.length; t += 3) {
      const g = [0, 1, 2].map((o) => {
        const i = (c.indices[t + o] ?? 0) * 3;
        return id(c.positions[i] ?? 0, c.positions[i + 1] ?? 0, c.positions[i + 2] ?? 0);
      });
      tris++;
      for (let e = 0; e < 3; e++) {
        const a = g[e] ?? 0;
        const b = g[(e + 1) % 3] ?? 0;
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
  }
  expect(edges.size).toBeGreaterThan(0);
  for (const n of edges.values()) expect(n).toBe(2);
  return tris;
}

describe('freehand polygon SDF', () => {
  const square: Vec2[] = [
    [-10, -10],
    [10, -10],
    [10, 10],
    [-10, 10],
  ];

  it('is the exact signed distance to a simple polygon (either winding)', () => {
    const cw = square.slice().reverse();
    for (const poly of [square, cw]) {
      expect(sdPolygon2D(0, 0, poly)).toBeCloseTo(-10, 9);
      expect(sdPolygon2D(10, 0, poly)).toBeCloseTo(0, 9);
      expect(sdPolygon2D(13, 0, poly)).toBeCloseTo(3, 9);
      expect(sdPolygon2D(13, 14, poly)).toBeCloseTo(5, 9); // corner distance
      expect(sdPolygon2D(-7, 2, poly)).toBeCloseTo(-3, 9);
    }
  });

  it('handles concave polygons (notch is outside)', () => {
    const cShape: Vec2[] = [
      [0, 0],
      [30, 0],
      [30, 10],
      [10, 10],
      [10, 20],
      [30, 20],
      [30, 30],
      [0, 30],
    ];
    expect(sdPolygon2D(5, 15, cShape)).toBeLessThan(0);
    expect(sdPolygon2D(20, 15, cShape)).toBeGreaterThan(0);
    expect(sdPolygon2D(20, 15, cShape)).toBeCloseTo(5, 9);
  });

  it('extrudes with its contour as the exact silhouette and a rounded bevel', () => {
    const p = part('fh', 'freehand', { radius: 14, roundness: 2, halfThickness: 8, contour: square });
    // mid-plane silhouette at the contour
    expect(extrudeShape3D('freehand', 10, 0, 0, p.params)).toBeCloseTo(0, 6);
    expect(extrudeShape3D('freehand', 0, 0, 0, p.params)).toBeLessThan(-5);
    expect(extrudeShape3D('freehand', 10.5, 0, 0, p.params)).toBeGreaterThan(0.3);
    // front/back faces at ±halfThickness
    expect(extrudeShape3D('freehand', 0, 0, 8, p.params)).toBeCloseTo(0, 6);
    expect(extrudeShape3D('freehand', 0, 0, -8, p.params)).toBeCloseTo(0, 6);
    // corner bevel: the true box corner is outside the rounded clay
    expect(extrudeShape3D('freehand', 10, 10, 8, p.params)).toBeGreaterThan(0.5);
  });

  it('meshes a cleaned, lobed (concave) contour watertight, rotated in 3D', () => {
    const blob: Vec2[] = Array.from({ length: 40 }, (_, i): Vec2 => {
      const a = (i / 40) * Math.PI * 2;
      const r = 14 + 3 * Math.sin(a * 3);
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    const contour = cleanupContour(blob).contour;
    const parts = [
      part('blob', 'freehand', { radius: 17, roundness: 2, halfThickness: 7, contour }, {
        transform: { position: [0, 18, 0], rotation: [0.2, 0.3, 0.1], scale: [1, 1, 1] },
      }),
    ];
    const tris = expectWatertight(parts, 1.2);
    expect(tris).toBeGreaterThan(300);
  });
});

describe('limb SDF', () => {
  const spine: Array<[number, number, number]> = [
    [0, 10, 0],
    [10, 18, 3],
    [20, 20, 6],
    [30, 14, 6],
  ];
  const params: ShapeParams = {
    radius: 5,
    roundness: 0,
    halfThickness: 5,
    spine,
    startThickness: 10,
    endThickness: 4,
    roundCaps: true,
  };

  /** Brute force: union of spheres swept along the tapered polyline. */
  function bruteForce(x: number, y: number, z: number): number {
    const lens: number[] = [0];
    for (let i = 1; i < spine.length; i++) {
      const a = spine[i - 1] as [number, number, number];
      const b = spine[i] as [number, number, number];
      lens.push((lens[i - 1] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    const total = lens[lens.length - 1] ?? 1;
    let best = Infinity;
    for (let i = 0; i + 1 < spine.length; i++) {
      const a = spine[i] as [number, number, number];
      const b = spine[i + 1] as [number, number, number];
      for (let k = 0; k <= 400; k++) {
        const t = k / 400;
        const s = ((lens[i] ?? 0) + ((lens[i + 1] ?? 0) - (lens[i] ?? 0)) * t) / total;
        const r = 5 + (2 - 5) * s;
        const d =
          Math.hypot(x - (a[0] + (b[0] - a[0]) * t), y - (a[1] + (b[1] - a[1]) * t), z - (a[2] + (b[2] - a[2]) * t)) - r;
        if (d < best) best = d;
      }
    }
    return best;
  }

  it('matches the exact swept-sphere distance outside the limb', () => {
    const samples: Array<[number, number, number]> = [
      [-8, 10, 0],
      [5, 30, 2],
      [18, 5, 10],
      [38, 14, 6],
      [15, 19, -12],
      [25, 25, 20],
    ];
    for (const [x, y, z] of samples) {
      const exact = bruteForce(x, y, z);
      expect(exact).toBeGreaterThan(0);
      expect(sdLimb3D(x, y, z, params)).toBeCloseTo(exact, 1);
    }
  });

  it('is negative inside, tapered thick→thin, with round caps', () => {
    expect(sdLimb3D(0, 10, 0, params)).toBeCloseTo(-5, 3); // spine start: radius 5
    expect(sdLimb3D(30, 14, 6, params)).toBeCloseTo(-2, 3); // spine end: radius 2
    expect(sdLimb3D(0, 10 + 4.9, 0, params)).toBeLessThan(0); // near start surface, thick
    expect(sdLimb3D(30, 14 + 3, 6, params)).toBeGreaterThan(0); // same offset at the thin end is outside
    expect(sdLimb3D(-4, 10, 0, params)).toBeLessThan(0); // cap bulges beyond the first point
  });

  it('flat caps trim the ends at the spine points', () => {
    const flat = { ...params, roundCaps: false };
    expect(sdLimb3D(-3, 10, 0, flat)).toBeGreaterThan(0);
    expect(sdLimb3D(-3, 10, 0, params)).toBeLessThan(0);
    expect(sdLimb3D(5, 14, 1.5, flat)).toBeLessThan(0);
  });

  it('meshes a tapered limb watertight', () => {
    const tris = expectWatertight([part('limb', 'limb', params)], 1.0);
    expect(tris).toBeGreaterThan(400);
  });

  it('survives degenerate spines', () => {
    const one: ShapeParams = { ...params, spine: [[0, 0, 0]] };
    expect(sdLimb3D(0, 0, 0, one)).toBeLessThan(0);
    const none: ShapeParams = { ...params, spine: [] };
    expect(sdLimb3D(0, 0, 0, none)).toBeGreaterThan(100);
    const overlap: ShapeParams = { ...params, spine: [[0, 0, 0], [0, 0, 0], [8, 0, 0]] };
    expect(Number.isFinite(sdLimb3D(2, 1, 0, overlap))).toBe(true);
  });
});

describe('eyes SDF', () => {
  const eyeParams: ShapeParams = {
    radius: 4.5,
    roundness: 0,
    halfThickness: 4.5,
    eyeSpacing: 18,
    eyeRadius: 4.5,
    eyeInset: 1.5,
    pupilColour: [0.05, 0.1, 0.9],
  };
  const eyes = part('eyes', 'eyes', eyeParams, {
    transform: { position: [0, 20, 10], rotation: [0, 0, 0], scale: [1, 1, 1] },
    colour: [0.95, 0.95, 0.9],
  });

  it('is exactly mirror symmetric with two separate eyes', () => {
    for (const [x, y, z] of [[3, 2, 1], [9, 1, 2], [12, -3, -1], [0, 0, 0]] as const) {
      const a = extrudeShape3D('eyes', x, y, z, eyeParams);
      const b = extrudeShape3D('eyes', -x, y, z, eyeParams);
      expect(a).toBeCloseTo(b, 12);
    }
    // inside both eye centres, outside the gap between them
    expect(extrudeShape3D('eyes', 9, 0, -1.5, eyeParams)).toBeLessThan(0);
    expect(extrudeShape3D('eyes', -9, 0, -1.5, eyeParams)).toBeLessThan(0);
    expect(extrudeShape3D('eyes', 0, 0, -1.5, eyeParams)).toBeGreaterThan(0);
    // sphere-like: surface at r from the eye centre
    expect(extrudeShape3D('eyes', 9 + 4.5, 0, -1.5, eyeParams)).toBeCloseTo(0, 6);
  });

  it('paints the pupil colour on the front of each eye only', () => {
    // front tip of the right eye in world space
    const frontZ = 10 + -1.5 + 4.5 * 0.85;
    const front = evaluateScene([eyes], 9, 20, frontZ - 0.05);
    const side = evaluateScene([eyes], 9 + 4.4, 20, 10 - 1.5);
    expect(front.b).toBeGreaterThan(0.6);
    expect(front.r).toBeLessThan(0.3);
    expect(side.r).toBeGreaterThan(0.9); // plain white of the eye
    // mirrored eye gets the same pupil
    const left = evaluateScene([eyes], -9, 20, frontZ - 0.05);
    expect(left.b).toBeCloseTo(front.b, 6);
  });

  it('meshes the eye pair watertight', () => {
    const tris = expectWatertight([eyes], 0.9);
    expect(tris).toBeGreaterThan(200);
  });
});

describe('smile SDF (ribbon & crease)', () => {
  const smileParams: ShapeParams = {
    radius: 3,
    roundness: 0,
    halfThickness: 3,
    smileStart: [-9, 2, 0],
    smileControl: [0, -8, 0],
    smileEnd: [9, 2, 0],
    smileThickness: 3.2,
    smileMode: 'ribbon',
  };

  it('is a constant-radius tube along the bezier arc', () => {
    // arc midpoint (t=.5): y = .25*2 + .5*-8 + .25*2 = -3
    expect(sdSmile3D(0, -3, 0, smileParams)).toBeCloseTo(-1.6, 2);
    expect(sdSmile3D(0, -3 - 1.6, 0, smileParams)).toBeCloseTo(0, 1);
    expect(sdSmile3D(-9, 2, 0, smileParams)).toBeCloseTo(-1.6, 2); // endpoint
    expect(sdSmile3D(0, 6, 0, smileParams)).toBeGreaterThan(5);
  });

  it('ribbon adds raised clay: bumps out of a flat face and meshes watertight', () => {
    const slab = part('slab', 'roundedBox', { radius: 20, height: 16, roundness: 1.5, halfThickness: 6 });
    const ribbon = part('rib', 'smile', smileParams, {
      transform: { position: [0, 0, 6], rotation: [0, 0, 0], scale: [1, 1, 1] },
      meltRadius: 1,
      operation: 'add',
    });
    // Just above the slab face at the arc: only the ribbon is there.
    expect(evaluateDistance([slab], 0, -3, 7.2)).toBeGreaterThan(1);
    expect(evaluateDistance([slab, ribbon], 0, -3, 7.2)).toBeLessThan(0);
    expectWatertight([ribbon], 0.8);
  });

  it('crease carves a groove into the surface', () => {
    const slab = part('slab', 'roundedBox', { radius: 20, height: 16, roundness: 1.5, halfThickness: 6 });
    const crease = part(
      'crease',
      'smile',
      { ...smileParams, smileMode: 'crease' },
      {
        transform: { position: [0, 0, 6], rotation: [0, 0, 0], scale: [1, 1, 1] },
        meltRadius: 0.8,
        operation: 'subtract',
      },
    );
    // Slightly below the face, along the arc: clay before, empty after.
    expect(evaluateDistance([slab], 0, -3, 5.4)).toBeLessThan(0);
    expect(evaluateDistance([slab, crease], 0, -3, 5.4)).toBeGreaterThan(0);
    // Away from the arc the face is untouched.
    expect(evaluateDistance([slab, crease], 0, 10, 5.4)).toBeLessThan(0);
    expect(evaluateDistance([slab, crease], 0, 10, 5.4)).toBeCloseTo(evaluateDistance([slab], 0, 10, 5.4), 3);
  });
});

describe('side thickness profiling (taper & asymmetric thickness)', () => {
  const base: ShapeParams = { radius: 20, height: 12, roundness: 2, halfThickness: 10 };

  /** Distance from the Z axis to the silhouette along +X at height z (bisection on the SDF). */
  function widthAt(params: ShapeParams, z: number, kind: ShapeKind = 'roundedBox'): number {
    let lo = 0;
    let hi = 80;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (extrudeShape3D(kind, mid, 0, z, params) < 0) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Z extent along +Z / -Z at the centre axis. */
  function zExtent(params: ShapeParams, dir: 1 | -1): number {
    let lo = 0;
    let hi = 60;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (extrudeShape3D('roundedBox', 0, 0, dir * mid, params) < 0) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  it('without any profile params the field equals the original M2 extrusion exactly', () => {
    const kinds: ShapeKind[] = ['circle', 'roundedBox', 'star', 'heart', 'egg', 'capsule', 'triangle', 'drop', 'moon'];
    for (const kind of kinds) {
      const params: ShapeParams = { radius: 14, height: 9, roundness: 3, halfThickness: 7 };
      const bevel = Math.max(0, params.roundness);
      for (const [x, y, z] of [[3, 2, 1], [12, -4, 6], [-8, 9, -3], [20, 0, 0]] as const) {
        // Independent re-implementation of the pre-M3 extrusion formula.
        const d2 = evaluateShape2D(kind, x, y, params);
        const b3 = kind === 'roundedBox' ? Math.min(bevel, params.halfThickness * 0.85) : bevel;
        const d2a = kind === 'roundedBox' ? d2 + b3 : d2;
        const dz = Math.abs(z) - Math.max(0.1, params.halfThickness - b3);
        const reference =
          Math.hypot(Math.max(d2a, 0), Math.max(dz, 0)) + Math.min(Math.max(d2a, dz), 0) - b3;
        expect(extrudeShape3D(kind, x, y, z, params)).toBe(reference);
      }
    }
    // Byte-identical to M2: a profile-free part == the same part with explicit zero tapers.
    const plain = extrudeShape3D('roundedBox', 17, 3, 6, base);
    const zeroTaper = extrudeShape3D('roundedBox', 17, 3, 6, { ...base, frontTaper: 0, backTaper: 0 });
    expect(zeroTaper).toBeCloseTo(plain, 12);
    const sameThickness = extrudeShape3D('roundedBox', 17, 3, 6, { ...base, frontThickness: 10, backThickness: 10 });
    expect(sameThickness).toBeCloseTo(plain, 9);
  });

  it('front taper narrows the silhouette toward +Z; back taper toward -Z', () => {
    const front = { ...base, frontTaper: 0.4 };
    const w0 = widthAt(front, 0);
    const wFront = widthAt(front, 8);
    const wBack = widthAt(front, -8);
    expect(w0).toBeGreaterThan(19);
    expect(wFront).toBeLessThan(w0 * 0.8);
    expect(wBack).toBeGreaterThan(w0 * 0.97); // back untouched
    const back = { ...base, backTaper: 0.4 };
    expect(widthAt(back, -8)).toBeLessThan(widthAt(back, 0) * 0.8);
    expect(widthAt(back, 8)).toBeGreaterThan(widthAt(back, 0) * 0.97);
  });

  it('negative taper flares the clay outward', () => {
    const flare = { ...base, frontTaper: -0.4 };
    expect(widthAt(flare, 8)).toBeGreaterThan(widthAt(flare, 0) * 1.2);
  });

  it('follows the declared silhouette scale curve', () => {
    const params = { ...base, frontTaper: 0.3, backTaper: -0.2 };
    const profile = resolveSideProfile(params);
    for (const z of [-9, -4, 0, 5, 9]) {
      const w = widthAt(params, z);
      const expected = widthAt(base, 0) * profileScaleAt(profile, z);
      // d is approximate under taper (Lipschitz-scaled) but the zero crossing is exact.
      expect(w).toBeGreaterThan(expected - 2.2);
      expect(w).toBeLessThan(expected + 0.25);
    }
  });

  it('asymmetric front/back thickness moves each face independently', () => {
    const p = { ...base, frontThickness: 14, backThickness: 5 };
    expect(zExtent(p, 1)).toBeCloseTo(14, 1);
    expect(zExtent(p, -1)).toBeCloseTo(5, 1);
    // falls back to halfThickness when one side is omitted
    const onlyFront = { ...base, frontThickness: 16 };
    expect(zExtent(onlyFront, 1)).toBeCloseTo(16, 1);
    expect(zExtent(onlyFront, -1)).toBeCloseTo(10, 1);
  });

  it('keeps the profiled field meshable (watertight)', () => {
    const profiled = part('tap', 'roundedBox', { ...base, frontTaper: 0.35, backTaper: 0.15, frontThickness: 12, backThickness: 8 }, {
      transform: { position: [0, 16, 0], rotation: [0.1, 0.2, 0], scale: [1, 1, 1] },
    });
    expectWatertight([profiled], 1.4);
  });
});

describe('bounds', () => {
  it('computePartBounds is tight for rotated freehand / limb / eyes / smile', () => {
    const contour: Vec2[] = [
      [-10, -4],
      [10, -4],
      [10, 4],
      [-10, 4],
    ];
    const fh = part('fh', 'freehand', { radius: 11, roundness: 1, halfThickness: 5, contour }, {
      transform: { position: [5, 10, -2], rotation: [0, 0, Math.PI / 2], scale: [1, 1, 1] },
    });
    const b = computePartBounds(fh);
    // 90° about Z swaps X and Y extents (±10 → Y, ±4 → X)
    expect(b.minX).toBeCloseTo(5 - 4, 6);
    expect(b.maxX).toBeCloseTo(5 + 4, 6);
    expect(b.minY).toBeCloseTo(10 - 10, 6);
    expect(b.maxY).toBeCloseTo(10 + 10, 6);
    expect(b.minZ).toBeCloseTo(-2 - 5, 6);
    expect(b.maxZ).toBeCloseTo(-2 + 5, 6);

    const limb = part('l', 'limb', {
      radius: 3, roundness: 0, halfThickness: 3,
      spine: [[0, 0, 0], [20, 0, 0]], startThickness: 6, endThickness: 6,
    });
    const lb = computePartBounds(limb);
    expect(lb.minX).toBeCloseTo(-3, 6);
    expect(lb.maxX).toBeCloseTo(23, 6);
    expect(lb.maxY).toBeCloseTo(3, 6);

    const eyes = part('e', 'eyes', { radius: 4, roundness: 0, halfThickness: 4, eyeSpacing: 20, eyeRadius: 4, eyeInset: 1 });
    const eb = computePartBounds(eyes);
    expect(eb.maxX).toBeCloseTo(14, 6);
    expect(eb.minX).toBeCloseTo(-14, 6);
    expect(eb.maxZ).toBeCloseTo(-1 + 4 * 0.85, 6);

    const smile = part('s', 'smile', {
      radius: 3, roundness: 0, halfThickness: 3,
      smileStart: [-8, 0, 0], smileControl: [0, -10, 4], smileEnd: [8, 0, 0], smileThickness: 2,
    });
    const sb = computePartBounds(smile);
    expect(sb.minX).toBeCloseTo(-9, 6);
    expect(sb.maxX).toBeCloseTo(9, 6);
    expect(sb.minY).toBeCloseTo(-5 - 1, 6); // midpoint y = -5
    expect(sb.maxZ).toBeCloseTo(2 + 1, 6); // midpoint z = 0.5 * 4 = 2
  });

  it('computeSceneBounds covers all additive parts; includeSubtractive widens it', () => {
    const body = part('b', 'circle', { radius: 10, roundness: 2, halfThickness: 8 });
    const cut = part('c', 'circle', { radius: 6, roundness: 1, halfThickness: 6 }, {
      operation: 'subtract',
      transform: { position: [40, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    });
    const tight = computeSceneBounds([body, cut], 0);
    const full = computeSceneBounds([body, cut], 0, true);
    expect(tight.maxX).toBeLessThan(20);
    expect(full.maxX).toBeGreaterThan(40);
  });

  it('M2 bounds for the 9 parametric shapes are unchanged by the refactor', () => {
    const p = part('m2', 'egg', { radius: 8.5, height: 9.5, roundness: 3.5, halfThickness: 7.5 }, {
      transform: { position: [23.5, 9.5, 3], rotation: [0, 0.22, -0.26], scale: [1, 0.92, 0.94] },
      mirrorX: true,
      flattenBaseY: 0,
      meltRadius: 2.2,
    });
    const b = computeSceneBounds([p], 1.4);
    // Re-derive with the original closed-form code path.
    const lx = (8.5 + 3.5) * 1;
    const ly = (9.5 + 3.5) * 0.92;
    const lz = (7.5 + 3.5) * 0.94;
    const cy = Math.cos(0.22);
    const sy = Math.sin(0.22);
    const cz = Math.cos(-0.26);
    const sz = Math.sin(-0.26);
    const m00 = cy * cz;
    const m01 = -1 * 0 + 0 - 1 * sz; // sx=0 → -cx*sz with cx=1
    const m02 = 1 * sy * cz;
    const halfX = Math.abs(m00) * lx + Math.abs(m01) * ly + Math.abs(m02) * lz;
    const pad = 2.2 + 1.4;
    expect(b.maxX).toBeCloseTo(23.5 + halfX + pad, 9);
    expect(b.minX).toBeCloseTo(-23.5 - halfX - pad, 9);
  });
});
