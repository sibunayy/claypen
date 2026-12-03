import * as THREE from 'three';
import type { WorldBounds } from '../core/sdf/bounds';
import {
  getPartWorldBounds,
  getSelectionCentroid,
  getSelectionDescendants,
  getSelectionWorldBounds,
  getTransformableSelection,
  isEffectivelyLocked,
  isEffectivelyVisible,
} from '../core/document/hierarchy';
import { isMeshAssetShape } from '../core/sdf/importedMesh';
import type { ScenePart } from '../core/sdf/types';
import { getPart } from '../core/document/document';
import { remeshTargetIds, sliceTargetIds } from '../core/document/editTargets';
import type { Vec3 } from '../core/geometry/transforms';
import type { EditableMesh } from '../core/mesh/editableMesh';
import { sliceMeshByPlane } from '../core/mesh/sliceMesh';
import { commitSliceResults, type SlicedPart } from '../store/meshUndo';
import { useDocumentStore } from '../store/documentStore';
import {
  isGizmoTool3D,
  useUIStore,
  type CameraProjection,
  type ClayFinishId,
  type GizmoMode,
} from '../store/uiStore';
import { getAsset, hasAsset, subscribeAssets, syncAssetsToWorker } from '../assets/assetStore';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { getPrintSettings, type ClayDocument } from '../core/document/types';
import type { PrintReport } from '../core/print/printChecker';
import { importStlBuffer as importStlIntoDocument, type ImportOutcome } from '../io/importFile';
import type { ExportFormatId, PrintReportResponse } from '../worker/protocol';
import { GeometryScheduler, type ExportJob } from '../worker/scheduler';
import {
  CAMERA_EASE_MS,
  CAMERA_FOV_DEG,
  VIEW_PRESET_POSES,
  clampPhi,
  easeInOutCubic,
  halfHeightForDistance,
  setOrthographicFrustum,
  shortestAngleDelta,
  type ViewPreset,
} from './cameraPresets';
import { buildGhostGroup, disposeGhostGroup } from './cutOutGhost';
import { Gizmo3D, type GizmoHost } from './gizmo3d';
import { isMatcapFinish } from './materials';
import { MeshSceneManager, type PartHit, type PartRenderEntry } from './MeshSceneManager';
import { HoverRing } from './hoverRing';
import { PointerRouter, type RouterHost } from './pointerRouter';
import {
  readBrushSettings,
  ringRadii,
  SculptInput,
  type BrushSettings,
  type BrushToolId,
  type StrokeHost,
  type BrushHit,
  type SurfaceHit,
} from './sculptInput';
import { PrintOverlay3D } from './printOverlay3d';
import { SnapGuides3D } from './snapGuides3d';
import { PipeHandles3D } from './pipeHandles3d';
import { PipeInput, selectedEditablePipeId, type PipeHost } from './pipeInput';
import { buildCutPlane, planeToLocal, SliceGesture, type SliceDraft } from './sliceInput';

/** What a finished Voxel Remesh hands back to the UI (the store commits it as one undo step). */
export interface RemeshOutcome {
  /** The parts that were fused (and will be replaced). */
  readonly targetIds: readonly string[];
  /** Fused WORLD-space mesh; `null` when there was nothing to fuse. */
  readonly mesh: EditableMesh | null;
  readonly requestedVoxelSizeMm: number;
  /** Voxel size really used (larger than requested when the grid would not fit in memory). */
  readonly voxelSizeMm: number;
  readonly triangleCount: number;
}

/** Options for `StudioController.runExport`. */
export interface RunExportOptions {
  readonly previewPng?: ArrayBuffer;
}

/** Neutral studio ground behind a captured preview (the canvas itself is transparent). */
const PREVIEW_BACKGROUND_TOP = '#ECEAE6';
const PREVIEW_BACKGROUND_BOTTOM = '#D9D6D1';

/** PBR key-light shadow map edge (iPad GPU budget; the soft PCF radius hides the lower res). */
const SHADOW_MAP_SIZE = 1024;

export interface ViewportInsets {
  readonly top: number;
  readonly right: number;
  readonly left: number;
}

export interface StudioControllerOptions {
  readonly canvas: HTMLCanvasElement;
  readonly container: HTMLElement;
  readonly initialFinish: ClayFinishId;
  readonly onPickPart: (partId: string | null) => void;
  readonly onLongPressPart?: (partId: string, clientX: number, clientY: number) => void;
  readonly onError?: (message: string | null) => void;
  readonly onFirstClay?: () => void;
}

export interface SyncDocumentOptions {
  /** Re-fit the camera to the new clay. Defaults to false; the first mount passes true. */
  readonly reframe?: boolean;
}

export interface StudioTimings {
  workerReadyMs: number | null;
  /** Mount → first clay compiled into GPU parts (the direct mesh engine: a few ms). */
  firstDraftMs: number | null;
  /** Kept for the debug handle; equals `firstDraftMs` now that there is no refinement ladder. */
  firstCrispMs: number | null;
  shaderCompileMs: number | null;
}

interface ClayPenDebugHandle {
  loseContext: () => void;
  restoreContext: () => void;
  timings: StudioTimings;
}

interface ClayPenStudioDebug {
  toClient: (world: readonly [number, number, number]) => [number, number];
  gizmoPivot: () => readonly [number, number, number] | null;
  projection: () => CameraProjection;
  /** World bounds [minX, minY, minZ, maxX, maxY, maxZ] of a part's live mesh, or null. */
  partBounds: (partId: string) => readonly number[] | null;
  /** Per-frame CPU cost of brush edits since the last reset (e2e performance gate). */
  strokeStats: () => { count: number; avgMs: number; maxMs: number };
  resetStrokeStats: () => void;
  /** Every document part (id, shape, cut-out flag, triangle count of its live mesh) for e2e checks. */
  partList: () => Array<{ id: string; shape: string; cutOut: boolean; triangles: number; mirrored: boolean }>;
  /** Client position of each knot handle of the selected pipe (empty when none are shown). */
  pipeKnotClientPositions: () => Array<[number, number]>;
  /** Number of knot handles currently shown for the selected pipe. */
  pipeHandleKnots: () => number;
  /** Ids of the selected parts / groups. */
  selection: () => string[];
}

declare global {
  interface Window {
    __claypenDebug?: ClayPenDebugHandle;
    __claypenStudio?: ClayPenStudioDebug;
  }
}

export class StudioController {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly onPickPart: (partId: string | null) => void;
  private readonly onLongPressPart?: (partId: string, clientX: number, clientY: number) => void;
  private readonly onError?: (message: string | null) => void;
  private readonly onFirstClay?: () => void;
  private readonly scheduler = new GeometryScheduler();
  private readonly mountTime = performance.now();
  private readonly timings: StudioTimings = {
    workerReadyMs: null,
    firstDraftMs: null,
    firstCrispMs: null,
    shaderCompileMs: null,
  };
  private firstClaySignaled = false;
  private compileTimer: number | null = null;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private readonly perspectiveCamera: THREE.PerspectiveCamera;
  private readonly orthoCamera: THREE.OrthographicCamera;
  private projectionMode: CameraProjection = 'perspective';
  private readonly fovDeg = CAMERA_FOV_DEG;
  private clayGroup: THREE.Group;
  /** Per-part GPU meshes: the live renderer (no worker, no voxel rebuild on edits). */
  private readonly parts: MeshSceneManager;
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private groundMesh: THREE.Mesh;
  private groundMat: THREE.ShadowMaterial;
  private contactMesh: THREE.Mesh;
  private contactMat: THREE.MeshBasicMaterial;
  private contactTex: THREE.CanvasTexture | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;

