// Hairline alignment guides for the transform gizmo. Visible ONLY during an active drag;
// `clear()` hides them immediately on pointerup / cancel. All line geometry and materials are
// owned here and released on dispose / rebuilt after WebGL context restore.

import * as THREE from 'three';
import type { SnapGuide } from '../core/geometry/snapping';

const MAX_GUIDES = 8;
const GUIDE_COLOR = 0xd2703f;

export class SnapGuides3D {
  private readonly root = new THREE.Group();
  private readonly lines: THREE.Line[] = [];

  constructor(private readonly scene: THREE.Scene) {
    this.root.name = 'snap-guides';
    this.root.visible = false;
    this.scene.add(this.root);
    this.build();
  }

  get visible(): boolean {
    return this.root.visible;
  }

  show(guides: readonly SnapGuide[]): void {
    if (guides.length === 0) {
      this.clear();
      return;
    }
    const visible = Math.min(guides.length, MAX_GUIDES);
    for (let i = 0; i < this.lines.length; i++) {
      const line = this.lines[i];
      if (!line) continue;
      if (i >= visible) {
        line.visible = false;
        continue;
      }
      const guide = guides[i];
      if (!guide) {
        line.visible = false;
        continue;
      }
      const positions = line.geometry.getAttribute('position');
      if (!(positions instanceof THREE.BufferAttribute)) continue;
      const array = positions.array as Float32Array;
      array[0] = guide.start[0];
      array[1] = guide.start[1];
      array[2] = guide.start[2];
      array[3] = guide.end[0];
      array[4] = guide.end[1];
      array[5] = guide.end[2];
      positions.needsUpdate = true;
      line.visible = true;
    }
    this.root.visible = true;
  }

  clear(): void {
    if (!this.root.visible) return;
    this.root.visible = false;
    for (const line of this.lines) line.visible = false;
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.disposeLines();
  }

  rebuildAfterContextRestore(): void {
    this.disposeLines();
    this.build();
  }

  private build(): void {
    for (let i = 0; i < MAX_GUIDES; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(6), 3),
      );
      const material = new THREE.LineBasicMaterial({
        color: GUIDE_COLOR,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      const line = new THREE.Line(geometry, material);
      line.renderOrder = 11;
      line.frustumCulled = false;
      line.visible = false;
      this.root.add(line);
      this.lines.push(line);
    }
    this.root.visible = false;
  }

  private disposeLines(): void {
    for (const line of this.lines) {
      line.geometry.dispose();
      (line.material as THREE.LineBasicMaterial).dispose();
      this.root.remove(line);
    }
    this.lines.length = 0;
  }
}
