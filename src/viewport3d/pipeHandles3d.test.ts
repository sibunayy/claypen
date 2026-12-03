import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../core/geometry/transforms';
import { KNOT_HIT_RADIUS_PX, PipeHandles3D } from './pipeHandles3d';

const knots: Vec3[] = [
  [-20, 10, 0],
  [0, 18, 4],
  [20, 8, -2],
];

function camera(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(35, 1.5, 1, 2000);
  cam.position.set(0, 14, 140);
  cam.lookAt(0, 12, 0);
  cam.updateMatrixWorld();
  return cam;
}

const rect = { left: 0, top: 0, width: 900, height: 600 } as DOMRect;

/** Counts `dispose` events on every geometry / material reachable from `root`. */
function trackDisposal(root: THREE.Object3D): { total: number; disposed: () => number } {
  let disposed = 0;
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    for (const res of [mesh.geometry, mesh.material].flat()) {
      if (!res || seen.has(res)) continue;
      seen.add(res);
      (res as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => disposed++);
    }
  });
  return { total: seen.size, disposed: () => disposed };
}

describe('PipeHandles3D', () => {
  it('shows one handle per knot plus a guide spline, and hides on null', () => {
    const scene = new THREE.Scene();
    const handles = new PipeHandles3D(scene);
    expect(handles.knotCount).toBe(0);
    handles.setKnots(knots);
    expect(handles.knotCount).toBe(3);
    expect(handles.knotWorld(1)).toEqual([0, 18, 4]);
    const group = scene.children[0] as THREE.Group;
    expect(group.children.some((c) => (c as THREE.Line).isLine)).toBe(true);
    handles.setKnots(null);
    expect(handles.knotCount).toBe(0);
    expect(group.children.some((c) => (c as THREE.Line).isLine)).toBe(false);
    handles.dispose();
  });

  it('hit-tests the nearest knot within a 44 pt reach, and misses far away', () => {
    const scene = new THREE.Scene();
    const handles = new PipeHandles3D(scene);
    handles.setKnots(knots);
    const cam = camera();
    const toClient = (p: Vec3): [number, number] => {
      const v = new THREE.Vector3(...p).project(cam);
      return [(v.x * 0.5 + 0.5) * rect.width, (-v.y * 0.5 + 0.5) * rect.height];
    };
    const k1 = toClient(knots[1]!);
    expect(handles.hitTest(k1[0], k1[1], cam, rect)).toBe(1);
    expect(handles.hitTest(k1[0] + KNOT_HIT_RADIUS_PX - 2, k1[1], cam, rect)).toBe(1);
    expect(handles.hitTest(k1[0] + KNOT_HIT_RADIUS_PX + 40, k1[1], cam, rect)).toBe(-1);
    expect(KNOT_HIT_RADIUS_PX * 2).toBeGreaterThanOrEqual(44);
    const k2 = toClient(knots[2]!);
    expect(handles.hitTest(k2[0] - 3, k2[1] + 2, cam, rect)).toBe(2);
    handles.dispose();
  });

  it('keeps a constant on-screen size (perspective and orthographic)', () => {
    const scene = new THREE.Scene();
    const handles = new PipeHandles3D(scene);
    handles.setKnots([[0, 0, 0]]);
    const near = camera();
    handles.update(near, 600);
    const group = scene.children[0] as THREE.Group;
    const cores = group.children.find((c) => (c as THREE.InstancedMesh).isInstancedMesh && c.renderOrder === 22) as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    cores.getMatrixAt(0, m);
    const sNear = new THREE.Vector3().setFromMatrixScale(m).x;
    const far = camera();
    far.position.set(0, 14, 280);
    far.updateMatrixWorld();
    handles.update(far, 600);
    cores.getMatrixAt(0, m);
    const sFar = new THREE.Vector3().setFromMatrixScale(m).x;
    expect(sFar / sNear).toBeGreaterThan(1.7); // twice as far -> twice the world size
    const ortho = new THREE.OrthographicCamera(-50, 50, 33, -33, 0, 1000);
    handles.update(ortho, 600);
    cores.getMatrixAt(0, m);
    expect(new THREE.Vector3().setFromMatrixScale(m).x).toBeCloseTo((66 / 600) * 9, 5);
    handles.dispose();
  });

  it('builds and clears the live tube preview', () => {
    const scene = new THREE.Scene();
    const handles = new PipeHandles3D(scene);
    const group = scene.children[0] as THREE.Group;
    const meshes = (): THREE.Mesh[] => group.children.filter((c) => (c as THREE.Mesh).isMesh && !(c as THREE.InstancedMesh).isInstancedMesh) as THREE.Mesh[];
    handles.setPreview(knots, 4, 2);
    expect(meshes()).toHaveLength(1);
    expect(meshes()[0]!.geometry.getIndex()!.count).toBeGreaterThan(300);
    handles.setPreview(knots, 4, 2); // replaced, never stacked
    expect(meshes()).toHaveLength(1);
    handles.setPreview(null, 0, 0);
    expect(meshes()).toHaveLength(0);
    handles.setPreview([[0, 0, 0]], 4, 2); // a single point is not a tube
    expect(meshes()).toHaveLength(0);
    handles.dispose();
  });

  it('dispose frees every GPU resource and removes the group; a rebuilt instance works again', () => {
    const scene = new THREE.Scene();
    const handles = new PipeHandles3D(scene);
    handles.setKnots(knots);
    handles.setPreview(knots, 4, 2);
    const group = scene.children[0] as THREE.Group;
    const tracker = trackDisposal(group);
    expect(tracker.total).toBeGreaterThanOrEqual(5);
    handles.dispose();
    expect(tracker.disposed()).toBe(tracker.total);
    expect(scene.children).toHaveLength(0);
    handles.setKnots(knots); // late calls after dispose are harmless
    expect(handles.hitTest(0, 0, camera(), rect)).toBe(-1);
    handles.dispose(); // idempotent

    // `webglcontextrestored`: the controller builds a fresh set from scratch.
    const rebuilt = new PipeHandles3D(scene);
    rebuilt.setKnots(knots);
    expect(rebuilt.knotCount).toBe(3);
    expect(scene.children).toHaveLength(1);
    rebuilt.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