  private currentFinish: ClayFinishId;
  private pickedPartId: string | null = null;
  /** The document last synced (re-synced when a late asset arrives or on retry). */
  private currentDoc: ClayDocument | null = null;
  private ghostParts: readonly ScenePart[] = [];
  private ghostGroup: THREE.Group | null = null;

  // Brush input: pointer policy (router), stroke engine, surface-aligned hover ring
  private readonly sculpt: SculptInput;
  private readonly input: PointerRouter;
  private ring: HoverRing | null = null;
  private snapGuides: SnapGuides3D | null = null;
  private pipeHandles: PipeHandles3D | null = null;
  private readonly slice = new SliceGesture();
  private printOverlay: PrintOverlay3D | null = null;
  private unsubscribeAssets: (() => void) | null = null;
  private gizmo: Gizmo3D | null = null;
  private gizmoIds: readonly string[] = [];
  private gizmoPivotWorld: Vec3 | null = null;
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _normal = new THREE.Vector3();
  private readonly _point = new THREE.Vector3();
  private readonly _plane = new THREE.Plane();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();

  /** Parts the brushes must skip: locked parts (hierarchy-aware) and Cut Outs (shown as ghosts). */
  private brushBlocked: ReadonlySet<string> = new Set();
  private readonly brushAccept = (entry: PartRenderEntry): boolean =>
    entry.operation !== 'subtract' && !this.brushBlocked.has(entry.partId);
  /** True while `tick` drains stroke samples: edits made then are rendered by that same frame. */
  private inFrame = false;
  /** CPU cost of the brush work per frame (kernels + attribute upload; not GPU time). */
  private readonly strokeStats = { count: 0, totalMs: 0, maxMs: 0 };

  private readonly strokeHost: StrokeHost = {
    raycast: (x, y, partId) => this.raycastBrush(x, y, partId),
    planePoint: (x, y, through) => this.dragPoint(x, y, through),
    cameraDir: () => this.cameraDirToward(),
    acquire: (partId) => this.parts.createSculptTarget(partId),
    adopt: (partId, shape, params) => this.parts.adoptCommittedMesh(partId, shape, params),
    onStrokeStart: () => this.beginStroke(),
    onStrokeEnd: () => this.endStroke(),
    onCursor: (hit, settings, tool) => {
      if (hit) this.updateRing(hit, settings, tool);
    },
  };

  private readonly routerHost: RouterHost = {
    stopInertia: () => this.stopInertia(),
    orbitBy: (dx, dy) => this.orbitBy(dx, dy),
    panBy: (dx, dy) => this.panBy(dx, dy),
    zoomBy: (s) => this.zoomBy(s),
    pickAt: (x, y) => this.pickAtClientPos(x, y),
    openPartMenuAt: (x, y) => this.openPartMenuAt(x, y),
    showHover: (x, y, tool) => this.showHover(x, y, tool),
    hideHover: () => this.hideHover(),
    requestFrame: () => this.invalidate(),
    gizmoHitTest: (x, y) =>
      this.gizmo?.hitTest(x, y, this.camera, this.canvas.getBoundingClientRect()) ?? false,
    gizmoDragStart: (x, y) =>
      this.gizmo?.beginDrag(x, y, this.camera, this.canvas.getBoundingClientRect()) ?? false,
    gizmoDragMove: (x, y) =>
      this.gizmo?.updateDrag(x, y, this.camera, this.canvas.getBoundingClientRect()),
    gizmoDragEnd: (commit) => {
      this.gizmo?.endDrag(commit);
      this.snapGuides?.clear();
    },
    sliceBegin: (x, y) => this.slice.begin(x, y),
    sliceMove: (x, y) => this.slice.move(x, y),
    sliceEnd: (commit) => this.finishSlice(commit),
    pipeKnotBegin: (x, y) => this.pipe.beginKnot(x, y),
    pipeKnotMove: (x, y) => this.pipe.moveKnot(x, y),
    pipeKnotEnd: (commit) => this.pipe.endKnot(commit),
    pipeDrawBegin: (x, y) => this.pipe.beginDraw(x, y),
    pipeDrawMove: (x, y) => this.pipe.moveDraw(x, y),
    pipeDrawEnd: (commit) => {
      this.pipe.endDraw(commit);
    },
  };

  /** Pipe tool: raycasts / planes / matrices the pure `PipeInput` needs. */
  private readonly pipeHost: PipeHost = {
    surfaceAt: (x, y) => {
      const ray = this.pointerRay(x, y);
      if (!ray) return null;
      const hit = this.parts.raycastAll(ray.origin, ray.dir, (e) => e.operation !== 'subtract');
      return hit ? { point: hit.pointWorld, normal: hit.normalWorld } : null;
    },
    planePoint: (x, y, through) => this.dragPoint(x, y, through),
    orbitTarget: () => [this.target.x, this.target.y, this.target.z],
    showPreview: (points, r0, r1) => {
      this.pipeHandles?.setPreview(points, r0, r1);
    },
    localToWorld: (id, p) => {
      const entry = this.parts.getEntry(id);
      if (!entry) return null;
      this._point.set(p[0], p[1], p[2]).applyMatrix4(entry.mesh.matrix);
      return [this._point.x, this._point.y, this._point.z];
    },
    worldToLocal: (id, p) => {
      const entry = this.parts.getEntry(id);
      if (!entry) return null;
      this._invMatrix.copy(entry.mesh.matrix).invert();
      this._point.set(p[0], p[1], p[2]).applyMatrix4(this._invMatrix);
      return [this._point.x, this._point.y, this._point.z];
    },
    hitKnot: (_id, x, y) =>
      this.pipeHandles?.hitTest(x, y, this.camera, this.canvas.getBoundingClientRect()) ?? -1,
    invalidate: () => this.invalidate(),
  };
  private readonly pipe = new PipeInput(this.pipeHost);
  private readonly _invMatrix = new THREE.Matrix4();

  private readonly gizmoHost: GizmoHost = {
    selectionBounds: () => {
      const doc = useDocumentStore.getState().history.present;
      return getSelectionWorldBounds(doc, this.gizmoIds);
    },
    siblingBounds: () => {
      const doc = useDocumentStore.getState().history.present;
      const inside = new Set(getSelectionDescendants(doc, this.gizmoIds));
      const out: WorldBounds[] = [];
      for (const part of doc.parts) {
        if (inside.has(part.id) || !isEffectivelyVisible(doc, part.id)) continue;
        out.push(getPartWorldBounds(doc, part));
      }
      return out;
    },
    snapEnabled: () => useUIStore.getState().snapEnabled,
    gridMm: () => useUIStore.getState().snapGridMm,
    onBegin: () => {
      useDocumentStore.getState().beginTransformPreview();
    },
    onChange: (delta, guides) => {
      useDocumentStore.getState().applyTransformPreview(delta);
      this.snapGuides?.show(guides);
      this.invalidate();
    },
    onCommit: () => {
      useDocumentStore.getState().commitTransformPreview('Transform');
      this.snapGuides?.clear();
      this.refreshGizmo();
      this.invalidate();
    },
    onCancel: () => {
      useDocumentStore.getState().cancelTransformPreview();
      this.snapGuides?.clear();
      this.refreshGizmo();
      this.invalidate();
    },
    requestRender: () => this.invalidate(),
  };

