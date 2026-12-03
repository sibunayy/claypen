// Per-part real-time GPU renderer. Every visible document part compiles DIRECTLY to a uniform,
// watertight `EditableMesh` on the main thread (< 3 ms) and lives as its own `THREE.Mesh`.
//
//  - Move / Rotate / Scale only rewrite `mesh.position / rotation / scale` (0 ms, no rebuild).
//  - A geometry / params / colour edit rebuilds ONLY that part's mesh (cached by identity).
//  - Picking and brush queries run on a per-part spatial grid (Amanatides–Woo DDA), in local space.
//
// `positions`, `normals` and `indices` of a sculpt-owned part are shared by reference with its
// `BufferGeometry`, so Phase 2's brush engine can mutate them in place and call `markDirty`.
// Vertex colours differ: the GPU array is the FINISH-transformed LINEAR copy of `editableMesh.colors`
// (sRGB), refreshed by `markDirty({ colors: true })`.

import * as THREE from 'three';
import { documentToSceneParts } from '../core/document/toSceneParts';
import type { ClayDocument } from '../core/document/types';
import { buildMeshAdjacency, type MeshAdjacency } from '../core/mesh/adjacency';
import { compilePartMesh, type AssetLookup } from '../core/mesh/compilePartMesh';
import { cloneEditableMesh, computeMeshBounds, type EditableMesh } from '../core/mesh/editableMesh';
import { buildSpatialGrid, raycastMesh, type SpatialGrid } from '../core/mesh/spatialGrid';
import type { WorldBounds } from '../core/sdf/bounds';
import type { PartOperation, PartTransform, ShapeKind, ShapeParams } from '../core/sdf/types';
import { FINISH_PRESETS, finishColour, srgbToLinear } from '../store/finishes';
import type { ClayFinishId } from '../store/uiStore';
import type { SculptTarget } from './sculptInput';
import {
  applyFinishToMaterial,
  createClayMaterial,
  createGhostMaterial,
  createMatcapTexture,
  isMatcapFinish,
  type ClayMaterial,
} from './materials';

type Vec3Tuple = [number, number, number];
type Rgb3 = readonly [number, number, number];

/** Brightness boost on the selected part's vertex colours. */
const PICK_BOOST = 1.14;
const MIN_SCALE = 1e-4;
const MIRROR_X = new THREE.Matrix4().makeScale(-1, 1, 1);

/** A part's ray hit: world + local space point / normal, ray parameter and triangle. */
export interface PartHit {
  readonly partId: string;
  /** True when the hit landed on the X-mirrored twin. */
  readonly mirrored: boolean;
  /** Ray parameter in the units of the `dir` passed to `raycastAll`. */
  readonly t: number;
  readonly pointWorld: Vec3Tuple;
  readonly normalWorld: Vec3Tuple;
  /** Hit point in the part's local mesh space (the twin's local space is the same mesh). */
  readonly pointLocal: Vec3Tuple;
  readonly normalLocal: Vec3Tuple;
  readonly triIndex: number;
}

export interface PartRenderEntry {
  readonly partId: string;
  /** Local-space mesh. Shared (read-only) until `ensureSculptCaches` makes it private. */
  editableMesh: EditableMesh;
  adjacency: MeshAdjacency | null;
  spatialGrid: SpatialGrid | null;
  geometry: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  /** The X = 0 mirrored twin (shares `geometry`), or null. */
  mirrorMesh: THREE.Mesh | null;
  /** Finish-transformed linear colours uploaded to the GPU. */
  renderColors: Float32Array;
  /** True once the arrays are private to this part (safe to mutate in place). */
  ownsMesh: boolean;
  /** True while a referenced asset has not arrived (box stand-in). */
  placeholder: boolean;
  worldBounds: WorldBounds;
  // Sync keys.
  shape: ShapeKind;
  params: ShapeParams;
  colour: Rgb3;
  transform: PartTransform;
  mirrorX: boolean;
  operation: PartOperation;
  picked: boolean;
}

export interface SyncStats {
  added: number;
  /** Parts whose mesh was recompiled (shape / params / colour / asset changed). */
  rebuilt: number;
  /** Parts that only had their GPU transform rewritten. */
  transformed: number;
  removed: number;
}

export interface DirtyFlags {
  positions?: boolean;
  normals?: boolean;
  colors?: boolean;
}

