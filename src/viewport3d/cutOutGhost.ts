import * as THREE from 'three';
import { computeLocalBox } from '../core/sdf/bounds';
import type { ScenePart } from '../core/sdf/types';

/** Mirrors world-X: R' = Mx·R·Mx for R = Rz·Ry·Rx ⇒ (rx, -ry, -rz). */
export function mirroredEuler(
  rotation: readonly [number, number, number],
): [number, number, number] {
  return [rotation[0], -rotation[1], -rotation[2]];
}

export interface GhostBox {
  /** Box size in local units. */
  size: [number, number, number];
  /** Box centre in local units. */
  centre: [number, number, number];
}

export function ghostBoxOf(part: ScenePart): GhostBox {
  const box = computeLocalBox(part);
  return {
    size: [
      Math.max(0.2, box.max[0] - box.min[0]),
      Math.max(0.2, box.max[1] - box.min[1]),
      Math.max(0.2, box.max[2] - box.min[2]),
    ],
    centre: [
      (box.max[0] + box.min[0]) * 0.5,
      (box.max[1] + box.min[1]) * 0.5,
      (box.max[2] + box.min[2]) * 0.5,
    ],
  };
}

/**
 * Translucent coral wireframe boxes showing where a selected Cut Out sits in 3D.
 * Depth-tested, never writes depth, never casts or receives shadows.
 */
export function buildGhostGroup(parts: readonly ScenePart[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'cut-out-ghost';
  for (const part of parts) {
    const { size, centre } = ghostBoxOf(part);
    const box = new THREE.BoxGeometry(size[0], size[1], size[2]);
    box.translate(centre[0], centre[1], centre[2]);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    const material = new THREE.LineBasicMaterial({
      color: 0xe05a47,
      transparent: true,
      opacity: 0.55,
      depthTest: true,
      depthWrite: false,
    });

    const add = (x: number, rotation: readonly [number, number, number]): void => {
      const line = new THREE.LineSegments(edges, material);
      line.position.set(x, part.transform.position[1], part.transform.position[2]);
      line.rotation.set(rotation[0], rotation[1], rotation[2], 'ZYX');
      line.scale.set(part.transform.scale[0], part.transform.scale[1], part.transform.scale[2]);
      line.castShadow = false;
      line.receiveShadow = false;
      line.renderOrder = 5;
      group.add(line);
    };
    add(part.transform.position[0], part.transform.rotation);
    if (part.mirrorX) {
      add(-part.transform.position[0], mirroredEuler(part.transform.rotation));
    }
  }
  return group;
}

/** Disposes every geometry / material under `group` (geometries are shared between twins). */
export function disposeGhostGroup(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj instanceof THREE.LineSegments) {
      geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
      else materials.add(obj.material);
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  group.clear();
}
