// Touch-friendly 3D transform gizmo drawn with constant apparent screen size for both
// perspective and orthographic cameras. The controller owns render invalidation; this module
// owns the handle geometry, hit proxies and drag maths.
//
// Every GPU resource (geometry / material) is tracked through the scene graph and released by
// `dispose()`; `rebuildAfterContextRestore()` rebuilds the same CPU-authored handles on a fresh
// WebGL context.

import * as THREE from 'three';
import type { WorldBounds } from '../core/sdf/bounds';
import type { Vec3 } from '../core/geometry/transforms';
import type { WorldTransformDelta } from '../core/document/groupOps';
import {
  snapAngleRad,
  snapPosition,
  translateBounds,
  type SnapGridMm,
  type SnapGuide,
} from '../core/geometry/snapping';
import type { GizmoMode } from '../store/uiStore';

export type GizmoAxis = 'x' | 'y' | 'z' | 'free';
export type GizmoHandleKind = 'move' | 'rotate' | 'scale' | 'scaleUniform';

export interface GizmoHost {
  /** World bounds of the current selection at drag start (null = no clay). */
  selectionBounds(): WorldBounds | null;
  /** World bounds of everything NOT in the selection (snap partners). */
  siblingBounds(): readonly WorldBounds[];
  snapEnabled(): boolean;
  gridMm(): SnapGridMm;
  onBegin(): void;
  onChange(delta: WorldTransformDelta, guides: readonly SnapGuide[]): void;
  onCommit(): void;
  onCancel(): void;
  requestRender(): void;
}

interface DragState {
  readonly axis: GizmoAxis;
  readonly kind: GizmoHandleKind;
  readonly pivot: THREE.Vector3;
  readonly axisDir: THREE.Vector3;
  readonly planeNormal: THREE.Vector3;
  readonly startPoint: THREE.Vector3;
  readonly startBounds: WorldBounds | null;
  readonly siblings: readonly WorldBounds[];
  readonly startAngle: number;
  readonly startRadius: number;
}

const TARGET_PX = 104;
const SHAFT = 0.62;
const AXIS_COLORS: Record<GizmoAxis, number> = {
  x: 0xe0654f,
  y: 0x7fae6a,
  z: 0x4f8fd0,
  free: 0xf2efe9,
};
const ACTIVE_COLOR = 0xffc857;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

function axisVector(axis: GizmoAxis): THREE.Vector3 {
  switch (axis) {
    case 'x':
      return new THREE.Vector3(1, 0, 0);
    case 'y':
      return new THREE.Vector3(0, 1, 0);
    case 'z':
      return new THREE.Vector3(0, 0, 1);
    default:
      return new THREE.Vector3(0, 0, 0);
  }
}

function visualMaterial(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

function hitMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
  });
}

export class Gizmo3D {
  private readonly root = new THREE.Group();
  private readonly visual = new THREE.Group();
  private readonly hitRoot = new THREE.Group();
  private readonly hitTargets: THREE.Mesh[] = [];
  private readonly visualMeshes: THREE.Mesh[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private mode: GizmoMode = 'move';
  private pivot: THREE.Vector3 | null = null;
  private shown = false;
  private drag: DragState | null = null;
  private activeAxis: GizmoAxis | null = null;
  private freeRing: THREE.Mesh | null = null;
  private billboard = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly host: GizmoHost,
  ) {
    this.root.name = 'transform-gizmo';
    this.visual.name = 'transform-gizmo-visual';
    this.hitRoot.name = 'transform-gizmo-hit';
    this.root.add(this.visual, this.hitRoot);
    this.root.visible = false;
    this.scene.add(this.root);
    this.build();
  }

  get visible(): boolean {
    return this.shown;
  }

  get isDragging(): boolean {
    return this.drag !== null;
  }

  setVisible(visible: boolean): void {
    this.shown = visible;
    this.root.visible = visible && this.pivot !== null;
    if (!visible) this.setActiveAxis(null);
  }

  setPivot(pivot: Vec3 | null): void {
    this.pivot = pivot ? new THREE.Vector3(pivot[0], pivot[1], pivot[2]) : null;
    if (!this.pivot) this.root.visible = false;
  }

  setMode(mode: GizmoMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.rebuildVisuals();
  }

  /** Places + screen-scales the gizmo for the current camera. */
  update(camera: THREE.Camera, viewportHeight: number): void {
    if (!this.pivot) {
      this.root.visible = false;
      return;
    }
    this.root.position.copy(this.pivot);
    const worldPerPx = this.worldPerPixel(camera, this.pivot, viewportHeight);
    const scale = Math.max(0.001, worldPerPx * TARGET_PX);
    this.root.scale.setScalar(scale);
    if (this.billboard && this.freeRing) this.freeRing.quaternion.copy(camera.quaternion);
    this.root.visible = this.shown;
  }

