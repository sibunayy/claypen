import * as THREE from 'three';
import {
  COARSE_VOXEL_SIZE,
  DRAFT_VOXEL_SIZE,
  FINAL_VOXEL_SIZE,
} from '../core/mesher/surfaceNets';
import type { AABB } from '../core/sdf/aabb';
import { computeSceneBounds, type WorldBounds } from '../core/sdf/bounds';
import {
  getPartWorldBounds,
  getSelectionCentroid,
  getSelectionDescendants,
  getSelectionWorldBounds,
  getTransformableSelection,
  isEffectivelyVisible,
} from '../core/document/hierarchy';
import { EMPTY_PAINT_FIELD, type PaintFieldData } from '../core/sdf/paintField';
import { EMPTY_SCULPT_FIELD, type SculptFieldData } from '../core/sdf/sculptTypes';
import type { ScenePart } from '../core/sdf/types';
import type { Vec3 } from '../core/geometry/transforms';
import { FINISH_PRESETS, srgbToLinear, finishColour } from '../store/finishes';
import { useDocumentStore } from '../store/documentStore';
import {
  isGizmoTool3D,
  useUIStore,
  type CameraProjection,
  type ClayFinishId,
  type GizmoMode,
} from '../store/uiStore';
import { hasAsset, subscribeAssets, syncAssetsToWorker } from '../assets/assetStore';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { getPrintSettings } from '../core/document/types';
import type { PrintReport } from '../core/print/printChecker';
import { importStlBuffer as importStlIntoDocument, type ImportOutcome } from '../io/importFile';
import type {
  ChunksResponse,
  ExportFormatId,
  PrintReportResponse,
  TransferredChunk,
} from '../worker/protocol';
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
import { applyFinishToMaterial, createClayMaterial } from './materials';
import { HoverRing } from './hoverRing';
import { PointerRouter, type RouterHost } from './pointerRouter';
import {
  readBrushSettings,
  ringRadii,
  SculptInput,
  type BrushSettings,
  type BrushToolId,
  type StrokeHost,
  type SurfaceHit,
} from './sculptInput';
import { PrintOverlay3D } from './printOverlay3d';
import { SnapGuides3D } from './snapGuides3d';

/** Options for `StudioController.runExport`. */
export interface RunExportOptions {
  readonly previewPng?: ArrayBuffer;
}

/** Neutral studio ground behind a captured preview (the canvas itself is transparent). */
const PREVIEW_BACKGROUND_TOP = '#ECEAE6';
const PREVIEW_BACKGROUND_BOTTOM = '#D9D6D1';

/** Pause after a stroke ends before the crisp (0.7 mm) rebuild heals chunk borders. */
const FINALIZE_DEBOUNCE_MS = 60;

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

export interface SetPartsOptions {
  /** Re-fit the camera to the new clay. Defaults to true only for the very first call. */
  readonly reframe?: boolean;
  /** Document sculpt displacement field (kept for every later build until replaced). */
  readonly sculptField?: SculptFieldData;
  /** Document volumetric paint strokes (kept for every later build until replaced). */
  readonly paintField?: PaintFieldData;
}

interface CachedChunk {
  readonly data: TransferredChunk;
  mesh: THREE.Mesh | null;
}

export interface StudioTimings {
  workerReadyMs: number | null;
  firstDraftMs: number | null;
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
}

