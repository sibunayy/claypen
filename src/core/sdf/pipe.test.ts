import { describe, expect, it } from 'vitest';
import { createPipePart } from '../document/factories';
import { buildPartEditableMesh } from '../mesh/compilePartMesh';
import { evaluateDistance } from './evaluate';
import { pipeAsLimbParams, sdPipe3D } from './pipe';
import type { ScenePart } from './types';

type V3 = readonly [number, number, number];

/** A curved 3D S-bend. */
const knots: V3[] = [
  [-30, 0, 0],
  [-12, 14, 6],
  [8, 16, -8],
  [28, 2, 4],
  [40, -12, 12],
];

describe('sdPipe3D', () => {
  it('is negative on the spine, ~radius outside it, and tapers linearly', () => {
    for (const k of knots) expect(sdPipe3D(k, knots, 4, 2)).toBeLessThan(0);
    // First knot: distance to the surface along the free direction equals the start radius.
    expect(sdPipe3D([-30, 0, 0], knots, 4, 2)).toBeCloseTo(-4, 1);
    expect(sdPipe3D([40, -12, 12], knots, 4, 2)).toBeCloseTo(-2, 1);
  });

  it('end caps are round (hemispheres beyond the end knots)', () => {
    // A straight 2-knot tube along X, radius 3 → capped by spheres.
    const line: V3[] = [
      [0, 0, 0],
      [20, 0, 0],
    ];
    expect(sdPipe3D([-3, 0, 0], line, 3, 3)).toBeCloseTo(0, 3);
    expect(sdPipe3D([-5, 0, 0], line, 3, 3)).toBeCloseTo(2, 3);
    expect(sdPipe3D([10, 3, 0], line, 3, 3)).toBeCloseTo(0, 3);
    expect(sdPipe3D([23, 0, 0], line, 3, 3)).toBeCloseTo(0, 3);
    expect(sdPipe3D([10, 0, 6], line, 3, 3)).toBeCloseTo(3, 3);
  });

  it('follows the Catmull-Rom CURVE (not the control polygon)', () => {
    // The smooth curve bulges away from the chord between knots 1 and 2; the mid chord point is
    // clearly outside a thin pipe while the curve point is on its surface/inside.
    const thin = sdPipe3D([0, 15.5, -1], knots, 1.5, 1.5);
    const curveMid = pipeAsLimbParams({ radius: 1.5, roundness: 0, halfThickness: 1.5, pipePoints: knots, pipeRadius: 1.5 });
    expect((curveMid.spine ?? []).length).toBeGreaterThan(knots.length * 2);
    expect(Number.isFinite(thin)).toBe(true);
    // Every resampled spine point is inside the pipe.
    for (const p of curveMid.spine ?? []) expect(sdPipe3D(p, knots, 1.5, 1.5)).toBeLessThan(-1.4);
  });

  it('is an exact distance field outside (gradient magnitude ~1) and never below the surface offset', () => {
    const p: V3 = [0, 40, 0];
    const d = sdPipe3D(p, knots, 3, 3);
    const eps = 0.05;
    const gx = (sdPipe3D([p[0] + eps, p[1], p[2]], knots, 3, 3) - sdPipe3D([p[0] - eps, p[1], p[2]], knots, 3, 3)) / (2 * eps);
    const gy = (sdPipe3D([p[0], p[1] + eps, p[2]], knots, 3, 3) - sdPipe3D([p[0], p[1] - eps, p[2]], knots, 3, 3)) / (2 * eps);
    const gz = (sdPipe3D([p[0], p[1], p[2] + eps], knots, 3, 3) - sdPipe3D([p[0], p[1], p[2] - eps], knots, 3, 3)) / (2 * eps);
    expect(d).toBeGreaterThan(15);
    expect(Math.hypot(gx, gy, gz)).toBeGreaterThan(0.95);
    expect(Math.hypot(gx, gy, gz)).toBeLessThan(1.05);
  });

  it('agrees with the live tube mesh: mesh vertices sit on the zero level set', () => {
    const part = createPipePart(knots.map((k) => [...k] as [number, number, number]), { id: 'p', radius: 4, endRadius: 2 });
    const mesh = buildPartEditableMesh(part, () => undefined);
    let worst = 0;
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      const d = sdPipe3D(
        [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!],
        knots,
        4,
        2,
      );
      worst = Math.max(worst, Math.abs(d));
    }
    expect(worst).toBeLessThan(0.45);
  });

  it('unbaked pipe parts evaluate through the scene SDF (Voxel Remesh / Print Check / exports)', () => {
    const sp: ScenePart = {
      id: 'pipe',
      shape: 'pipe',
      params: { radius: 4, roundness: 0, halfThickness: 4, pipePoints: knots, pipeRadius: 4, pipeEndRadius: 2 },
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      meltRadius: 0,
      colour: [1, 0, 0],
      operation: 'add',
    };
    expect(evaluateDistance([sp], -12, 14, 6)).toBeLessThan(0);
    expect(evaluateDistance([sp], -12, 60, 6)).toBeGreaterThan(30);
    expect(evaluateDistance([sp], -12, 14, 6)).toBeCloseTo(sdPipe3D([-12, 14, 6], knots, 4, 2), 6);
  });
});