  /** Highest-priority pointer test: true when a gizmo handle is under the point. */
  hitTest(clientX: number, clientY: number, camera: THREE.Camera, rect: DOMRect): boolean {
    if (!this.shown || !this.pivot) return false;
    this.root.updateWorldMatrix(true, true);
    this.setRay(clientX, clientY, camera, rect);
    return this.raycaster.intersectObjects(this.hitTargets, false).length > 0;
  }

  beginDrag(clientX: number, clientY: number, camera: THREE.Camera, rect: DOMRect): boolean {
    if (!this.shown || !this.pivot) return false;
    this.root.updateWorldMatrix(true, true);
    this.setRay(clientX, clientY, camera, rect);
    const hit = this.raycaster.intersectObjects(this.hitTargets, false)[0];
    if (!hit) return false;
    const data = hit.object.userData as { axis?: GizmoAxis; kind?: GizmoHandleKind };
    if (!data.axis || !data.kind) return false;

    const axis = data.axis;
    const kind = data.kind;
    const axisDir = axisVector(axis);
    const pivot = this.pivot.clone();
    const planeNormal = this.dragPlaneNormal(camera, axis, axisDir);
    const point = this.planePoint(clientX, clientY, camera, rect, planeNormal, pivot);
    if (!point) return false;

    this.drag = {
      axis,
      kind,
      pivot,
      axisDir,
      planeNormal,
      startPoint: point.clone(),
      startBounds: this.host.selectionBounds(),
      siblings: this.host.siblingBounds(),
      startAngle: this.angleAround(point, pivot, axisDir),
      startRadius: Math.max(0.001, point.distanceTo(pivot)),
    };
    this.setActiveAxis(axis === 'free' ? null : axis);
    this.host.onBegin();
    this.host.requestRender();
    return true;
  }

  updateDrag(clientX: number, clientY: number, camera: THREE.Camera, rect: DOMRect): void {
    const drag = this.drag;
    if (!drag) return;
    const point = this.planePoint(clientX, clientY, camera, rect, drag.planeNormal, drag.pivot);
    if (!point) return;

    if (drag.kind === 'rotate') {
      let angle = this.angleAround(point, drag.pivot, drag.axisDir) - drag.startAngle;
      const twoPi = Math.PI * 2;
      if (angle > Math.PI) angle -= twoPi;
      if (angle <= -Math.PI) angle += twoPi;
      const snapped = snapAngleRad(angle, this.host.snapEnabled(), 15);
      this.host.onChange(
        { kind: 'rotate', axis: [drag.axisDir.x, drag.axisDir.y, drag.axisDir.z], angle: snapped },
        [],
      );
      this.host.requestRender();
      return;
    }

    if (drag.kind === 'scale' || drag.kind === 'scaleUniform') {
      const factor =
        drag.kind === 'scaleUniform'
          ? Math.max(0.05, point.distanceTo(drag.pivot) / drag.startRadius)
          : Math.max(0.05, this.axisComponent(point.clone().sub(drag.pivot), drag.axisDir) /
              Math.max(0.05, this.axisComponent(drag.startPoint.clone().sub(drag.pivot), drag.axisDir)));
      const scale: Vec3 =
        drag.axis === 'free' || drag.kind === 'scaleUniform'
          ? [factor, factor, factor]
          : [
              drag.axis === 'x' ? factor : 1,
              drag.axis === 'y' ? factor : 1,
              drag.axis === 'z' ? factor : 1,
            ];
      this.host.onChange({ kind: 'scale', scale }, []);
      this.host.requestRender();
      return;
    }

    // Move.
    let raw: THREE.Vector3;
    if (drag.axis === 'free') {
      raw = point.clone().sub(drag.startPoint);
    } else {
      const delta = this.axisComponent(point.clone().sub(drag.startPoint), drag.axisDir);
      raw = drag.axisDir.clone().multiplyScalar(delta);
    }

    let finalDelta: THREE.Vector3 = raw;
    let guides: readonly SnapGuide[] = [];
    if (drag.startBounds) {
      const desiredPivot = drag.pivot.clone().add(raw);
      const offset = desiredPivot.clone().sub(drag.pivot);
      const desiredBounds = translateBounds(drag.startBounds, [offset.x, offset.y, offset.z]);
      const snap = snapPosition(
        [desiredPivot.x, desiredPivot.y, desiredPivot.z],
        desiredBounds,
        drag.siblings,
        {
          snapEnabled: this.host.snapEnabled(),
          gridMm: this.host.gridMm(),
        },
      );
      finalDelta = raw.clone().add(
        new THREE.Vector3(snap.delta[0], snap.delta[1], snap.delta[2]),
      );
      guides = snap.guides;
    }

    this.host.onChange(
      { kind: 'translate', delta: [finalDelta.x, finalDelta.y, finalDelta.z] },
      guides,
    );
    this.host.requestRender();
  }