  private width = 600;
  private height = 400;
  private insets: ViewportInsets = { top: 0, right: 0, left: 0 };
  private sceneRadius = 38;
  private userZoomed = false;

  // Orbit spherical state around target (0, 14, 0)
  private readonly target = new THREE.Vector3(0, 14, 0);
  private theta = 0.42;
  private phi = 1.08;
  private radius = 128;
  private velTheta = 0;
  private velPhi = 0;

  private rafId: number | null = null;
  private contextLost = false;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private dprMediaQuery: MediaQueryList | null = null;
  private cameraAnim: {
    readonly startTheta: number;
    readonly startPhi: number;
    readonly targetTheta: number;
    readonly targetPhi: number;
    readonly startedAt: number;
  } | null = null;

  constructor(options: StudioControllerOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.onPickPart = options.onPickPart;
    this.onLongPressPart = options.onLongPressPart;
    this.onError = options.onError;
    this.onFirstClay = options.onFirstClay;
    this.currentFinish = options.initialFinish;

    // Warm worker immediately so script fetch/parse overlaps Three.js setup
    this.scheduler.warmup(() => {
      if (this.timings.workerReadyMs === null) {
        this.timings.workerReadyMs = Math.round(performance.now() - this.mountTime);
      }
    });

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // ACESFilmicToneMapping at 1.05 exposure preserves warm clay saturation
    // without clipping upper-left diffuse or clearcoat highlights.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.perspectiveCamera = new THREE.PerspectiveCamera(this.fovDeg, 1, 1, 2000);
    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
    this.perspectiveCamera.position.set(0, 30, 120);
    this.orthoCamera.position.copy(this.perspectiveCamera.position);

    this.clayGroup = new THREE.Group();
    this.scene.add(this.clayGroup);
    this.parts = new MeshSceneManager(this.clayGroup, this.currentFinish, () => this.invalidate());

    // 3-point studio lighting: warm key (soft shadows), raised neutral fill, cool rim
    this.keyLight = new THREE.DirectionalLight(0xfff2e4, 1.9);
    this.keyLight.position.set(-60, 90, 75);
    // Clay MatCap bakes its shading: no shadow pass at all.
    this.keyLight.castShadow = !isMatcapFinish(this.currentFinish);
    this.keyLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.keyLight.shadow.radius = 8;
    this.keyLight.shadow.camera.left = -55;
    this.keyLight.shadow.camera.right = 55;
    this.keyLight.shadow.camera.top = 55;
    this.keyLight.shadow.camera.bottom = -55;
    this.keyLight.shadow.camera.near = 20;
    this.keyLight.shadow.camera.far = 260;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.35;
    this.scene.add(this.keyLight);

    this.hemiLight = new THREE.HemisphereLight(0xf6f7fa, 0x5c524a, 1.1);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(0xc4dcff, 1.35);
    this.rimLight.position.set(72, 48, -78);
    this.scene.add(this.rimLight);

    // Defer procedural PMREM + explicit shader compilation past first paint so
    // the warm-up silhouette renders without a main-thread freeze.
    this.compileTimer = window.setTimeout(() => {
      this.compileTimer = null;
      if (this.disposed || this.contextLost) return;
      const t0 = performance.now();
      this.buildStudioEnvironment();
      this.renderer.compile(this.scene, this.camera);
      this.timings.shaderCompileMs = Math.round(performance.now() - t0);
      this.invalidate();
    }, 0);

    // 100 × 100 mm shadow-catcher floor plane at Y = 0
    const groundGeo = new THREE.PlaneGeometry(100, 100);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMat = new THREE.ShadowMaterial({ color: 0x18120e, opacity: 0.1 });
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.position.y = 0;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    // Soft procedural contact gradient directly under the clay mass
    this.contactTex = this.buildContactTexture();
    const contactGeo = new THREE.PlaneGeometry(92, 74);
    contactGeo.rotateX(-Math.PI / 2);
    this.contactMat = new THREE.MeshBasicMaterial({
      map: this.contactTex,
      transparent: true,
      depthWrite: false,
    });
    this.contactMesh = new THREE.Mesh(contactGeo, this.contactMat);
    this.contactMesh.position.y = 0.05;
    this.scene.add(this.contactMesh);

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        this.resize(width, height);
      }
    });
    this.resizeObserver.observe(this.container);

    const rect = this.container.getBoundingClientRect();
    this.resize(rect.width, rect.height);

    this.ring = new HoverRing(this.scene);
    this.snapGuides = new SnapGuides3D(this.scene);
    this.gizmo = new Gizmo3D(this.scene, this.gizmoHost);
    this.pipeHandles = new PipeHandles3D(this.scene);
    this.printOverlay = new PrintOverlay3D(this.scene, () => this.invalidate());
    this.sculpt = new SculptInput(this.strokeHost);
    this.input = new PointerRouter(this.canvas, this.routerHost, this.sculpt);

    // A mesh arrived (hydrated / imported): re-sync so box stand-ins become the real thing.
    this.unsubscribeAssets = subscribeAssets(() => {
      if (!this.disposed) this.retry();
    });

    this.bindEvents();
    this.bindDprListener();
    this.exposeDevDebug();
    this.exposeStudioDebug();
    this.refreshGizmo();
  }

  /** Camera currently driving rendering / raycasts. */
  private get camera(): THREE.Camera {
    return this.projectionMode === 'orthographic' ? this.orthoCamera : this.perspectiveCamera;
  }

  private buildContactTexture(): THREE.CanvasTexture {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (ctx) {
      const half = size / 2;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, 'rgba(26, 20, 16, 0.28)');
      grad.addColorStop(0.45, 'rgba(26, 20, 16, 0.11)');
      grad.addColorStop(1, 'rgba(26, 20, 16, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Generates a procedural equirectangular studio environment (warm overhead softbox,
   * neutral horizon, cool dark floor bounce) and runs it through PMREMGenerator.
   */
  private buildStudioEnvironment(): void {
    const w = 64;
    const h = 32;
    const data = new Uint8Array(w * h * 4);

    for (let y = 0; y < h; y++) {
      // v = 0 at bottom, 1 at top
      const v = y / (h - 1);
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const idx = (y * w + x) * 4;

        let r: number;
        let g: number;
        let b: number;

        if (v > 0.52) {
          // Upper hemisphere: neutral-warm studio sky
          const t = (v - 0.52) / 0.48;
          r = 165 + t * 88;
          g = 166 + t * 78;
          b = 172 + t * 60;
        } else {
          // Lower hemisphere: cool dark studio bounce
          const t = v / 0.52;
          r = 58 + t * 107;
          g = 62 + t * 104;
          b = 70 + t * 102;
        }

        // Soft upper-left key softbox highlight for crisp Glossy Toy reflections
        const du = Math.min(Math.abs(u - 0.32), 1 - Math.abs(u - 0.32));
        const dv = v - 0.78;
        const spot = Math.exp(-(du * du * 36 + dv * dv * 28));
        r = Math.min(255, r + spot * 65);
        g = Math.min(255, g + spot * 60);
        b = Math.min(255, b + spot * 52);

        data[idx] = Math.round(r);
        data[idx + 1] = Math.round(g);
        data[idx + 2] = Math.round(b);
        data[idx + 3] = 255;
      }
    }

    const eqTex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    eqTex.magFilter = THREE.LinearFilter;
    eqTex.minFilter = THREE.LinearFilter;
    eqTex.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromEquirectangular(eqTex);
    eqTex.dispose();
    pmrem.dispose();

    this.envRT?.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
  }

  private bindDprListener(): void {
    try {
      if (typeof window.matchMedia !== 'function') return;
      this.dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      this.dprMediaQuery.addEventListener('change', this.handleDprChange);
    } catch {
      // Ignore unsupported media queries
    }
  }

  private handleDprChange = (): void => {
    if (this.disposed) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.invalidate();
    if (this.dprMediaQuery) {
      this.dprMediaQuery.removeEventListener('change', this.handleDprChange);
      this.bindDprListener();
    }
  };

  private exposeDevDebug(): void {
    if (!import.meta.env.DEV) return;
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_lose_context');
    window.__claypenDebug = {
      loseContext: () => ext?.loseContext(),
      restoreContext: () => ext?.restoreContext(),
      timings: this.timings,
    };
  }

  /** Test / debug hook: world mm → client px, and the live gizmo pivot. */
  private exposeStudioDebug(): void {
    window.__claypenStudio = {
      toClient: (world) => {
        const rect = this.canvas.getBoundingClientRect();
        const v = new THREE.Vector3(world[0], world[1], world[2]).project(this.camera);
        return [
          rect.left + (v.x * 0.5 + 0.5) * rect.width,
          rect.top + (-v.y * 0.5 + 0.5) * rect.height,
        ];
      },
      gizmoPivot: () => this.gizmoPivotWorld,
      projection: () => this.projectionMode,
      partBounds: (partId) => {
        const b = this.parts.getSelectionBounds([partId]);
        return b ? [b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ] : null;
      },
      strokeStats: () => ({
        count: this.strokeStats.count,
        avgMs: this.strokeStats.count > 0 ? this.strokeStats.totalMs / this.strokeStats.count : 0,
        maxMs: this.strokeStats.maxMs,
      }),
      resetStrokeStats: () => {
        this.strokeStats.count = 0;
        this.strokeStats.totalMs = 0;
        this.strokeStats.maxMs = 0;
      },
      partList: () =>
        useDocumentStore.getState().history.present.parts.map((p) => ({
          id: p.id,
          shape: p.shape,
          cutOut: p.operation === 'subtract',
          triangles: (this.parts.getEntry(p.id)?.editableMesh.indices.length ?? 0) / 3,
          mirrored: p.mirrorX,
        })),
      pipeKnotClientPositions: () => {
        const rect = this.canvas.getBoundingClientRect();
        const out: Array<[number, number]> = [];
        for (let i = 0; i < (this.pipeHandles?.knotCount ?? 0); i++) {
          const k = this.pipeHandles?.knotWorld(i);
          if (!k) continue;
          const v = new THREE.Vector3(k[0], k[1], k[2]).project(this.camera);
          out.push([rect.left + (v.x * 0.5 + 0.5) * rect.width, rect.top + (-v.y * 0.5 + 0.5) * rect.height]);
        }
        return out;
      },
      pipeHandleKnots: () => this.pipeHandles?.knotCount ?? 0,
      selection: () => [...useDocumentStore.getState().selectedIds],
    };
  }

  private bindEvents(): void {
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private prefersReducedMotion(): boolean {
    try {
      return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch {
      return false;
    }
  }

  /**
   * Brings the GPU parts in line with `doc`. Transform-only edits rewrite mesh matrices (0 ms);
   * geometry edits recompile just the touched part (< 3 ms, main thread, no worker).
   */
  syncDocument(doc: ClayDocument, options: SyncDocumentOptions = {}): void {
    if (this.disposed) return;
    this.currentDoc = doc;
    this.parts.syncDocument(doc, this.currentFinish, this.pickedPartId, getAsset);
    const blocked = new Set<string>();
    for (const part of doc.parts) if (isEffectivelyLocked(doc, part.id)) blocked.add(part.id);
    this.brushBlocked = blocked;
    this.refreshPipeHandles();
    this.onError?.(null);

    if (options.reframe === true) {
      const bounds = this.parts.getAllBounds();
      if (bounds) this.frameBounds(bounds);
    }
    if (this.timings.firstDraftMs === null && this.parts.hasParts()) {
      this.timings.firstDraftMs = Math.round(performance.now() - this.mountTime);
      this.timings.firstCrispMs = this.timings.firstDraftMs;
    }
    this.invalidate();
  }

  /** Re-syncs the last document (a late asset arrived, or the error banner's "Try again"). */
  retry(): void {
    if (this.currentDoc) this.syncDocument(this.currentDoc);
  }

  /** Per-part mesh renderer: Phase 2's brush engine reaches the editable meshes through here. */
  getMeshScene(): MeshSceneManager {
    return this.parts;
  }

  // ---------------------------------------------------------------------------

  // Milestone 6: assets, print check, export, preview capture. The studio owns the ONE geometry
  // worker; every other surface (popover, export sheet, drop overlay) goes through these.
  // ---------------------------------------------------------------------------

  /** The app's single geometry scheduler (shared with Print Check, Export and file import). */
  getScheduler(): GeometryScheduler {
    return this.scheduler;
  }

  /**
   * Registers every imported mesh `parts` reference with the worker (posted synchronously, so a
   * build requested next already sees it). Returns true when something new was registered.
   */
  private ensureAssets(parts: readonly ScenePart[]): boolean {
    if (this.disposed) return false;
    let needsRegistering = false;
    for (const part of parts) {
      const id = isMeshAssetShape(part.shape) ? part.params.assetId : undefined;
      if (id !== undefined && hasAsset(id) && !this.scheduler.hasAsset(id)) {
        needsRegistering = true;
        break;
      }
    }
    if (needsRegistering) void syncAssetsToWorker(this.scheduler, parts).catch(() => undefined);
    return needsRegistering;
  }

  /** Print Check on the live document. A newer check supersedes (resolves `null`) an older one. */
  runPrintCheck(plateSizeMm: readonly [number, number, number]): Promise<PrintReportResponse | null> {
    const doc = useDocumentStore.getState().history.present;
    const parts = documentToSceneParts(doc);
    this.ensureAssets(parts);
    return this.scheduler.printCheck({
      parts,
      sculpt: doc.sculptField,
      paint: doc.paintField,
      flattenBase: getPrintSettings(doc).flattenBase,
      plateSizeMm,
    });
  }

  /** Meshes the live document at crisp 0.5 mm and encodes `format` in the worker. */
  runExport(format: ExportFormatId, options: RunExportOptions = {}): ExportJob {
    const doc = useDocumentStore.getState().history.present;
    const parts = documentToSceneParts(doc);
    this.ensureAssets(parts);
    return this.scheduler.exportModel({
      parts,
      sculpt: doc.sculptField,
      paint: doc.paintField,
      format,
      finish: doc.finish,
      flattenBase: getPrintSettings(doc).flattenBase,
      name: doc.title,
      // Slicers are Z-up (the worker default); GLB and USDZ stay Y-up.
      ...(format === 'stl' || format === '3mf' ? { upAxis: 'z' as const } : {}),
      ...(options.previewPng ? { previewPng: options.previewPng } : {}),
    });
  }

  /** Imports STL bytes through the shared worker (used by the drop overlay and file picker). */
  importStlBuffer(buffer: ArrayBuffer, name: string): Promise<ImportOutcome> {
    return importStlIntoDocument(buffer, name, this.scheduler);
  }

  /** Shows (or clears with `null`) the amber thin-wall / coral floating-piece highlights. */
  setPrintHighlights(report: PrintReport | null): void {
    this.printOverlay?.setHighlights(report);
  }

  /**
   * Renders the scene RIGHT NOW and copies it out in the same task, so the read can never hit a
   * cleared WebGL drawing buffer. Helpers (gizmo, hover ring, highlights, ghost) are hidden for
   * the shot. Returns a `data:image/png` URL downscaled so its longest side is ≤ `maxSize`, or
   * `''` when there is no live context.
   */
  capturePreviewPng(maxSize = 512): string {
    if (this.disposed || this.contextLost) return '';
    const hidden: THREE.Object3D[] = [];
    for (const child of this.scene.children) {
      const keep =
        child === this.clayGroup ||
        child === this.groundMesh ||
        child === this.contactMesh ||
        (child as THREE.Light).isLight === true;
      if (!keep && child.visible) {
        child.visible = false;
        hidden.push(child);
      }
    }
    try {
      this.camera.updateMatrixWorld();
      this.renderer.render(this.scene, this.camera);
      const src = this.canvas;
      if (src.width === 0 || src.height === 0) return '';
      const scale = Math.min(1, Math.max(32, maxSize) / Math.max(src.width, src.height));
      const w = Math.max(1, Math.round(src.width * scale));
      const h = Math.max(1, Math.round(src.height * scale));
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d');
      if (!ctx) return '';
      const ground = ctx.createLinearGradient(0, 0, 0, h);
      ground.addColorStop(0, PREVIEW_BACKGROUND_TOP);
      ground.addColorStop(1, PREVIEW_BACKGROUND_BOTTOM);
      ctx.fillStyle = ground;
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, w, h); // same task as render(): the buffer is still intact
      return out.toDataURL('image/png');
    } finally {
      for (const child of hidden) child.visible = true;
      this.invalidate();
    }
  }

  setFinish(finish: ClayFinishId): void {
    if (this.currentFinish === finish) return;
    this.currentFinish = finish;
    // Clay MatCap bakes its shading, so the shadow pass is switched off entirely for it.
    this.keyLight.castShadow = !isMatcapFinish(finish);
    // Re-materials + re-colours every part (no re-mesh needed).
    this.parts.setFinish(finish);
    this.refreshShadows();
    this.invalidate();
  }

  /**
   * Phase 2 hook: while a brush stroke streams geometry edits, turn the per-frame shadow-map
   * refresh off and call `refreshShadows()` once when the stroke ends.
   */
  setShadowAutoUpdate(enabled: boolean): void {
    this.renderer.shadowMap.autoUpdate = enabled;
    if (enabled) this.refreshShadows();
  }

  /** Re-renders the shadow map on the next frame (needed after edits while auto-update is off). */
  refreshShadows(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  /** Shows (or clears) the translucent coral wireframe for the selected Cut Out part(s). */
  setCutOutGhost(parts: readonly ScenePart[]): void {
    this.ghostParts = parts;
    this.rebuildGhost();
    this.invalidate();
  }

  private rebuildGhost(): void {
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeGhostGroup(this.ghostGroup);
      this.ghostGroup = null;
    }
    if (this.ghostParts.length === 0 || this.contextLost) return;
    this.ghostGroup = buildGhostGroup(this.ghostParts);
    this.scene.add(this.ghostGroup);
  }

  setInsets(insets: ViewportInsets): void {
    if (
      this.insets.top === insets.top &&
      this.insets.right === insets.right &&
      this.insets.left === insets.left
    ) {
      return;
    }
    this.insets = insets;
    this.fitCameraToClearArea();
    this.applyCameraViewOffset();
    this.invalidate();
  }

  setPickedPartId(partId: string | null): void {
    if (this.pickedPartId === partId) return;
    this.pickedPartId = partId;
    this.parts.setPickedPartId(partId);
    this.invalidate();
  }

  // ---------------------------------------------------------------------------
  // Camera presets, framing & projection. React chrome drives these through `studioBus`
  // (or direct calls), never through a React render.
  // ---------------------------------------------------------------------------

  setProjectionMode(mode: CameraProjection): void {
    if (useUIStore.getState().cameraProjection !== mode) {
      useUIStore.getState().setCameraProjection(mode);
    }
    if (this.projectionMode === mode) return;
    this.projectionMode = mode;
    this.syncCameraFrustum();
    this.updateCameraTransform();
    this.invalidate();
  }

  toggleProjection(): void {
    this.setProjectionMode(
      this.projectionMode === 'perspective' ? 'orthographic' : 'perspective',
    );
  }

  /** Smoothly eases to an orientation pill (~240 ms); snaps instantly for reduced motion. */
  setViewPreset(preset: ViewPreset): void {
    const pose = VIEW_PRESET_POSES[preset];
    const targetTheta = this.theta + shortestAngleDelta(this.theta, pose.theta);
    const targetPhi = clampPhi(pose.phi);
    this.stopInertia();
    if (this.prefersReducedMotion() || this.disposed) {
      this.cancelCameraAnim();
      this.theta = targetTheta;
      this.phi = targetPhi;
      this.updateCameraTransform();
      this.invalidate();
      return;
    }
    this.cameraAnim = {
      startTheta: this.theta,
      startPhi: this.phi,
      targetTheta,
      targetPhi,
      startedAt: performance.now(),
    };
    this.invalidate();
  }

  private cancelCameraAnim(): void {
    this.cameraAnim = null;
  }

  /** Fits the whole clay scene in the unobstructed clear area. */
  frameAll(): void {
    const bounds = this.parts.getAllBounds();
    if (bounds) this.frameBounds(bounds);
  }

  /** Fits the current selection (parts + groups) in the clear area. */
  frameSelected(): void {
    const doc = useDocumentStore.getState().history.present;
    const ids = useDocumentStore.getState().selectedIds;
    const bounds = getSelectionWorldBounds(doc, ids);
    if (bounds) this.frameBounds(bounds);
    else this.frameAll();
  }

  private frameBounds(bounds: WorldBounds): void {
    const dx = (bounds.maxX - bounds.minX) * 0.5;
    const dy = (bounds.maxY - bounds.minY) * 0.5;
    const dz = (bounds.maxZ - bounds.minZ) * 0.5;
    this.sceneRadius = Math.max(10, Math.hypot(dx, dy, dz));
    this.target.set(
      (bounds.minX + bounds.maxX) * 0.5,
      (bounds.minY + bounds.maxY) * 0.5,
      (bounds.minZ + bounds.maxZ) * 0.5,
    );
    this.userZoomed = false;
    this.stopInertia();
    this.cancelCameraAnim();
    this.fitCameraToClearArea();
    this.invalidate();
  }

  setGizmoMode(mode: GizmoMode): void {
    useUIStore.getState().setGizmoMode(mode);
    this.gizmo?.setMode(mode);
    this.invalidate();
  }

  /** Refreshes gizmo visibility / pivot / mode from the stores (selection or tool changes). */
  refreshGizmo(): void {
    if (!this.gizmo) return;
    const docState = useDocumentStore.getState();
    const ui = useUIStore.getState();
    const rawIds =
      docState.selectedIds.length > 0
        ? docState.selectedIds
        : docState.selectedPartId !== null
          ? [docState.selectedPartId]
          : [];
    const ids = getTransformableSelection(docState.history.present, rawIds);
    this.gizmoIds = ids;
    const pivot =
      ids.length > 0 ? getSelectionCentroid(docState.history.present, ids) : null;
    this.gizmoPivotWorld = pivot;
    this.gizmo.setPivot(pivot);
    this.gizmo.setMode(ui.gizmoMode);
    this.gizmo.setVisible(isGizmoTool3D(ui.activeTool3D) && pivot !== null);
    if (!isGizmoTool3D(ui.activeTool3D)) {
      this.gizmo.cancelDrag();
      this.snapGuides?.clear();
    }
    this.refreshPipeHandles();
    this.invalidate();
  }

  /**
   * Knot handles follow the SELECTED pipe while the Pipe tool is live (and are hidden otherwise).
   * Called after every document sync and tool / selection change.
   */
  private refreshPipeHandles(): void {
    const handles = this.pipeHandles;
    if (!handles) return;
    let knots: Vec3[] | null = null;
    if (useUIStore.getState().activeTool3D === 'pipe') {
      const id = selectedEditablePipeId();
      const entry = id !== null ? this.parts.getEntry(id) : undefined;
      const part = id !== null ? getPart(useDocumentStore.getState().history.present, id) : undefined;
      const points = part?.params.pipePoints;
      if (entry && points) {
        knots = points.map((p): Vec3 => {
          this._point.set(p[0], p[1], p[2]).applyMatrix4(entry.mesh.matrix);
          return [this._point.x, this._point.y, this._point.z];
        });
      }
    }
    handles.setKnots(knots);
    this.invalidate();
  }

  /** Ends the Slice drag; a real drag cuts the clay along the camera-aligned plane. */
  private finishSlice(commit: boolean): void {
    const line = this.slice.end(commit);
    if (line) this.performSlice(line);
  }

  /**
   * Cuts every targeted part with the plane through the dragged line (ONE undo step). Perspective:
   * the plane runs through the camera and both rays; orthographic: along the view direction.
   */
  private performSlice(line: SliceDraft): void {
    const ui = useUIStore.getState();
    const store = useDocumentStore.getState();
    const rayA = this.pointerRay(line.ax, line.ay);
    const rayB = this.pointerRay(line.bx, line.by);
    if (!rayA || !rayB) return;
    this.camera.getWorldDirection(this._normal);
    const forward: Vec3 = [this._normal.x, this._normal.y, this._normal.z];
    const plane = buildCutPlane(
      {
        orthographic: this.projectionMode === 'orthographic',
        originA: rayA.origin,
        dirA: rayA.dir,
        originB: rayB.origin,
        dirB: rayB.dir,
        forward,
      },
      ui.sliceFlip,
    );
    if (!plane) return;

    const results: SlicedPart[] = [];
    for (const id of sliceTargetIds(store.history.present, store.selectedIds)) {
      const entry = this.parts.getEntry(id);
      if (!entry || entry.placeholder) continue;
      const local = planeToLocal(plane, entry.mesh.matrix.elements);
      const mesh = entry.editableMesh;
      const cut = sliceMeshByPlane(mesh, local.normal, local.offset, ui.sliceMode);
      if (ui.sliceMode === 'trim') {
        if (cut.kept === mesh) continue; // the line missed this part
        results.push({ partId: id, kept: cut.kept, discarded: null });
      } else {
        if (cut.kept === mesh || (cut.kept === null && cut.discarded === mesh)) continue;
        results.push({ partId: id, kept: cut.kept, discarded: cut.discarded });
      }
    }
    if (results.length === 0) {
      store.showToast('Draw the line across some clay to slice it');
      return;
    }
    const summary = commitSliceResults(results, ui.sliceMode);
    if (!summary) return;
    store.showToast(
      ui.sliceMode === 'trim'
        ? results.length === 1
          ? 'Trimmed the clay'
          : `Trimmed ${results.length} pieces`
        : summary.created === 1
          ? 'Split into 2 pieces'
          : `Split ${summary.created} pieces`,
    );
  }

  /**
   * Voxel Remesh: fuses the chosen parts (Cut Outs included) in the geometry worker. Resolves with
   * the fused WORLD-space mesh for the caller to commit as one undo step; `null` when cancelled or
   * superseded. Rejects with a plain-English error if the worker fails.
   */
  async runVoxelRemesh(
    scope: 'selected' | 'all',
    detailMm: number,
    blendMm: number,
  ): Promise<RemeshOutcome | null> {
    const store = useDocumentStore.getState();
    const doc = store.history.present;
    const targetIds = remeshTargetIds(doc, scope, store.selectedIds);
    const wanted = new Set(targetIds);
    const parts = documentToSceneParts(doc).filter((p) => wanted.has(p.id));
    if (parts.length === 0 || !parts.some((p) => p.operation === 'add')) {
      return { targetIds, mesh: null, requestedVoxelSizeMm: detailMm, voxelSizeMm: detailMm, triangleCount: 0 };
    }
    this.ensureAssets(parts);
    const res = await this.scheduler.voxelRemesh({ parts, voxelSizeMm: detailMm, blendRadiusMm: blendMm }).promise;
    if (!res) return null;
    const empty = res.indices.length === 0;
    const mesh: EditableMesh | null = empty
      ? null
      : {
          positions: res.positions,
          normals: res.normals,
          colors: res.colors,
          indices: res.indices,
          bounds: { min: [...res.bounds.min], max: [...res.bounds.max] },
        };
    return {
      targetIds,
      mesh,
      requestedVoxelSizeMm: res.requestedVoxelSizeMm,
      voxelSizeMm: res.voxelSizeMm,
      triangleCount: res.triangleCount,
    };
  }

  /** Escape / 2-finger cancel: abort a live gizmo drag and roll the preview back. */
  cancelTransform(): void {
    // A live brush stroke, slice line or pipe stroke rolls back instantly too.
    if (this.sculpt.active || this.input.busy) this.input.cancelAll();
    this.gizmo?.cancelDrag();
    this.snapGuides?.clear();
    useDocumentStore.getState().cancelTransformPreview();
    this.refreshGizmo();
    this.invalidate();
  }


  private resize(width: number, height: number): void {
    if (width <= 0 || height <= 0 || this.disposed) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.syncCameraFrustum();
    this.fitCameraToClearArea();
    this.applyCameraViewOffset();
    this.invalidate();
  }

  /** Keeps both cameras' frustums in step with the pane size and the orbit distance. */
  private syncCameraFrustum(): void {
    if (this.width <= 0 || this.height <= 0) return;
    const aspect = this.width / this.height;
    this.perspectiveCamera.aspect = aspect;
    this.perspectiveCamera.fov = this.fovDeg;
    this.perspectiveCamera.updateProjectionMatrix();

    const halfHeight = halfHeightForDistance(this.radius, this.fovDeg);
    setOrthographicFrustum(this.orthoCamera, this.width, this.height, halfHeight);
    this.applyCameraViewOffset();
  }

  /**
   * Fits camera distance to the unobstructed clear area (pane minus overlapping chrome)
   * with a guaranteed minimum 28 px margin on every edge so narrow Slide Over (375 px)
   * never clips or crowds the silhouette.
   */
  private fitCameraToClearArea(): void {
    if (this.width <= 0 || this.height <= 0 || this.userZoomed) return;

    const minMarginPx = 24;
    const clearW = Math.max(80, this.width - this.insets.left - this.insets.right);
    const clearH = Math.max(80, this.height - this.insets.top);
    const usableW = Math.max(40, clearW - minMarginPx * 2);
    const usableH = Math.max(40, clearH - minMarginPx * 2);

    const fillW = Math.min(0.72, usableW / clearW);
    const fillH = Math.min(0.72, usableH / clearH);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.fovDeg * 0.5));
    const aspect = this.width / this.height;

    const effHalfTanV = tanHalfFov * (clearH / this.height);
    const effHalfTanH = tanHalfFov * aspect * (clearW / this.width);

    const sinHalfV = effHalfTanV / Math.hypot(1, effHalfTanV);
    const sinHalfH = effHalfTanH / Math.hypot(1, effHalfTanH);

    const distV = this.sceneRadius / (fillH * Math.max(0.02, sinHalfV));
    const distH = this.sceneRadius / (fillW * Math.max(0.02, sinHalfH));

    this.radius = Math.max(70, Math.min(900, Math.max(distV, distH)));
    this.syncCameraFrustum();
    this.updateCameraTransform();
  }

  private applyCameraViewOffset(): void {
    if (this.width <= 0 || this.height <= 0) return;
    const shiftX = (this.insets.left - this.insets.right) * 0.5;
    const shiftY = this.insets.top * 0.5;
    for (const camera of [this.perspectiveCamera, this.orthoCamera]) {
      if (Math.abs(shiftX) < 0.5 && Math.abs(shiftY) < 0.5) {
        camera.clearViewOffset();
      } else {
        camera.setViewOffset(
          this.width,
          this.height,
          -shiftX,
          -shiftY,
          this.width,
          this.height,
        );
      }
    }
  }

  private updateCameraTransform(): void {
    const sinPhi = Math.sin(this.phi);
    const x = this.target.x + this.radius * sinPhi * Math.sin(this.theta);
    const y = this.target.y + this.radius * Math.cos(this.phi);
    const z = this.target.z + this.radius * sinPhi * Math.cos(this.theta);
    for (const camera of [this.perspectiveCamera, this.orthoCamera]) {
      camera.position.set(x, y, z);
      camera.lookAt(this.target);
      camera.updateMatrixWorld();
    }
  }

  // ---------------------------------------------------------------------------

  // Input hooks. Pointer POLICY lives in pointerRouter.ts / sculptInput.ts; the controller only
  // exposes camera moves, surface raycasts and the stroke lifecycle hooks.
  // ---------------------------------------------------------------------------

  /** Camera ray through a client-space point as world origin + unit direction, or null. */
  private pointerRay(clientX: number, clientY: number): { origin: Vec3; dir: Vec3 } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const { origin, direction } = this._raycaster.ray;
    return { origin: [origin.x, origin.y, origin.z], dir: [direction.x, direction.y, direction.z] };
  }

  /** Nearest part hit under a client-space point (per-part spatial grids, ~11 µs). */
  private castRay(clientX: number, clientY: number, accept?: (entry: PartRenderEntry) => boolean): PartHit | null {
    const ray = this.pointerRay(clientX, clientY);
    return ray ? this.parts.raycastAll(ray.origin, ray.dir, accept) : null;
  }

  /** Stable `partId` under a client-space point, or null for empty space. */
  private raycastPartId(clientX: number, clientY: number): string | null {
    return this.castRay(clientX, clientY)?.partId ?? null;
  }

  /** Brush-eligible clay under the pointer, optionally locked to the part a stroke began on. */
  private raycastBrush(clientX: number, clientY: number, partId?: string): BrushHit | null {
    const ray = this.pointerRay(clientX, clientY);
    if (!ray) return null;
    const hit =
      partId !== undefined
        ? this.parts.raycastPart(partId, ray.origin, ray.dir)
        : this.parts.raycastAll(ray.origin, ray.dir, this.brushAccept);
    if (!hit) return null;
    return { partId: hit.partId, mirrored: hit.mirrored, point: hit.pointWorld, normal: hit.normalWorld };
  }

  /** Clay surface point + smooth normal under a client-space point (hover ring). */
  private raycastSurface(clientX: number, clientY: number): SurfaceHit | null {
    return this.raycastBrush(clientX, clientY);
  }

  /** Unit vector from the scene toward the camera. */
  private cameraDirToward(): Vec3 {
    this.camera.getWorldDirection(this._normal);
    return [-this._normal.x, -this._normal.y, -this._normal.z];
  }


  /** Point where the pointer ray crosses the camera-parallel plane through `through` (Grab). */
  private dragPoint(clientX: number, clientY: number, through: readonly [number, number, number]): Vec3 | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._ndc, this.camera);
    this.camera.getWorldDirection(this._normal);
    this._plane.setFromNormalAndCoplanarPoint(this._normal, this._point.set(through[0], through[1], through[2]));
    const hit = this._raycaster.ray.intersectPlane(this._plane, this._point);
    return hit ? [hit.x, hit.y, hit.z] : null;
  }

  private pickAtClientPos(clientX: number, clientY: number): void {
    const partId = this.raycastPartId(clientX, clientY);
    this.setPickedPartId(partId);
    this.onPickPart(partId);
  }

  private openPartMenuAt(clientX: number, clientY: number): boolean {
    if (this.disposed || !this.onLongPressPart) return false;
    const partId = this.raycastPartId(clientX, clientY);
    if (partId === null) return false;
    this.setPickedPartId(partId);
    this.onPickPart(partId);
    this.onLongPressPart(partId, clientX, clientY);
    return true;
  }

  // Camera moves (px → world) ------------------------------------------------

  private stopInertia(): void {
    this.velTheta = 0;
    this.velPhi = 0;
  }

  private orbitBy(dxPx: number, dyPx: number): void {
    const rotSpeed = 0.0075;
    const dTheta = -dxPx * rotSpeed;
    const dPhi = -dyPx * rotSpeed;
    this.cancelCameraAnim();
    this.theta += dTheta;
    this.phi = clampPhi(this.phi + dPhi);
    if (!this.prefersReducedMotion()) {
      this.velTheta = dTheta * 0.7;
      this.velPhi = dPhi * 0.7;
    }
    this.updateCameraTransform();
    this.invalidate();
  }

  /** Slides the orbit target in the screen plane (2-finger drag, trackpad scroll). */
  private panBy(dxPx: number, dyPx: number): void {
    if (this.height <= 0 || (dxPx === 0 && dyPx === 0)) return;
    this.cancelCameraAnim();
    const perPx = (2 * this.radius * Math.tan(THREE.MathUtils.degToRad(this.fovDeg * 0.5))) / this.height;
    this.camera.updateMatrixWorld();
    this._right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this._up.setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.target.addScaledVector(this._right, -dxPx * perPx);
    this.target.addScaledVector(this._up, dyPx * perPx);
    this.userZoomed = true;
    this.updateCameraTransform();
    this.invalidate();
  }

  private zoomBy(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.cancelCameraAnim();
    this.userZoomed = true;
    this.radius = Math.max(70, Math.min(900, this.radius * scale));
    this.syncCameraFrustum();
    this.updateCameraTransform();
    this.invalidate();
  }

  // Hover ring ----------------------------------------------------------------

  private showHover(clientX: number, clientY: number, tool: BrushToolId): void {
    const hit = this.raycastSurface(clientX, clientY);
    if (!hit) {
      this.hideHover();
      return;
    }
    this.updateRing(hit, readBrushSettings(), tool);
  }

  private updateRing(hit: SurfaceHit, settings: BrushSettings, tool: BrushToolId): void {
    if (!this.ring || this.contextLost) return;
    const { radius, inner } = ringRadii(tool, settings);
    this.ring.show({
      point: hit.point,
      normal: hit.normal,
      radius,
      innerRadius: inner,
      mirrorX: settings.mirrorX,
    });
    this.invalidate();
  }

  private hideHover(): void {
    if (this.ring?.hide()) this.invalidate();
  }

  // Stroke lifecycle. The direct brush engine edits the part meshes in place (no worker); the shadow
  // map is frozen while the clay is being edited and refreshed ONCE when the stroke ends.

  private beginStroke(): void {
    this.setShadowAutoUpdate(false);
    this.invalidate();
  }

  private endStroke(): void {
    this.setShadowAutoUpdate(true);
    this.invalidate();
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.input.cancelAll();
    this.ring?.dispose();
    this.ring = null;
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeGhostGroup(this.ghostGroup);
      this.ghostGroup = null;
    }
    this.parts.releaseGpu();
    this.printOverlay?.releaseGpu();
    this.gizmo?.dispose();
    this.gizmo = null;
    this.snapGuides?.dispose();
    this.snapGuides = null;
    this.pipeHandles?.dispose();
    this.pipeHandles = null;
    this.envRT?.dispose();
    this.envRT = null;
    this.scene.environment = null;
    this.contactTex?.dispose();
    this.contactTex = null;
    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.remove(this.groundMesh);
    this.groundMesh.geometry.dispose();
    this.groundMat.dispose();
    const groundGeo = new THREE.PlaneGeometry(100, 100);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMat = new THREE.ShadowMaterial({ color: 0x18120e, opacity: 0.1 });
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.position.y = 0;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    this.scene.remove(this.contactMesh);
    this.contactMesh.geometry.dispose();
    this.contactMat.dispose();
    this.contactTex?.dispose();
    this.contactTex = this.buildContactTexture();
    const contactGeo = new THREE.PlaneGeometry(92, 74);
    contactGeo.rotateX(-Math.PI / 2);
    this.contactMat = new THREE.MeshBasicMaterial({
      map: this.contactTex,
      transparent: true,
      depthWrite: false,
    });
    this.contactMesh = new THREE.Mesh(contactGeo, this.contactMat);
    this.contactMesh.position.y = 0.05;
    this.scene.add(this.contactMesh);

    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }

    this.buildStudioEnvironment();
    this.parts.rebuildAfterContextRestore();
    this.refreshShadows();
    this.rebuildGhost();
    this.ring?.dispose();
    this.ring = new HoverRing(this.scene);
    this.snapGuides = new SnapGuides3D(this.scene);
    this.gizmo = new Gizmo3D(this.scene, this.gizmoHost);
    this.pipeHandles = new PipeHandles3D(this.scene);
    this.printOverlay?.rebuild();
    this.refreshGizmo();
    this.refreshPipeHandles();
    this.invalidate();
  };

  invalidate(): void {
    if (this.disposed || this.contextLost || this.rafId !== null || this.inFrame) return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private tick = (): void => {
    this.rafId = null;
    if (this.disposed || this.contextLost) return;

    const damping = 0.88;
    let needsMore = false;

    const anim = this.cameraAnim;
    if (anim) {
      const t = Math.min(1, (performance.now() - anim.startedAt) / CAMERA_EASE_MS);
      const e = easeInOutCubic(t);
      this.theta = anim.startTheta + (anim.targetTheta - anim.startTheta) * e;
      this.phi = anim.startPhi + (anim.targetPhi - anim.startPhi) * e;
      if (t >= 1) {
        this.theta = anim.targetTheta;
        this.phi = anim.targetPhi;
        this.cameraAnim = null;
      } else {
        needsMore = true;
      }
      this.updateCameraTransform();
    }

    if (
      this.input.pointerCount === 0 &&
      (Math.abs(this.velTheta) > 1e-4 || Math.abs(this.velPhi) > 1e-4)
    ) {
      this.theta += this.velTheta;
      this.phi = clampPhi(this.phi + this.velPhi);

      this.velTheta *= damping;
      this.velPhi *= damping;

      if (Math.abs(this.velTheta) <= 1e-4) this.velTheta = 0;
      if (Math.abs(this.velPhi) <= 1e-4) this.velPhi = 0;

      this.updateCameraTransform();
      needsMore = needsMore || this.velTheta !== 0 || this.velPhi !== 0;
    }

    // Drain queued brush samples: edit the meshes, upload the attributes and render in THIS frame
    // (edits made now must not schedule another frame).
    this.inFrame = true;
    try {
      const t0 = performance.now();
      if (this.input.flush()) {
        const ms = performance.now() - t0;
        this.strokeStats.count += 1;
        this.strokeStats.totalMs += ms;
        if (ms > this.strokeStats.maxMs) this.strokeStats.maxMs = ms;
      }
    } finally {
      this.inFrame = false;
    }

    this.gizmo?.update(this.camera, this.height);
    this.pipeHandles?.update(this.camera, this.height);
    this.renderer.render(this.scene, this.camera);
    if (!this.firstClaySignaled && this.parts.hasParts()) {
      this.firstClaySignaled = true;
      this.onFirstClay?.();
    }

    if (needsMore) {
      this.invalidate();
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.compileTimer !== null) {
      window.clearTimeout(this.compileTimer);
      this.compileTimer = null;
    }
    if (this.dprMediaQuery) {
      this.dprMediaQuery.removeEventListener('change', this.handleDprChange);
      this.dprMediaQuery = null;
    }
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.input.dispose();
    this.ring?.dispose();
    this.ring = null;
    this.gizmo?.dispose();
    this.gizmo = null;
    this.snapGuides?.dispose();
    this.snapGuides = null;
    this.pipeHandles?.dispose();
    this.pipeHandles = null;
    this.printOverlay?.dispose();
    this.printOverlay = null;
    this.unsubscribeAssets?.();
    this.unsubscribeAssets = null;
    this.scheduler.dispose();
    this.parts.dispose();
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeGhostGroup(this.ghostGroup);
      this.ghostGroup = null;
    }
    this.envRT?.dispose();
    this.envRT = null;
    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }
    this.keyLight.dispose();
    this.hemiLight.dispose();
    this.rimLight.dispose();
    this.groundMesh.geometry.dispose();
    this.groundMat.dispose();
    this.contactMesh.geometry.dispose();
    this.contactMat.dispose();
    this.contactTex?.dispose();
    this.contactTex = null;
    this.renderer.dispose();
    if (import.meta.env.DEV && window.__claypenDebug) {
      delete window.__claypenDebug;
    }
    delete window.__claypenStudio;
  }
}
