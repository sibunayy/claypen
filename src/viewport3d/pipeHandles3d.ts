// 3D Pipe helpers drawn over the clay: editable knot handles for the selected pipe (a high-contrast
// sphere per knot joined by a thin guide spline, always on top) and the live tube preview shown
// while a new pipe is being drawn.
//
// Everything is plain Three.js objects owned by the controller: `dispose()` frees every geometry and
// material and removes the group, and the controller builds a fresh instance on
// `webglcontextrestored`. There is no animation loop: the controller renders on demand.

import * as THREE from 'three';
import type { Vec3 } from '../core/geometry/transforms';
import { buildTubeEditableMesh, dedupe, sampleSpine } from '../core/mesh/tubeMesh';

/** Knot handles grow with the clay's size on screen: constant px so they stay easy to hit. */
const KNOT_RADIUS_PX = 9;
const KNOT_HALO_PX = 14;
/** Touch reach of one knot (CSS px): ≥ 44 pt target. */
export const KNOT_HIT_RADIUS_PX = 24;
const MAX_KNOTS = 48;
const PREVIEW_RADIAL = 14;

function neverPick(o: THREE.Object3D, order: number): void {
  o.raycast = () => undefined;
  o.renderOrder = order;
}

export class PipeHandles3D {
  private readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly sphere = new THREE.SphereGeometry(1, 16, 12);
  private readonly haloMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly coreMat = new THREE.MeshBasicMaterial({
    color: 0xd2703f,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly lineMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.6,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly previewMat = new THREE.MeshStandardMaterial({
    color: 0xe05a47,
    roughness: 0.6,
    metalness: 0,
    transparent: true,
    opacity: 0.78,
  });
  private readonly halos: THREE.InstancedMesh;
  private readonly cores: THREE.InstancedMesh;
  private line: THREE.Line | null = null;
  private preview: THREE.Mesh | null = null;
  private knots: Vec3[] = [];
  private disposed = false;
  private readonly _v = new THREE.Vector3();
  private readonly _m = new THREE.Matrix4();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'pipe-handles';
    this.halos = new THREE.InstancedMesh(this.sphere, this.haloMat, MAX_KNOTS);
    this.cores = new THREE.InstancedMesh(this.sphere, this.coreMat, MAX_KNOTS);
    for (const m of [this.halos, this.cores]) {
      m.count = 0;
      m.frustumCulled = false;
      this.group.add(m);
    }
    neverPick(this.halos, 21);
    neverPick(this.cores, 22);
    this.group.visible = true;
    scene.add(this.group);
  }

  get knotCount(): number {
    return this.knots.length;
  }

  /** World position of knot `i` (a copy), or null. */
  knotWorld(i: number): Vec3 | null {
    const k = this.knots[i];
    return k ? [k[0], k[1], k[2]] : null;
  }

  /** Shows handles + guide spline for a pipe whose knots (world space) are `worldKnots`; null hides them. */
  setKnots(worldKnots: readonly Vec3[] | null): void {
    if (this.disposed) return;
    this.knots = worldKnots ? worldKnots.slice(0, MAX_KNOTS).map((k): Vec3 => [k[0], k[1], k[2]]) : [];
    this.halos.count = this.knots.length;
    this.cores.count = this.knots.length;

    if (this.line) {
      this.group.remove(this.line);
      this.line.geometry.dispose();
      this.line = null;
    }
    if (this.knots.length >= 2) {
      const control = dedupe(this.knots, false);
      const curve = control.length >= 2 ? sampleSpine(control, false, 3) : control;
      const pos = new Float32Array(curve.length * 3);
      curve.forEach((p, i) => {
        pos[i * 3] = p[0];
        pos[i * 3 + 1] = p[1];
        pos[i * 3 + 2] = p[2];
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const line = new THREE.Line(geo, this.lineMat);
      line.frustumCulled = false;
      neverPick(line, 20);
      this.line = line;
      this.group.add(line);
    }
  }

  /** Re-sizes every knot so it keeps a constant on-screen size. Call once per frame before render. */
  update(camera: THREE.Camera, viewportHeightPx: number): void {
    if (this.disposed || this.knots.length === 0 || viewportHeightPx <= 0) return;
    for (let i = 0; i < this.knots.length; i++) {
      const k = this.knots[i]!;
      const perPx = this.worldPerPixel(camera, k, viewportHeightPx);
      this._m.makeScale(KNOT_HALO_PX * perPx, KNOT_HALO_PX * perPx, KNOT_HALO_PX * perPx).setPosition(k[0], k[1], k[2]);
      this.halos.setMatrixAt(i, this._m);
      this._m.makeScale(KNOT_RADIUS_PX * perPx, KNOT_RADIUS_PX * perPx, KNOT_RADIUS_PX * perPx).setPosition(k[0], k[1], k[2]);
      this.cores.setMatrixAt(i, this._m);
    }
    this.halos.instanceMatrix.needsUpdate = true;
    this.cores.instanceMatrix.needsUpdate = true;
  }

  private worldPerPixel(camera: THREE.Camera, at: Vec3, viewportHeightPx: number): number {
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const o = camera as THREE.OrthographicCamera;
      return (o.top - o.bottom) / (Math.max(0.01, o.zoom) * viewportHeightPx);
    }
    const p = camera as THREE.PerspectiveCamera;
    const d = this._v.set(at[0], at[1], at[2]).distanceTo(camera.position);
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(p.fov * 0.5))) / viewportHeightPx;
  }

  /** Index of the knot within `KNOT_HIT_RADIUS_PX` of a client point (nearest wins), or -1. */
  hitTest(clientX: number, clientY: number, camera: THREE.Camera, rect: DOMRect): number {
    if (this.disposed || this.knots.length === 0 || rect.width <= 0 || rect.height <= 0) return -1;
    let best = -1;
    let bestD = KNOT_HIT_RADIUS_PX;
    for (let i = 0; i < this.knots.length; i++) {
      const k = this.knots[i]!;
      const ndc = this._v.set(k[0], k[1], k[2]).project(camera);
      if (ndc.z > 1) continue;
      const sx = rect.left + (ndc.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-ndc.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Live tube while drawing (world-space points); null removes it. */
  setPreview(points: readonly Vec3[] | null, radius: number, endRadius: number): void {
    if (this.disposed) return;
    if (this.preview) {
      this.group.remove(this.preview);
      this.preview.geometry.dispose();
      this.preview = null;
    }
    if (!points || points.length < 2) return;
    const m = buildTubeEditableMesh(points, radius, endRadius, PREVIEW_RADIAL, '#E05A47');
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
    geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
    const mesh = new THREE.Mesh(geo, this.previewMat);
    mesh.frustumCulled = false;
    neverPick(mesh, 5);
    this.preview = mesh;
    this.group.add(mesh);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.line) {
      this.group.remove(this.line);
      this.line.geometry.dispose();
      this.line = null;
    }
    if (this.preview) {
      this.group.remove(this.preview);
      this.preview.geometry.dispose();
      this.preview = null;
    }
    this.halos.dispose();
    this.cores.dispose();
    this.sphere.dispose();
    this.haloMat.dispose();
    this.coreMat.dispose();
    this.lineMat.dispose();
    this.previewMat.dispose();
    this.scene.remove(this.group);
    this.knots = [];
  }
}