  endDrag(commit: boolean): void {
    if (!this.drag) return;
    this.drag = null;
    this.setActiveAxis(null);
    if (commit) this.host.onCommit();
    else this.host.onCancel();
    this.host.requestRender();
  }

  cancelDrag(): void {
    if (!this.drag) return;
    this.endDrag(false);
  }

  dispose(): void {
    this.drag = null;
    this.scene.remove(this.root);
    this.disposeChildren();
  }

  rebuildAfterContextRestore(): void {
    this.drag = null;
    this.disposeChildren();
    this.build();
  }

  // -------------------------------------------------------------------------
  // Geometry
  // -------------------------------------------------------------------------

  private build(): void {
    this.visual.clear();
    this.hitRoot.clear();
    this.hitTargets.length = 0;
    this.visualMeshes.length = 0;
    this.freeRing = null;
    this.billboard = false;

    if (this.mode === 'rotate') this.buildRotate();
    else if (this.mode === 'scale') this.buildUniformScale();
    else if (this.mode === 'scaleNonUniform') this.buildScaleNonUniform();
    else this.buildMove();

    this.applyHighlight();
    this.root.visible = this.shown && this.pivot !== null;
  }

  private rebuildVisuals(): void {
    const wasVisible = this.shown;
    this.build();
    this.shown = wasVisible;
    this.root.visible = wasVisible && this.pivot !== null;
  }

  private addVisual(mesh: THREE.Mesh, axis: GizmoAxis): void {
    mesh.renderOrder = 10;
    mesh.userData = { axis };
    (mesh.material as THREE.MeshBasicMaterial).color.setHex(AXIS_COLORS[axis]);
    this.visual.add(mesh);
    this.visualMeshes.push(mesh);
  }

  private addHit(mesh: THREE.Mesh, axis: GizmoAxis, kind: GizmoHandleKind): void {
    mesh.visible = true;
    mesh.userData = { axis, kind };
    this.hitRoot.add(mesh);
    this.hitTargets.push(mesh);
  }

  private orientedGroup(axis: GizmoAxis): THREE.Group {
    const group = new THREE.Group();
    const dir = axisVector(axis);
    if (axis !== 'free') group.quaternion.setFromUnitVectors(Y_AXIS, dir);
    return group;
  }