declare global {
  interface Window {
    __claypenDebug?: ClayPenDebugHandle;
    __claypenStudio?: ClayPenStudioDebug;
  }
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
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
  private material: THREE.MeshPhysicalMaterial;
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private groundMesh: THREE.Mesh;
  private groundMat: THREE.ShadowMaterial;
  private contactMesh: THREE.Mesh;
  private contactMat: THREE.MeshBasicMaterial;
  private contactTex: THREE.CanvasTexture | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;

  /** Live chunk meshes keyed by stable `"cx,cy,cz"` so patches replace / remove in place. */
  private cachedChunks = new Map<string, CachedChunk>();
  private partIdTable: readonly string[] = [];
  private currentSculpt: SculptFieldData = EMPTY_SCULPT_FIELD;
  private currentPaint: PaintFieldData = EMPTY_PAINT_FIELD;
  private currentFinish: ClayFinishId;
  private pickedPartId: string | null = null;
  private currentParts: readonly ScenePart[] = [];
  private lastMeshedVoxelSize: number = DRAFT_VOXEL_SIZE;
  /** True until the first clay has been framed; later edits never move the camera. */
  private framing = true;
  private ghostParts: readonly ScenePart[] = [];
  private ghostGroup: THREE.Group | null = null;

  // Brush input: pointer policy (router), stroke engine, surface-aligned hover ring
  private readonly sculpt: SculptInput;
  private readonly input: PointerRouter;
  private ring: HoverRing | null = null;
  private snapGuides: SnapGuides3D | null = null;
  private printOverlay: PrintOverlay3D | null = null;
  private unsubscribeAssets: (() => void) | null = null;
  private gizmo: Gizmo3D | null = null;
  private gizmoIds: readonly string[] = [];
  private gizmoPivotWorld: Vec3 | null = null;
  private pickList: THREE.Mesh[] | null = null;
  private finalizeTimer: number | null = null;
  /** Voxel size of the latest requested full build — patches MUST use the same grid. */
  private patchVoxelSize: number = DRAFT_VOXEL_SIZE;
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _normal = new THREE.Vector3();
  private readonly _point = new THREE.Vector3();
  private readonly _plane = new THREE.Plane();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();

  private readonly strokeHost: StrokeHost = {
    raycast: (x, y) => this.raycastSurface(x, y),
    dragPoint: (x, y, through) => this.dragPoint(x, y, through),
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
  };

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
  private settleTimer: number | null = null;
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
    this.material = createClayMaterial(this.currentFinish);

    // 3-point studio lighting: warm key (soft shadows), raised neutral fill, cool rim
    this.keyLight = new THREE.DirectionalLight(0xfff2e4, 1.9);
    this.keyLight.position.set(-60, 90, 75);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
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
    this.printOverlay = new PrintOverlay3D(this.scene, () => this.invalidate());
    this.sculpt = new SculptInput(this.strokeHost);
    this.input = new PointerRouter(this.canvas, this.routerHost, this.sculpt);

    // Imported meshes live once in the AssetStore and once in the worker; keep them in step.
    this.ensureAssets(documentToSceneParts(useDocumentStore.getState().history.present));
    this.unsubscribeAssets = subscribeAssets(() => {
      if (this.disposed) return;
      // A mesh arrived (hydrated / imported): rebuild so parts that were boxes become the real thing.
      if (this.ensureAssets(this.currentParts)) this.retry();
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

  setParts(
    parts: readonly ScenePart[],
    interactive: boolean = false,
    options: SetPartsOptions = {},
  ): void {
    this.ensureAssets(parts);
    this.currentParts = parts;
    if (options.sculptField) this.currentSculpt = options.sculptField;
    if (options.paintField) this.currentPaint = options.paintField;
    const reframe = options.reframe ?? this.framing;
    if (reframe && parts.length > 0) {
      const bounds = computeSceneBounds(parts, 0, false, this.currentSculpt);
      const dx = (bounds.maxX - bounds.minX) * 0.5;
      const dy = (bounds.maxY - bounds.minY) * 0.5;
      const dz = (bounds.maxZ - bounds.minZ) * 0.5;
      this.sceneRadius = Math.max(12, Math.hypot(dx, dy, dz));
      this.target.set(
        (bounds.minX + bounds.maxX) * 0.5,
        Math.max(0, (bounds.minY + bounds.maxY) * 0.5),
        (bounds.minZ + bounds.maxZ) * 0.5,
      );
      this.framing = true;
      this.fitCameraToClearArea();
    } else if (parts.length > 0) {
      this.framing = false;
    }

    const voxelSize = interactive ? COARSE_VOXEL_SIZE : FINAL_VOXEL_SIZE;
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }

    this.scheduleFull(
      voxelSize,
      (res) => {
        this.onError?.(null);
        this.lastMeshedVoxelSize = voxelSize;
        if (this.timings.firstDraftMs === null) {
          this.timings.firstDraftMs = Math.round(performance.now() - this.mountTime);
        }
        this.applyChunksResponse(res);

        // Adaptive ladder: 2.5 mm coarse -> 1.5 mm draft -> 0.7 mm crisp final
        if (interactive && voxelSize === COARSE_VOXEL_SIZE && !this.disposed) {
          this.settleTimer = window.setTimeout(() => {
            this.settleTimer = null;
            this.scheduleFull(
              DRAFT_VOXEL_SIZE,
              (draftRes) => {
                this.onError?.(null);
                this.lastMeshedVoxelSize = DRAFT_VOXEL_SIZE;
                this.applyChunksResponse(draftRes);
                if (!this.disposed) {
                  this.settleTimer = window.setTimeout(() => {
                    this.settleTimer = null;
                    this.scheduleFull(
                      FINAL_VOXEL_SIZE,
                      (finalRes) => {
                        this.onError?.(null);
                        this.lastMeshedVoxelSize = FINAL_VOXEL_SIZE;
                        if (this.timings.firstCrispMs === null) {
                          this.timings.firstCrispMs = Math.round(performance.now() - this.mountTime);
                        }
                        this.applyChunksResponse(finalRes);
                      },
                      (err) => {
                        this.onError?.(err);
                      },
                    );
                  }, 60);
                }
              },
              (err) => {
                this.onError?.(err);
              },
            );
          }, 16);
        }
      },
      (err) => {
        this.onError?.(err);
      },
    );
  }

  /** Full rebuild of the current parts + sculpt + paint at `voxelSize` (latest wins). */
  private scheduleFull(
    voxelSize: number,
    onResult: (res: ChunksResponse) => void,
    onError: (err: string) => void,
  ): void {
    this.patchVoxelSize = voxelSize;
    this.scheduler.requestBuild(
      this.currentParts,
      voxelSize,
      this.currentSculpt,
      this.currentPaint,
      onResult,
      onError,
    );
  }

  /**
   * Incremental remesh of ONLY the chunks touching `dirtyBounds` at the voxel size currently on
   * screen (so patched chunks share the exact integer grid of their untouched neighbours).
   * Untouched chunk meshes are never torn down.
   */
  patchClay(
    parts: readonly ScenePart[],
    dirtyBounds: AABB,
    sculpt: SculptFieldData,
    paint: PaintFieldData,
  ): void {
    if (this.disposed) return;
    this.ensureAssets(parts);
    this.currentParts = parts;
    this.currentSculpt = sculpt;
    this.currentPaint = paint;
    this.scheduler.requestPatch(
      parts,
      this.patchVoxelSize,
      dirtyBounds,
      sculpt,
      paint,
      (res) => {
        this.onError?.(null);
        this.applyChunksResponse(res);
      },
      (err) => {
        this.onError?.(err);
      },
    );
  }

  retry(): void {
    if (this.currentParts.length > 0) {
      this.setParts(this.currentParts, this.lastMeshedVoxelSize >= DRAFT_VOXEL_SIZE);
    }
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
      const id = part.shape === 'importedMesh' ? part.params.assetId : undefined;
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
    applyFinishToMaterial(this.material, finish);
    // The finish also re-colours the baked vertex colours (no re-mesh needed).
    this.refreshVertexColours();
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
    this.refreshVertexColours();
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
    if (this.currentParts.length === 0) return;
    this.frameBounds(computeSceneBounds(this.currentParts, 0, false, this.currentSculpt));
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
    this.framing = true;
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
    this.invalidate();
  }

  /** Escape / 2-finger cancel: abort a live gizmo drag and roll the preview back. */
  cancelTransform(): void {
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

  private applyChunksResponse(res: ChunksResponse): void {
    if (this.disposed) return;

    if (res.mode === 'patch') {
      this.applyPatchResponse(res);
      return;
    }

    // Full build: replace every chunk.
    this.disposeChunkMeshes();
    this.partIdTable = res.partIdTable;
    this.cachedChunks = new Map(res.chunks.map((data) => [data.key, { data, mesh: null }]));

    // Compute tight bounding sphere from actual meshed vertices for accurate clear-area framing
    let maxR2 = 0;
    for (let i = 0; i < res.chunks.length; i++) {
      const pos = res.chunks[i]?.positions;
      if (!pos) continue;
      for (let v = 0; v < pos.length; v += 3) {
        const dx = (pos[v] ?? 0) - this.target.x;
        const dy = (pos[v + 1] ?? 0) - this.target.y;
        const dz = (pos[v + 2] ?? 0) - this.target.z;
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 > maxR2) maxR2 = r2;
      }
    }
    if (maxR2 > 0 && this.framing) {
      this.sceneRadius = Math.max(10, Math.sqrt(maxR2));
      this.fitCameraToClearArea();
    }

    this.rebuildGpuChunks();
    this.invalidate();
  }

  /**
   * Patch: only chunks named in `touchedKeys` are torn down and replaced (a touched key with no
   * new chunk means that chunk is now empty and simply disappears). Every other chunk mesh keeps
   * its GPU geometry untouched.
   */
  private applyPatchResponse(res: ChunksResponse): void {
    if (!sameStringList(res.partIdTable, this.partIdTable)) {
      // Part ids shifted under the patch (a part edit raced a stroke): patched partIds would be
      // misindexed, so fall back to one consistent full rebuild.
      this.retry();
      return;
    }
    const touched = res.touchedKeys ?? res.chunks.map((c) => c.key);
    for (const key of touched) {
      const old = this.cachedChunks.get(key);
      if (!old) continue;
      this.releaseChunk(old);
      this.cachedChunks.delete(key);
    }
    for (const data of res.chunks) {
      const entry: CachedChunk = { data, mesh: null };
      this.cachedChunks.set(data.key, entry);
      if (!this.contextLost) this.createChunkMesh(data.key, entry);
    }
    this.invalidate();
  }

  private releaseChunk(entry: CachedChunk): void {
    this.pickList = null;
    if (entry.mesh) {
      this.clayGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.mesh = null;
    }
  }

  private disposeChunkMeshes(): void {
    for (const c of this.cachedChunks.values()) this.releaseChunk(c);
  }

  /**
   * Bakes per-vertex colour: part colour (from the mesher, already smooth-blended across melts,
   * pupils included) → finish transform → linear, × cavity shading × pick boost.
   */
  private buildVertexColourArray(chunk: TransferredChunk): Float32Array {
    const count = chunk.cavity.length;
    const out = new Float32Array(count * 3);
    const pickedIdx =
      this.pickedPartId !== null ? this.partIdTable.indexOf(this.pickedPartId) : -1;
    const spec = FINISH_PRESETS[this.currentFinish];
    const src = chunk.colours;
    const rgb: [number, number, number] = [0, 0, 0];

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      rgb[0] = src[i3] ?? 0.78;
      rgb[1] = src[i3 + 1] ?? 0.4;
      rgb[2] = src[i3 + 2] ?? 0.22;
      const tinted = finishColour(spec, rgb);

      const cav = chunk.cavity[i] ?? 0;
      const shade = 1 + cav * 0.22;
      const pick = pickedIdx >= 0 && chunk.partIds[i] === pickedIdx ? 1.14 : 1;
      const k = Math.max(0, shade) * pick;

      out[i3] = Math.min(1, srgbToLinear(tinted[0]) * k);
      out[i3 + 1] = Math.min(1, srgbToLinear(tinted[1]) * k);
      out[i3 + 2] = Math.min(1, srgbToLinear(tinted[2]) * k);
    }
    return out;
  }
  private createChunkMesh(key: string, entry: CachedChunk): void {
    this.pickList = null;
    const { data } = entry;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.buildVertexColourArray(data), 3));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Stable chunk key (never an array position) so patched / removed chunks can't misroute a pick.
    mesh.userData = { chunkKey: key };
    this.clayGroup.add(mesh);
    entry.mesh = mesh;
  }

  private rebuildGpuChunks(): void {
    if (this.contextLost) return;
    for (const [key, entry] of this.cachedChunks) {
      if (!entry.mesh) this.createChunkMesh(key, entry);
    }
  }

  private refreshVertexColours(): void {
    for (const entry of this.cachedChunks.values()) {
      if (!entry.mesh) continue;
      const attr = entry.mesh.geometry.getAttribute('color');
      if (attr instanceof THREE.BufferAttribute) {
        const next = this.buildVertexColourArray(entry.data);
        (attr.array as Float32Array).set(next);
        attr.needsUpdate = true;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Input hooks. Pointer POLICY lives in pointerRouter.ts / sculptInput.ts; the controller only
  // exposes camera moves, surface raycasts and the draft → crisp remesh ladder.
  // ---------------------------------------------------------------------------

  /** Chunk meshes currently on screen (cached between raycasts; rebuilt when chunks change). */
  private pickMeshes(): THREE.Mesh[] {
    if (this.pickList) return this.pickList;
    const meshes: THREE.Mesh[] = [];
    for (const c of this.cachedChunks.values()) {
      if (c.mesh) meshes.push(c.mesh);
    }
    this.pickList = meshes;
    return meshes;
  }

  private castRay(clientX: number, clientY: number): THREE.Intersection | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._ndc, this.camera);
    return this._raycaster.intersectObjects(this.pickMeshes(), false)[0] ?? null;
  }

  /** Stable `partId` under a client-space point, or null for empty space. */
  private raycastPartId(clientX: number, clientY: number): string | null {
    const hit = this.castRay(clientX, clientY);
    if (!hit || !hit.face) return null;
    const chunkKey = (hit.object.userData as { chunkKey?: string }).chunkKey;
    const entry = chunkKey !== undefined ? this.cachedChunks.get(chunkKey) : undefined;
    if (!entry) return null;
    const partIndex = entry.data.partIds[hit.face.a] ?? 0;
    return this.partIdTable[partIndex] ?? null;
  }

  /** Clay surface point + smooth normal under a client-space point (brush target). */
  private raycastSurface(clientX: number, clientY: number): SurfaceHit | null {
    const hit = this.castRay(clientX, clientY);
    if (!hit || !hit.face) return null;
    const normals = (hit.object as THREE.Mesh).geometry.getAttribute('normal');
    const n = this._normal.set(0, 0, 0);
    if (normals) {
      n.set(0, 0, 0);
      for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
        n.x += normals.getX(i);
        n.y += normals.getY(i);
        n.z += normals.getZ(i);
      }
    }
    if (n.lengthSq() < 1e-8) n.copy(hit.face.normal);
    n.normalize();
    return { point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z] };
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

  // Draft → crisp remesh ladder around a stroke ---------------------------------

  /** Stroke start: drop to the fast draft grid so every patch is cheap and grid-aligned. */
  private beginStroke(): void {
    this.clearFinalizeTimer();
    this.clearSettleTimer();
    if (this.patchVoxelSize !== DRAFT_VOXEL_SIZE) {
      this.scheduleFull(DRAFT_VOXEL_SIZE, (res) => this.applyFullResult(res, DRAFT_VOXEL_SIZE), this.reportError);
    }
  }

  /** Stroke end (commit or rollback): after a tiny debounce, rebuild crisp so chunk borders heal. */
  private endStroke(): void {
    this.clearFinalizeTimer();
    if (this.disposed) return;
    this.finalizeTimer = window.setTimeout(() => {
      this.finalizeTimer = null;
      this.scheduleFull(FINAL_VOXEL_SIZE, (res) => this.applyFullResult(res, FINAL_VOXEL_SIZE), this.reportError);
    }, FINALIZE_DEBOUNCE_MS);
  }

  private applyFullResult(res: ChunksResponse, voxelSize: number): void {
    this.onError?.(null);
    this.lastMeshedVoxelSize = voxelSize;
    if (voxelSize === FINAL_VOXEL_SIZE && this.timings.firstCrispMs === null) {
      this.timings.firstCrispMs = Math.round(performance.now() - this.mountTime);
    }
    this.applyChunksResponse(res);
  }

  private reportError = (err: string): void => {
    this.onError?.(err);
  };

  private clearFinalizeTimer(): void {
    if (this.finalizeTimer !== null) {
      window.clearTimeout(this.finalizeTimer);
      this.finalizeTimer = null;
    }
  }

  private clearSettleTimer(): void {
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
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
    this.disposeChunkMeshes();
    this.printOverlay?.releaseGpu();
    this.gizmo?.dispose();
    this.gizmo = null;
    this.snapGuides?.dispose();
    this.snapGuides = null;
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
    this.material.dispose();
    this.material = createClayMaterial(this.currentFinish);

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
    this.rebuildGpuChunks();
    this.rebuildGhost();
    this.ring?.dispose();
    this.ring = new HoverRing(this.scene);
    this.snapGuides = new SnapGuides3D(this.scene);
    this.gizmo = new Gizmo3D(this.scene, this.gizmoHost);
    this.printOverlay?.rebuild();
    this.refreshGizmo();
    this.invalidate();
  };

  invalidate(): void {
    if (this.disposed || this.contextLost || this.rafId !== null) return;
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

    this.gizmo?.update(this.camera, this.height);
    this.renderer.render(this.scene, this.camera);
    if (!this.firstClaySignaled && this.clayGroup.children.length > 0) {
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
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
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
    this.clearFinalizeTimer();
    this.ring?.dispose();
    this.ring = null;
    this.gizmo?.dispose();
    this.gizmo = null;
    this.snapGuides?.dispose();
    this.snapGuides = null;
    this.printOverlay?.dispose();
    this.printOverlay = null;
    this.unsubscribeAssets?.();
    this.unsubscribeAssets = null;
    this.scheduler.dispose();
    this.disposeChunkMeshes();
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeGhostGroup(this.ghostGroup);
      this.ghostGroup = null;
    }
    this.material.dispose();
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
