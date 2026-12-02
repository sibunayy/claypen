// Print Check overlay for the 3D studio: thin walls glow translucent amber, floating pieces
// translucent coral. It owns its GPU resources outright — `releaseGpu()` on context loss,
// `rebuild()` on `webglcontextrestored`, `dispose()` on unmount — and never starts a frame loop:
// every change asks the host for ONE render.

import * as THREE from 'three';
import type { PrintReport } from '../core/print/printChecker';

/** Warm amber for fragile walls. */
export const THIN_WALL_COLOUR = 0xe08a3c;
/** Coral for pieces that float free of the main body. */
export const FLOATING_ISLAND_COLOUR = 0xe05a4f;
export const OVERLAY_OPACITY = 0.58;
/** Splat size (mm) of one flagged thin-wall vertex. */
const THIN_POINT_SIZE_MM = 1.7;

export class PrintOverlay3D {
  private readonly scene: THREE.Scene;
  private readonly requestRender: () => void;
  private report: PrintReport | null = null;
  private root: THREE.Group | null = null;
  private resources: Array<{ dispose(): void }> = [];

  constructor(scene: THREE.Scene, requestRender: () => void) {
    this.scene = scene;
    this.requestRender = requestRender;
  }

  /** True while a report with something to show is displayed. */
  get active(): boolean {
    return this.root !== null;
  }

  /** Shows the highlights for `report`, or clears them with `null`. */
  setHighlights(report: PrintReport | null): void {
    this.report = report;
    this.build();
    this.requestRender();
  }

  /** Re-creates GPU resources from the stored report (after `webglcontextrestored`). */
  rebuild(): void {
    this.build();
    this.requestRender();
  }

  /** Frees GPU resources but keeps the report so `rebuild()` can restore the view. */
  releaseGpu(): void {
    this.teardown();
  }

  dispose(): void {
    this.report = null;
    this.teardown();
  }

  private teardown(): void {
    if (this.root) this.scene.remove(this.root);
    this.root = null;
    for (const r of this.resources) r.dispose();
    this.resources = [];
  }

  private build(): void {
    this.teardown();
    const report = this.report;
    if (!report) return;

    const root = new THREE.Group();
    root.name = 'print-overlay';
    // Report positions are in PRINT space (print = world + offset); the scene is in world space.
    root.position.set(-report.offsetMm[0], -report.offsetMm[1], -report.offsetMm[2]);
    root.renderOrder = 6;

    const thin = report.thinWalls.thinWallPositions;
    if (!report.thinWalls.ok && thin.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(thin, 3));
      const mat = new THREE.PointsMaterial({
        color: THIN_WALL_COLOUR,
        size: THIN_POINT_SIZE_MM,
        sizeAttenuation: true,
        transparent: true,
        opacity: OVERLAY_OPACITY,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.name = 'thin-wall-highlight';
      root.add(points);
      this.resources.push(geo, mat);
    }

    const islands = report.islands.islands;
    if (!report.islands.ok && islands.length > 0) {
      let floats = 0;
      for (const island of islands) floats += island.trianglePositions.length;
      const merged = new Float32Array(floats);
      let o = 0;
      for (const island of islands) {
        merged.set(island.trianglePositions, o);
        o += island.trianglePositions.length;
      }
      if (merged.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(merged, 3));
        const mat = new THREE.MeshBasicMaterial({
          color: FLOATING_ISLAND_COLOUR,
          transparent: true,
          opacity: OVERLAY_OPACITY,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.name = 'floating-island-highlight';
        root.add(mesh);
        this.resources.push(geo, mat);
      }
    }

    if (root.children.length === 0) return;
    this.root = root;
    this.scene.add(root);
  }
}
