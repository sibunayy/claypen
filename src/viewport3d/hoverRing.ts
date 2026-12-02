// Surface-aligned brush preview ring for the 3D studio.
//
// A flat ring lies on the clay under the pen / cursor, oriented to the surface normal, sized to
// the brush radius. A softer inner ring shows strength (or the solid core of a paint brush), and a
// quieter twin appears on the mirrored side when Mirror X is on. Pure Three.js objects added to the
// scene; the controller owns invalidation, so there is no idle rAF loop.

import * as THREE from 'three';

/** Ring stroke thickness in mm (constant on screen-ish scale regardless of brush size). */
const RING_THICKNESS = 0.45;
/** Offset along the surface normal so the ring never z-fights the clay. */
const SURFACE_OFFSET = 0.25;
const MIRROR_MIN_X = 1.5;
const SEGMENTS = 72;
const FORWARD = new THREE.Vector3(0, 0, 1);

export interface RingTarget {
  /** World-space surface point. */
  readonly point: readonly [number, number, number];
  /** Unit surface normal. */
  readonly normal: readonly [number, number, number];
  /** Outer ring radius in mm. */
  readonly radius: number;
  /** Inner ring radius in mm (0 hides it). */
  readonly innerRadius: number;
  /** Show a quieter twin across X = 0. */
  readonly mirrorX: boolean;
}

interface RingSet {
  readonly group: THREE.Group;
  readonly outer: THREE.Mesh;
  readonly halo: THREE.Mesh;
  readonly inner: THREE.Mesh;
  outerRadius: number;
  innerRadius: number;
}

function makeRingGeometry(radius: number): THREE.RingGeometry {
  const r = Math.max(RING_THICKNESS * 2, radius);
  return new THREE.RingGeometry(r - RING_THICKNESS, r, SEGMENTS);
}

function makeMaterial(color: number, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

function neverPick(mesh: THREE.Mesh): void {
  mesh.raycast = () => undefined;
  mesh.renderOrder = 20;
}

function makeSet(primary: number, accent: number, opacity: number): RingSet {
  const group = new THREE.Group();
  const outer = new THREE.Mesh(makeRingGeometry(10), makeMaterial(primary, opacity));
  // Terracotta halo just outside the white ring keeps it readable on light clay and light themes.
  const halo = new THREE.Mesh(makeRingGeometry(10), makeMaterial(accent, opacity * 0.9));
  const inner = new THREE.Mesh(makeRingGeometry(5), makeMaterial(accent, opacity * 0.75));
  for (const m of [outer, halo, inner]) {
    neverPick(m);
    group.add(m);
  }
  halo.position.z = -0.02;
  group.visible = false;
  return { group, outer, halo, inner, outerRadius: 10, innerRadius: 5 };
}

function setRadius(mesh: THREE.Mesh, radius: number): void {
  mesh.geometry.dispose();
  mesh.geometry = makeRingGeometry(radius);
}

export class HoverRing {
  private readonly root = new THREE.Group();
  private readonly primary: RingSet;
  private readonly mirror: RingSet;
  private shown = false;

  constructor(private readonly scene: THREE.Scene) {
    this.primary = makeSet(0xffffff, 0xd2703f, 0.95);
    this.mirror = makeSet(0xffffff, 0xd2703f, 0.45);
    this.root.add(this.primary.group, this.mirror.group);
    this.root.visible = false;
    this.root.name = 'brush-hover-ring';
    scene.add(this.root);
  }

  get visible(): boolean {
    return this.shown;
  }

  /** Places the ring; returns true when something visible changed (caller invalidates). */
  show(target: RingTarget): boolean {
    this.place(this.primary, target.point, target.normal, target.radius, target.innerRadius);
    const mirrorNeeded = target.mirrorX && Math.abs(target.point[0]) > MIRROR_MIN_X;
    if (mirrorNeeded) {
      this.place(
        this.mirror,
        [-target.point[0], target.point[1], target.point[2]],
        [-target.normal[0], target.normal[1], target.normal[2]],
        target.radius,
        target.innerRadius,
      );
    }
    this.mirror.group.visible = mirrorNeeded;
    this.root.visible = true;
    this.shown = true;
    return true;
  }

  /** Hides the ring; returns true if it was visible (caller invalidates). */
  hide(): boolean {
    if (!this.shown) return false;
    this.shown = false;
    this.root.visible = false;
    return true;
  }

  private place(
    set: RingSet,
    point: readonly [number, number, number],
    normal: readonly [number, number, number],
    radius: number,
    innerRadius: number,
  ): void {
    if (Math.abs(radius - set.outerRadius) > 1e-3) {
      setRadius(set.outer, radius);
      setRadius(set.halo, radius + RING_THICKNESS);
      set.outerRadius = radius;
    }
    const innerVisible = innerRadius > RING_THICKNESS * 2.5 && innerRadius < radius - RING_THICKNESS;
    set.inner.visible = innerVisible;
    if (innerVisible && Math.abs(innerRadius - set.innerRadius) > 1e-3) {
      setRadius(set.inner, innerRadius);
      set.innerRadius = innerRadius;
    }
    const n = new THREE.Vector3(normal[0], normal[1], normal[2]);
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
    n.normalize();
    set.group.quaternion.setFromUnitVectors(FORWARD, n);
    set.group.position.set(
      point[0] + n.x * SURFACE_OFFSET,
      point[1] + n.y * SURFACE_OFFSET,
      point[2] + n.z * SURFACE_OFFSET,
    );
    set.group.visible = true;
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const set of [this.primary, this.mirror]) {
      for (const m of [set.outer, set.halo, set.inner]) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
    this.shown = false;
  }
}