function sameColour(a: Rgb3, b: Rgb3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function emptyBounds(): WorldBounds {
  return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
}

export class MeshSceneManager {
  readonly group = new THREE.Group();

  private readonly parent: THREE.Object3D;
  private readonly onChange: () => void;
  private readonly entries = new Map<string, PartRenderEntry>();
  private finish: ClayFinishId;
  private material: ClayMaterial;
  private ghostMaterial: THREE.MeshStandardMaterial;
  private matcap: THREE.CanvasTexture | null = null;
  private pickedPartId: string | null = null;
  private disposed = false;
  private gpuReleased = false;

  // Scratch (raycast / bounds) - allocated once.
  private readonly _inv = new THREE.Matrix4();
  private readonly _inv3 = new THREE.Matrix3();
  private readonly _normalMatrix = new THREE.Matrix3();
  private readonly _v = new THREE.Vector3();

  constructor(parent: THREE.Object3D, initialFinish: ClayFinishId, onChange: () => void) {
    this.parent = parent;
    this.onChange = onChange;
    this.finish = initialFinish;
    this.group.name = 'clay-parts';
    this.parent.add(this.group);
    this.matcap = isMatcapFinish(initialFinish) ? createMatcapTexture() : null;
    this.material = createClayMaterial(initialFinish, this.matcap);
    this.ghostMaterial = createGhostMaterial();
  }

  // ---------------------------------------------------------------------------
  // Document sync
  // ---------------------------------------------------------------------------

  /**
   * Brings the GPU parts in line with `doc`. Transform-only edits rewrite the mesh matrix and
   * nothing else; geometry edits recompile just the touched part.
   */
  syncDocument(
    doc: ClayDocument,
    finish: ClayFinishId,
    pickedPartId: string | null,
    assetLookup: AssetLookup,
  ): SyncStats {
    const stats: SyncStats = { added: 0, rebuilt: 0, transformed: 0, removed: 0 };
    if (this.disposed) return stats;

    const finishChanged = this.applyFinish(finish);
    const pickChanged = this.pickedPartId !== pickedPartId;
    this.pickedPartId = pickedPartId;

    const scene = documentToSceneParts(doc);
    const seen = new Set<string>();

    for (const sp of scene) {
      seen.add(sp.id);
      let entry = this.entries.get(sp.id);

      const assetArrived =
        entry !== undefined &&
        entry.placeholder &&
        sp.params.assetId !== undefined &&
        assetLookup(sp.params.assetId) !== undefined;
      const needsBuild =
        entry === undefined ||
        entry.shape !== sp.shape ||
        entry.params !== sp.params ||
        !sameColour(entry.colour, sp.colour) ||
        assetArrived;

      if (needsBuild) {
        const compiled = compilePartMesh(sp, assetLookup);
        let built: PartRenderEntry;
        if (entry === undefined) {
          built = this.createEntry(sp.id, compiled.mesh, compiled.placeholder, sp.operation);
          this.entries.set(sp.id, built);
          stats.added++;
        } else {
          built = entry;
          this.replaceMesh(built, compiled.mesh, compiled.placeholder);
          stats.rebuilt++;
        }
        built.shape = sp.shape;
        built.params = sp.params;
        built.colour = sp.colour;
        built.picked = sp.id === pickedPartId;
        this.writeRenderColors(built);
        this.markUploaded(built, { positions: true, normals: true, colors: true });
        this.applyTransform(built, sp.transform, sp.mirrorX === true);
        this.applyOperation(built, sp.operation);
        continue;
      }
      if (entry === undefined) continue;

      let touched = false;
      if (entry.transform !== sp.transform || entry.mirrorX !== (sp.mirrorX === true)) {
        this.applyTransform(entry, sp.transform, sp.mirrorX === true);
        touched = true;
      }
      if (entry.operation !== sp.operation) this.applyOperation(entry, sp.operation);
      if (touched) stats.transformed++;
      const picked = sp.id === pickedPartId;
      if (finishChanged || (pickChanged && entry.picked !== picked)) {
        entry.picked = picked;
        this.writeRenderColors(entry);
        this.markUploaded(entry, { colors: true });
      }
    }

    for (const id of [...this.entries.keys()]) {
      if (seen.has(id)) continue;
      this.disposeEntry(id);
      stats.removed++;
    }

    if (stats.added + stats.rebuilt + stats.transformed + stats.removed > 0 || finishChanged || pickChanged) {
      this.onChange();
    }
    return stats;
  }

  /** Re-tints / re-materials every part for `finish` (also called from `syncDocument`). */
  setFinish(finish: ClayFinishId): void {
    if (this.disposed) return;
    if (this.applyFinish(finish)) {
      for (const entry of this.entries.values()) {
        this.writeRenderColors(entry);
        this.markUploaded(entry, { colors: true });
      }
      this.onChange();
    }
  }

  /** Highlights `partId` (a brightness boost on its vertex colours). */
  setPickedPartId(partId: string | null): void {
    if (this.disposed || this.pickedPartId === partId) return;
    const previous = this.pickedPartId;
    this.pickedPartId = partId;
    for (const id of [previous, partId]) {
      if (id === null) continue;
      const entry = this.entries.get(id);
      if (!entry) continue;
      entry.picked = id === partId;
      this.writeRenderColors(entry);
      this.markUploaded(entry, { colors: true });
    }
    this.onChange();
  }

  /** Switches finish; returns true when anything visible changed. */
  private applyFinish(finish: ClayFinishId): boolean {
    if (this.finish === finish) return false;
    this.finish = finish;
    if (isMatcapFinish(finish) && !this.matcap && !this.gpuReleased) this.matcap = createMatcapTexture();
    if (!applyFinishToMaterial(this.material, finish)) {
      const previous = this.material;
      this.material = createClayMaterial(finish, this.matcap);
      for (const entry of this.entries.values()) this.applyOperation(entry, entry.operation);
      previous.dispose();
    }
    this.refreshShadowFlags();
    return true;
  }

  private refreshShadowFlags(): void {
    const lit = !isMatcapFinish(this.finish);
    for (const entry of this.entries.values()) this.setShadowFlags(entry, lit && entry.operation === 'add');
  }

  private setShadowFlags(entry: PartRenderEntry, on: boolean): void {
    entry.mesh.castShadow = on;
    entry.mesh.receiveShadow = on;
    if (entry.mirrorMesh) {
      entry.mirrorMesh.castShadow = on;
      entry.mirrorMesh.receiveShadow = on;
    }
  }

  // ---------------------------------------------------------------------------
  // Entries
  // ---------------------------------------------------------------------------

  private createEntry(
    partId: string,
    editable: EditableMesh,
    placeholder: boolean,
    operation: PartOperation,
  ): PartRenderEntry {
    const renderColors = new Float32Array(editable.colors.length);
    const geometry = this.buildGeometry(editable, renderColors);
    const mesh = new THREE.Mesh(geometry, operation === 'subtract' ? this.ghostMaterial : this.material);
    mesh.userData = { partId };
    mesh.rotation.order = 'ZYX';
    this.group.add(mesh);
    return {
      partId,
      editableMesh: editable,
      adjacency: null,
      spatialGrid: null,
      geometry,
      mesh,
      mirrorMesh: null,
      renderColors,
      ownsMesh: false,
      placeholder,
      worldBounds: emptyBounds(),
      shape: 'circle',
      params: {} as ShapeParams,
      colour: [0, 0, 0],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      mirrorX: false,
      operation,
      picked: false,
    };
  }

  /** Swaps a part's mesh for a freshly compiled one (new geometry, caches dropped). */
  private replaceMesh(entry: PartRenderEntry, editable: EditableMesh, placeholder: boolean): void {
    const previous = entry.geometry;
    entry.editableMesh = editable;
    entry.adjacency = null;
    entry.spatialGrid = null;
    entry.ownsMesh = false;
    entry.placeholder = placeholder;
    entry.renderColors = new Float32Array(editable.colors.length);
    entry.geometry = this.buildGeometry(editable, entry.renderColors);
    entry.mesh.geometry = entry.geometry;
    if (entry.mirrorMesh) entry.mirrorMesh.geometry = entry.geometry;
    previous.dispose();
  }

  private buildGeometry(editable: EditableMesh, renderColors: Float32Array): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(editable.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(editable.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(renderColors, 3));
    geo.setIndex(new THREE.BufferAttribute(editable.indices, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  private disposeEntry(partId: string): void {
    const entry = this.entries.get(partId);
    if (!entry) return;
    this.group.remove(entry.mesh);
    if (entry.mirrorMesh) this.group.remove(entry.mirrorMesh);
    entry.geometry.dispose();
    this.entries.delete(partId);
  }

  private applyOperation(entry: PartRenderEntry, operation: PartOperation): void {
    entry.operation = operation;
    const material = operation === 'subtract' ? this.ghostMaterial : this.material;
    entry.mesh.material = material;
    if (entry.mirrorMesh) entry.mirrorMesh.material = material;
    this.setShadowFlags(entry, !isMatcapFinish(this.finish) && operation === 'add');
    entry.mesh.renderOrder = operation === 'subtract' ? 2 : 0;
    if (entry.mirrorMesh) entry.mirrorMesh.renderOrder = entry.mesh.renderOrder;
  }

  /** 0 ms path: writes position / rotation / scale (+ the mirrored twin's matrix). */
  private applyTransform(entry: PartRenderEntry, t: PartTransform, mirrorX: boolean): void {
    entry.transform = t;
    entry.mirrorX = mirrorX;
    const { mesh } = entry;
    mesh.position.set(t.position[0], t.position[1], t.position[2]);
    mesh.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2], 'ZYX');
    mesh.scale.set(
      Math.max(MIN_SCALE, t.scale[0]),
      Math.max(MIN_SCALE, t.scale[1]),
      Math.max(MIN_SCALE, t.scale[2]),
    );
    mesh.updateMatrix();

    if (mirrorX) {
      let twin = entry.mirrorMesh;
      if (!twin) {
        twin = new THREE.Mesh(entry.geometry, mesh.material);
        twin.userData = { partId: entry.partId, mirrored: true };
        twin.matrixAutoUpdate = false;
        twin.castShadow = mesh.castShadow;
        twin.receiveShadow = mesh.receiveShadow;
        twin.renderOrder = mesh.renderOrder;
        entry.mirrorMesh = twin;
        this.group.add(twin);
      }
      twin.matrix.multiplyMatrices(MIRROR_X, mesh.matrix);
      twin.matrixWorldNeedsUpdate = true;
    } else if (entry.mirrorMesh) {
      this.group.remove(entry.mirrorMesh);
      entry.mirrorMesh = null;
    }
    this.updateWorldBounds(entry);
  }

  private updateWorldBounds(entry: PartRenderEntry): void {
    const b = entry.editableMesh.bounds;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const matrices = entry.mirrorMesh ? [entry.mesh.matrix, entry.mirrorMesh.matrix] : [entry.mesh.matrix];
    for (const m of matrices) {
      for (let i = 0; i < 8; i++) {
        this._v
          .set(i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2])
          .applyMatrix4(m);
        if (this._v.x < minX) minX = this._v.x;
        if (this._v.y < minY) minY = this._v.y;
        if (this._v.z < minZ) minZ = this._v.z;
        if (this._v.x > maxX) maxX = this._v.x;
        if (this._v.y > maxY) maxY = this._v.y;
        if (this._v.z > maxZ) maxZ = this._v.z;
      }
    }
    entry.worldBounds = { minX, minY, minZ, maxX, maxY, maxZ };
  }

  // ---------------------------------------------------------------------------
  // Vertex colours
  // ---------------------------------------------------------------------------

  /** sRGB part colours → finish transform → linear × pick boost, into the GPU array. */
  private writeRenderColors(entry: PartRenderEntry): void {
    const spec = FINISH_PRESETS[this.finish];
    const src = entry.editableMesh.colors;
    const out = entry.renderColors;
    const boost = entry.picked ? PICK_BOOST : 1;
    const rgb: Vec3Tuple = [0, 0, 0];
    let lastR = -1;
    let lastG = -1;
    let lastB = -1;
    let lr = 0;
    let lg = 0;
    let lb = 0;
    for (let i = 0; i + 2 < src.length; i += 3) {
      const r = src[i]!;
      const g = src[i + 1]!;
      const b = src[i + 2]!;
      if (r !== lastR || g !== lastG || b !== lastB) {
        rgb[0] = r;
        rgb[1] = g;
        rgb[2] = b;
        const tinted = finishColour(spec, rgb);
        lr = srgbToLinear(tinted[0]);
        lg = srgbToLinear(tinted[1]);
        lb = srgbToLinear(tinted[2]);
        lastR = r;
        lastG = g;
        lastB = b;
      }
      out[i] = Math.min(1, lr * boost);
      out[i + 1] = Math.min(1, lg * boost);
      out[i + 2] = Math.min(1, lb * boost);
    }
  }

  private markUploaded(entry: PartRenderEntry, flags: DirtyFlags): void {
    const geo = entry.geometry;
    if (flags.positions) {
      const a = geo.getAttribute('position');
      if (a) a.needsUpdate = true;
    }
    if (flags.normals) {
      const a = geo.getAttribute('normal');
      if (a) a.needsUpdate = true;
    }
    if (flags.colors) {
      const a = geo.getAttribute('color');
      if (a) a.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Sculpt hooks (Phase 2's brush engine mutates `entry.editableMesh` in place)
  // ---------------------------------------------------------------------------

  getEntry(partId: string): PartRenderEntry | undefined {
    return this.entries.get(partId);
  }

  entryCount(): number {
    return this.entries.size;
  }

  partIds(): string[] {
    return [...this.entries.keys()];
  }

  /**
   * Makes `partId`'s mesh private (copy-on-write from the shared compile cache) and builds its
   * adjacency + spatial grid, so brushes can edit `positions` / `colors` in place.
   */
  ensureSculptCaches(partId: string): PartRenderEntry | null {
    const entry = this.entries.get(partId);
    if (!entry || this.disposed) return null;

    if (!entry.ownsMesh) {
      const previous = entry.geometry;
      entry.editableMesh = cloneEditableMesh(entry.editableMesh);
      entry.ownsMesh = true;
      entry.geometry = this.buildGeometry(entry.editableMesh, entry.renderColors);
      for (const name of ['position', 'normal', 'color'] as const) {
        const attr = entry.geometry.getAttribute(name);
        if (attr instanceof THREE.BufferAttribute) attr.setUsage(THREE.DynamicDrawUsage);
      }
      entry.mesh.geometry = entry.geometry;
      if (entry.mirrorMesh) entry.mirrorMesh.geometry = entry.geometry;
      previous.dispose();
      entry.spatialGrid = null;
      entry.adjacency = null;
    }
    const m = entry.editableMesh;
    entry.adjacency ??= buildMeshAdjacency(m.positions.length / 3, m.indices);
    entry.spatialGrid ??= buildSpatialGrid(m.positions, m.indices, m.bounds);
    return entry;
  }

  /**
   * Call after editing `entry.editableMesh` in place: flags the GPU attributes, refreshes the
   * finish-transformed colours when `colors` changed and re-fits the culling sphere / bounds.
   */
  markDirty(partId: string, flags: DirtyFlags): void {
    const entry = this.entries.get(partId);
    if (!entry) return;
    if (flags.colors) this.writeRenderColors(entry);
    this.markUploaded(entry, flags);
    if (flags.positions) {
      entry.editableMesh.bounds = computeMeshBounds(entry.editableMesh.positions);
      entry.geometry.computeBoundingSphere();
      this.updateWorldBounds(entry);
    }
    this.onChange();
  }

  /**
   * Re-uploads and re-fits after a stroke ends: `computeBoundingSphere`, mesh bounds and the
   * world AABB. Alias kept explicit for readability at the call site.
   */
  refitBounds(partId: string): void {
    this.markDirty(partId, { positions: true });
  }

  // ---------------------------------------------------------------------------
  // Raycasting
  // ---------------------------------------------------------------------------

  /**
   * Nearest front-face hit over every part (and mirrored twin) along `origin + t·dir`, t ≥ 0.
   * Each ray is carried into the part's local space, so parts keep their grids while they move.
   */
  raycastAll(
    origin: readonly [number, number, number],
    dir: readonly [number, number, number],
    accept?: (entry: PartRenderEntry) => boolean,
  ): PartHit | null {
    if (this.disposed) return null;
    let best: PartHit | null = null;
    let bestT = Infinity;
    for (const entry of this.entries.values()) {
      if (!entry.mesh.visible || (accept && !accept(entry))) continue;
      if (!rayHitsBounds(entry.worldBounds, origin, dir, bestT)) continue;
      const primary = this.raycastEntry(entry, entry.mesh.matrix, false, origin, dir, bestT);
      if (primary) {
        best = primary;
        bestT = primary.t;
      }
      if (entry.mirrorMesh) {
        const twin = this.raycastEntry(entry, entry.mirrorMesh.matrix, true, origin, dir, bestT);
        if (twin) {
          best = twin;
          bestT = twin.t;
        }
      }
    }
    return best;
  }

  /** Nearest hit on ONE part (primary or twin): how a stroke keeps following the part it started on. */
  raycastPart(
    partId: string,
    origin: readonly [number, number, number],
    dir: readonly [number, number, number],
  ): PartHit | null {
    const entry = this.entries.get(partId);
    if (!entry || this.disposed) return null;
    const primary = this.raycastEntry(entry, entry.mesh.matrix, false, origin, dir, Infinity);
    if (!entry.mirrorMesh) return primary;
    const twin = this.raycastEntry(entry, entry.mirrorMesh.matrix, true, origin, dir, primary ? primary.t : Infinity);
    return twin ?? primary;
  }

  /**
   * After a stroke commits, the document points the part at its new mesh version; the live mesh
   * IS that version, so rebind the sync keys instead of rebuilding from the snapshot.
   */
  adoptCommittedMesh(partId: string, shape: ShapeKind, params: ShapeParams): void {
    const entry = this.entries.get(partId);
    if (!entry) return;
    entry.shape = shape;
    entry.params = params;
    entry.placeholder = false;
  }

  /** Builds the editing view of a part for the brush engine (see `SculptTarget`). */
  createSculptTarget(partId: string): SculptTarget | null {
    const entry = this.ensureSculptCaches(partId);
    if (!entry || entry.placeholder || !entry.adjacency || !entry.spatialGrid) return null;
    const adjacency = entry.adjacency;
    const grid = entry.spatialGrid;
    const sides = [entry.mesh.matrix.clone(), (entry.mirrorMesh ?? entry.mesh).matrix.clone()];
    const inv = sides.map((m) => m.clone().invert());
    const inv3 = inv.map((m) => new THREE.Matrix3().setFromMatrix4(m));
    const e = sides[0]!.elements;
    // Mean scale: cube root of |det| of the linear part.
    const det =
      e[0]! * (e[5]! * e[10]! - e[9]! * e[6]!) -
      e[4]! * (e[1]! * e[10]! - e[9]! * e[2]!) +
      e[8]! * (e[1]! * e[6]! - e[5]! * e[2]!);
    const meanScale = Math.max(1e-6, Math.cbrt(Math.abs(det)));
    const v = new THREE.Vector3();
    return {
      partId,
      mesh: entry.editableMesh,
      adjacency,
      grid,
      partMirrorX: entry.mirrorMesh !== null,
      toLocalPoint: (world, twin) => {
        v.set(world[0], world[1], world[2]).applyMatrix4(inv[twin ? 1 : 0]!);
        return [v.x, v.y, v.z];
      },
      toLocalVector: (world, twin) => {
        v.set(world[0], world[1], world[2]).applyMatrix3(inv3[twin ? 1 : 0]!);
        return [v.x, v.y, v.z];
      },
      localRadius: (worldRadius) => worldRadius / meanScale,
      markDirty: (flags) => this.markDirty(partId, flags),
    };
  }

  private raycastEntry(
    entry: PartRenderEntry,
    matrix: THREE.Matrix4,
    mirrored: boolean,
    origin: readonly [number, number, number],
    dir: readonly [number, number, number],
    maxT: number,
  ): PartHit | null {
    this._inv.copy(matrix).invert();
    this._inv3.setFromMatrix4(this._inv);
    const localOrigin = this._v.set(origin[0], origin[1], origin[2]).applyMatrix4(this._inv);
    const o: Vec3Tuple = [localOrigin.x, localOrigin.y, localOrigin.z];
    const localDir = this._v.set(dir[0], dir[1], dir[2]).applyMatrix3(this._inv3);
    const d: Vec3Tuple = [localDir.x, localDir.y, localDir.z];

    const m = entry.editableMesh;
    entry.spatialGrid ??= buildSpatialGrid(m.positions, m.indices, m.bounds);
    const hit = raycastMesh(entry.spatialGrid, m.positions, m.indices, o, d, m.normals);
    if (!hit || hit.t >= maxT) return null;

    this._normalMatrix.getNormalMatrix(matrix);
    const n = this._v.set(hit.normal[0], hit.normal[1], hit.normal[2]).applyMatrix3(this._normalMatrix).normalize();
    return {
      partId: entry.partId,
      mirrored,
      t: hit.t,
      pointWorld: [origin[0] + dir[0] * hit.t, origin[1] + dir[1] * hit.t, origin[2] + dir[2] * hit.t],
      normalWorld: [n.x, n.y, n.z],
      pointLocal: hit.point,
      normalLocal: hit.normal,
      triIndex: hit.triIndex,
    };
  }

  // ---------------------------------------------------------------------------
  // Bounds
  // ---------------------------------------------------------------------------

  /** World AABB of every part (mirrored twins included), or null when empty. */
  getAllBounds(): WorldBounds | null {
    return this.unionBounds(this.entries.values());
  }

  /** World AABB of the listed parts (unknown ids are ignored), or null. */
  getSelectionBounds(partIds: readonly string[]): WorldBounds | null {
    const picked: PartRenderEntry[] = [];
    for (const id of partIds) {
      const e = this.entries.get(id);
      if (e) picked.push(e);
    }
    return this.unionBounds(picked);
  }

  private unionBounds(entries: Iterable<PartRenderEntry>): WorldBounds | null {
    let out: WorldBounds | null = null;
    for (const e of entries) {
      const b = e.worldBounds;
      if (!out) out = { ...b };
      else {
        out.minX = Math.min(out.minX, b.minX);
        out.minY = Math.min(out.minY, b.minY);
        out.minZ = Math.min(out.minZ, b.minZ);
        out.maxX = Math.max(out.maxX, b.maxX);
        out.maxY = Math.max(out.maxY, b.maxY);
        out.maxZ = Math.max(out.maxZ, b.maxZ);
      }
    }
    return out;
  }

  /** Parts currently on screen (for the first-clay signal and tests). */
  hasParts(): boolean {
    return this.entries.size > 0;
  }

  // ---------------------------------------------------------------------------
  // WebGL context lifecycle + disposal
  // ---------------------------------------------------------------------------

  /** Context lost: free every GPU resource but keep the CPU meshes (nothing is recomputed). */
  releaseGpu(): void {
    if (this.gpuReleased) return;
    this.gpuReleased = true;
    for (const entry of this.entries.values()) entry.geometry.dispose();
    this.material.dispose();
    this.ghostMaterial.dispose();
    this.matcap?.dispose();
    this.matcap = null;
  }

  /** Context restored: rebuild materials + BufferGeometries from the surviving CPU meshes. */
  rebuildAfterContextRestore(): void {
    if (this.disposed) return;
    this.gpuReleased = false;
    this.matcap = isMatcapFinish(this.finish) ? createMatcapTexture() : null;
    this.material = createClayMaterial(this.finish, this.matcap);
    this.ghostMaterial = createGhostMaterial();
    for (const entry of this.entries.values()) {
      entry.geometry = this.buildGeometry(entry.editableMesh, entry.renderColors);
      if (entry.ownsMesh) {
        for (const name of ['position', 'normal', 'color'] as const) {
          const attr = entry.geometry.getAttribute(name);
          if (attr instanceof THREE.BufferAttribute) attr.setUsage(THREE.DynamicDrawUsage);
        }
      }
      entry.mesh.geometry = entry.geometry;
      if (entry.mirrorMesh) entry.mirrorMesh.geometry = entry.geometry;
      this.writeRenderColors(entry);
      this.applyOperation(entry, entry.operation);
    }
    this.onChange();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.entries.keys()]) this.disposeEntry(id);
    this.parent.remove(this.group);
    this.material.dispose();
    this.ghostMaterial.dispose();
    this.matcap?.dispose();
    this.matcap = null;
  }
}

/** Slab test of a ray against a padded world AABB (cheap reject before any grid is built). */
function rayHitsBounds(
  b: WorldBounds,
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  maxT: number,
): boolean {
  const pad = 0.5;
  let tMin = 0;
  let tMax = maxT;
  const lo = [b.minX - pad, b.minY - pad, b.minZ - pad] as const;
  const hi = [b.maxX + pad, b.maxY + pad, b.maxZ + pad] as const;
  for (let a = 0; a < 3; a++) {
    const o = origin[a]!;
    const d = dir[a]!;
    if (Math.abs(d) < 1e-14) {
      if (o < lo[a]! || o > hi[a]!) return false;
      continue;
    }
    let t0 = (lo[a]! - o) / d;
    let t1 = (hi[a]! - o) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return false;
  }
  return true;
}