  private buildMove(): void {
    for (const axis of ['x', 'y', 'z'] as const) {
      const group = this.orientedGroup(axis);
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, SHAFT, 10),
        visualMaterial(AXIS_COLORS[axis]),
      );
      shaft.position.y = SHAFT * 0.5;
      this.addVisual(shaft, axis);
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.045, 0.16, 14),
        visualMaterial(AXIS_COLORS[axis]),
      );
      head.position.y = SHAFT + 0.08;
      this.addVisual(head, axis);
      group.add(shaft, head);
      this.visual.add(group);

      const hitGroup = this.orientedGroup(axis);
      const proxy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, SHAFT + 0.2, 8),
        hitMaterial(),
      );
      proxy.position.y = (SHAFT + 0.2) * 0.5;
      this.addHit(proxy, axis, 'move');
      hitGroup.add(proxy);
      this.hitRoot.add(hitGroup);
    }

    // Free-move centre ring (billboarded towards the camera every frame).
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.02, 8, 32),
      visualMaterial(AXIS_COLORS.free),
    );
    this.addVisual(ring, 'free');
    this.visual.add(ring);
    this.freeRing = ring;
    this.billboard = true;

    const centreHit = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), hitMaterial());
    this.addHit(centreHit, 'free', 'move');
    this.hitRoot.add(centreHit);
  }

  private buildRotate(): void {
    for (const axis of ['x', 'y', 'z'] as const) {
      const ring = this.rotateRing(axis);
      this.addVisual(ring, axis);
      this.visual.add(ring);

      const hit = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.085, 8, 40),
        hitMaterial(),
      );
      if (axis === 'x') hit.rotation.y = Math.PI * 0.5;
      if (axis === 'y') hit.rotation.x = Math.PI * 0.5;
      this.addHit(hit, axis, 'rotate');
      this.hitRoot.add(hit);
    }
  }

  private rotateRing(axis: 'x' | 'y' | 'z'): THREE.Mesh {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.014, 8, 48),
      visualMaterial(AXIS_COLORS[axis]),
    );
    if (axis === 'x') ring.rotation.y = Math.PI * 0.5;
    if (axis === 'y') ring.rotation.x = Math.PI * 0.5;
    return ring;
  }

  private buildUniformScale(): void {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), visualMaterial(AXIS_COLORS.free));
    this.addVisual(cube, 'free');
    this.visual.add(cube);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.016, 8, 32),
      visualMaterial(AXIS_COLORS.free),
    );
    this.addVisual(ring, 'free');
    this.visual.add(ring);
    this.freeRing = ring;
    this.billboard = true;

    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), hitMaterial());
    this.addHit(hit, 'free', 'scaleUniform');
    this.hitRoot.add(hit);
  }

  private buildScaleNonUniform(): void {
    for (const axis of ['x', 'y', 'z'] as const) {
      const group = this.orientedGroup(axis);
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, SHAFT, 8),
        visualMaterial(AXIS_COLORS[axis]),
      );
      shaft.position.y = SHAFT * 0.5;
      this.addVisual(shaft, axis);
      const cube = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        visualMaterial(AXIS_COLORS[axis]),
      );
      cube.position.y = SHAFT + 0.05;
      this.addVisual(cube, axis);
      group.add(shaft, cube);
      this.visual.add(group);

      const hitGroup = this.orientedGroup(axis);
      const proxy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, SHAFT + 0.2, 8),
        hitMaterial(),
      );
      proxy.position.y = (SHAFT + 0.2) * 0.5;
      this.addHit(proxy, axis, 'scale');
      hitGroup.add(proxy);
      this.hitRoot.add(hitGroup);
    }
  }

  private setActiveAxis(axis: GizmoAxis | null): void {
    if (this.activeAxis === axis) return;
    this.activeAxis = axis;
    this.applyHighlight();
  }

  private applyHighlight(): void {
    for (const mesh of this.visualMeshes) {
      const axis = (mesh.userData as { axis?: GizmoAxis }).axis;
      if (!axis) continue;
      const material = mesh.material as THREE.MeshBasicMaterial;
      const active = this.activeAxis !== null && axis === this.activeAxis;
      material.color.setHex(active ? ACTIVE_COLOR : AXIS_COLORS[axis]);
      material.opacity = active ? 1 : 0.95;
    }
  }

  private disposeChildren(): void {
    for (const group of [this.visual, this.hitRoot]) {
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material;
          if (Array.isArray(material)) {
            for (const m of material) m.dispose();
          } else {
            material.dispose();
          }
        }
      });
      group.clear();
    }
    this.hitTargets.length = 0;
    this.visualMeshes.length = 0;
    this.freeRing = null;
  }

  // -------------------------------------------------------------------------
  // Drag maths
  // -------------------------------------------------------------------------

  private worldPerPixel(camera: THREE.Camera, pivot: THREE.Vector3, viewportHeight: number): number {
    const height = Math.max(1, viewportHeight);
    if (camera instanceof THREE.PerspectiveCamera) {
      const distance = Math.max(1, camera.position.distanceTo(pivot));
      return (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5)) / height;
    }
    if (camera instanceof THREE.OrthographicCamera) {
      return (camera.top - camera.bottom) / height;
    }
    return 1 / height;
  }

  private setRay(
    clientX: number,
    clientY: number,
    camera: THREE.Camera,
    rect: DOMRect,
  ): void {
    this.ndc.set(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, camera);
  }

  private dragPlaneNormal(
    camera: THREE.Camera,
    axis: GizmoAxis,
    axisDir: THREE.Vector3,
  ): THREE.Vector3 {
    const viewDir = camera.getWorldDirection(new THREE.Vector3());
    if (axis === 'free') return viewDir;
    const normal = new THREE.Vector3().crossVectors(viewDir, axisDir);
    if (normal.lengthSq() < 1e-8) return new THREE.Vector3(0, 1, 0);
    return normal.normalize();
  }

  private planePoint(
    clientX: number,
    clientY: number,
    camera: THREE.Camera,
    rect: DOMRect,
    normal: THREE.Vector3,
    through: THREE.Vector3,
  ): THREE.Vector3 | null {
    this.setRay(clientX, clientY, camera, rect);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, through);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out) ? out : null;
  }

  private angleAround(point: THREE.Vector3, pivot: THREE.Vector3, axis: THREE.Vector3): number {
    const v = point.clone().sub(pivot);
    const reference = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(axis, reference).normalize();
    const w = new THREE.Vector3().crossVectors(axis, u).normalize();
    return Math.atan2(v.dot(w), v.dot(u));
  }

  private axisComponent(v: THREE.Vector3, axis: THREE.Vector3): number {
    return v.dot(axis);
  }
}

export { X_AXIS, Y_AXIS, Z_AXIS };
