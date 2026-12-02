import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAMERA_FOV_DEG,
  VIEW_PRESET_POSES,
  createOrthographicCamera,
  createPerspectiveCamera,
  distanceForHalfHeight,
  easeInOutCubic,
  halfHeightForDistance,
  setOrthographicFrustum,
  shortestAngleDelta,
  sphericalToPosition,
} from './cameraPresets';

function ndcY(camera: THREE.Camera, world: THREE.Vector3): number {
  return world.clone().project(camera).y;
}

describe('studio camera presets & projection parity', () => {
  it('orthographic half-height exactly matches perspective apparent size', () => {
    const distance = 200;
    const fov = CAMERA_FOV_DEG;
    const halfHeight = halfHeightForDistance(distance, fov);
    expect(halfHeight).toBeCloseTo(distance * Math.tan(THREE.MathUtils.degToRad(fov / 2)), 9);

    const persp = createPerspectiveCamera(800, 600, fov);
    persp.position.set(0, 0, distance);
    persp.lookAt(0, 0, 0);
    persp.updateMatrixWorld();

    const ortho = createOrthographicCamera(800, 600, halfHeight);
    ortho.position.set(0, 0, distance);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();

    for (const fraction of [0.2, 0.5, 0.9]) {
      const y = halfHeight * fraction;
      const p = ndcY(persp, new THREE.Vector3(0, y, 0));
      const o = ndcY(ortho, new THREE.Vector3(0, y, 0));
      expect(p).toBeCloseTo(o, 5);
      expect(p).toBeCloseTo(fraction, 5);
    }
  });

  it('distanceForHalfHeight inverts halfHeightForDistance', () => {
    for (const distance of [70, 128, 400]) {
      const half = halfHeightForDistance(distance);
      expect(distanceForHalfHeight(half)).toBeCloseTo(distance, 6);
    }
  });

  it('keeps the same apparent size when the projection mode is switched', () => {
    const distance = 150;
    const halfHeight = halfHeightForDistance(distance);
    const persp = createPerspectiveCamera(768, 1024);
    persp.position.set(0, 0, distance);
    persp.lookAt(0, 0, 0);
    persp.updateMatrixWorld();
    const ortho = createOrthographicCamera(768, 1024, halfHeight);
    ortho.position.copy(persp.position);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();

    const sample = new THREE.Vector3(20, 30, 0);
    expect(ndcY(persp, sample)).toBeCloseTo(ndcY(ortho, sample), 5);

    // Re-sizing the ortho frustum keeps the aspect ratio.
    setOrthographicFrustum(ortho, 512, 512, halfHeight);
    expect((ortho.right - ortho.left) / (ortho.top - ortho.bottom)).toBeCloseTo(1, 6);
  });

  it('places each orientation preset on the correct world axis', () => {
    const target: [number, number, number] = [0, 10, 0];
    const r = 120;
    const pos = (preset: keyof typeof VIEW_PRESET_POSES): THREE.Vector3 => {
      const pose = VIEW_PRESET_POSES[preset];
      const [x, y, z] = sphericalToPosition(target, pose.theta, pose.phi, r);
      return new THREE.Vector3(x, y, z);
    };

    expect(pos('front').z).toBeGreaterThan(r * 0.9);
    expect(Math.abs(pos('front').x)).toBeLessThan(1e-6);
    expect(pos('back').z).toBeLessThan(-r * 0.9);
    expect(pos('right').x).toBeGreaterThan(r * 0.9);
    expect(pos('right').z).toBeCloseTo(0, 6);
    expect(pos('left').x).toBeLessThan(-r * 0.9);
    expect(pos('top').y).toBeGreaterThan(10 + r * 0.9);
    expect(pos('threeQuarter').x).toBeGreaterThan(0);
    expect(pos('threeQuarter').z).toBeGreaterThan(0);
  });

  it('eases with a symmetric curve and takes the short way around the sphere', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 9);
    expect(easeInOutCubic(0.25) + easeInOutCubic(0.75)).toBeCloseTo(1, 9);

    expect(shortestAngleDelta(3, -3)).toBeCloseTo(Math.PI * 2 - 6, 9);
    expect(shortestAngleDelta(-3, 3)).toBeCloseTo(6 - Math.PI * 2, 9);
    expect(shortestAngleDelta(0.2, 0.5)).toBeCloseTo(0.3, 9);
  });
});
