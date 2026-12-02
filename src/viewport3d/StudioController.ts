import * as THREE from 'three';
import {
  COARSE_VOXEL_SIZE,
  DRAFT_VOXEL_SIZE,
  FINAL_VOXEL_SIZE,
} from '../core/mesher/surfaceNets';
import { computeSceneBounds } from '../core/sdf/evaluate';
import type { ScenePart } from '../core/sdf/types';
import { FINISH_PRESETS, srgbToLinear, finishColour } from '../store/finishes';
import type { ClayFinishId } from '../store/uiStore';
import type { ChunksResponse, TransferredChunk } from '../worker/protocol';
import { GeometryScheduler } from '../worker/scheduler';
import { buildGhostGroup, disposeGhostGroup } from './cutOutGhost';
import { applyFinishToMaterial, createClayMaterial } from './materials';

/** Press-and-hold duration and drift tolerance for the 3D long-press context pill. */
const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP_PX = 6;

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

declare global {
  interface Window {
    __claypenDebug?: ClayPenDebugHandle;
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
  private camera: THREE.PerspectiveCamera;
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

  private cachedChunks: CachedChunk[] = [];
  private partIdTable: readonly string[] = [];
  private currentFinish: ClayFinishId;
  private pickedPartId: string | null = null;
  private currentParts: readonly ScenePart[] = [];
  private lastMeshedVoxelSize: number = DRAFT_VOXEL_SIZE;
  /** True until the first clay has been framed; later edits never move the camera. */
  private framing = true;
  private ghostParts: readonly ScenePart[] = [];
  private ghostGroup: THREE.Group | null = null;

  // 3D long-press (opens the context pill)
  private longPressTimer: number | null = null;
  private longPressFired = false;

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

  // Pointer & pinch tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerMoved = false;
  private lastPinchDist: number | null = null;

  private rafId: number | null = null;
  private contextLost = false;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private dprMediaQuery: MediaQueryList | null = null;
  private settleTimer: number | null = null;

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
    this.camera = new THREE.PerspectiveCamera(36, 1, 1, 2000);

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

    this.bindEvents();
    this.bindDprListener();
    this.exposeDevDebug();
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

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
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
    this.currentParts = parts;
    const reframe = options.reframe ?? this.framing;
    if (reframe && parts.length > 0) {
      const bounds = computeSceneBounds(parts, 0);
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

    this.scheduler.schedule(
      parts,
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
            this.scheduler.schedule(
              this.currentParts,
              DRAFT_VOXEL_SIZE,
              (draftRes) => {
                this.onError?.(null);
                this.lastMeshedVoxelSize = DRAFT_VOXEL_SIZE;
                this.applyChunksResponse(draftRes);
                if (!this.disposed) {
                  this.settleTimer = window.setTimeout(() => {
                    this.settleTimer = null;
                    this.scheduler.schedule(
                      this.currentParts,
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

  retry(): void {
    if (this.currentParts.length > 0) {
      this.setParts(this.currentParts, this.lastMeshedVoxelSize >= DRAFT_VOXEL_SIZE);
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

  private resize(width: number, height: number): void {
    if (width <= 0 || height <= 0 || this.disposed) return;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.fitCameraToClearArea();
    this.applyCameraViewOffset();
    this.camera.updateProjectionMatrix();
    this.invalidate();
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
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const aspect = this.width / this.height;

    const effHalfTanV = tanHalfFov * (clearH / this.height);
    const effHalfTanH = tanHalfFov * aspect * (clearW / this.width);

    const sinHalfV = effHalfTanV / Math.hypot(1, effHalfTanV);
    const sinHalfH = effHalfTanH / Math.hypot(1, effHalfTanH);

    const distV = this.sceneRadius / (fillH * Math.max(0.02, sinHalfV));
    const distH = this.sceneRadius / (fillW * Math.max(0.02, sinHalfH));

    this.radius = Math.max(70, Math.min(900, Math.max(distV, distH)));
    this.updateCameraTransform();
  }

  private applyCameraViewOffset(): void {
    if (this.width <= 0 || this.height <= 0) return;
    const shiftX = (this.insets.left - this.insets.right) * 0.5;
    const shiftY = this.insets.top * 0.5;
    if (Math.abs(shiftX) < 0.5 && Math.abs(shiftY) < 0.5) {
      this.camera.clearViewOffset();
    } else {
      this.camera.setViewOffset(
        this.width,
        this.height,
        -shiftX,
        -shiftY,
        this.width,
        this.height,
      );
    }
  }

  private updateCameraTransform(): void {
    const sinPhi = Math.sin(this.phi);
    const x = this.target.x + this.radius * sinPhi * Math.sin(this.theta);
    const y = this.target.y + this.radius * Math.cos(this.phi);
    const z = this.target.z + this.radius * sinPhi * Math.cos(this.theta);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }

  private applyChunksResponse(res: ChunksResponse): void {
    if (this.disposed) return;
    this.disposeChunkMeshes();
    this.partIdTable = res.partIdTable;
    this.cachedChunks = res.chunks.map((data) => ({ data, mesh: null }));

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

  private disposeChunkMeshes(): void {
    for (let i = 0; i < this.cachedChunks.length; i++) {
      const c = this.cachedChunks[i];
      if (c?.mesh) {
        this.clayGroup.remove(c.mesh);
        c.mesh.geometry.dispose();
        c.mesh = null;
      }
    }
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
  private rebuildGpuChunks(): void {
    if (this.contextLost) return;
    for (let i = 0; i < this.cachedChunks.length; i++) {
      const entry = this.cachedChunks[i];
      if (!entry) continue;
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
      mesh.userData = { chunkIndex: i };
      this.clayGroup.add(mesh);
      entry.mesh = mesh;
    }
  }

  private refreshVertexColours(): void {
    for (let i = 0; i < this.cachedChunks.length; i++) {
      const entry = this.cachedChunks[i];
      if (!entry?.mesh) continue;
      const attr = entry.mesh.geometry.getAttribute('color');
      if (attr instanceof THREE.BufferAttribute) {
        const next = this.buildVertexColourArray(entry.data);
        (attr.array as Float32Array).set(next);
        attr.needsUpdate = true;
      }
    }
  }

  private handlePointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pointerMoved = false;
      this.longPressFired = false;
      this.velTheta = 0;
      this.velPhi = 0;
      this.startLongPressTimer(e.pointerId);
    } else if (this.activePointers.size === 2) {
      this.cancelLongPressTimer();
      this.pointerMoved = true;
      this.lastPinchDist = this.computePinchDist();
    }
  };

  private startLongPressTimer(pointerId: number): void {
    this.cancelLongPressTimer();
    if (!this.onLongPressPart) return;
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      const pt = this.activePointers.get(pointerId);
      if (this.disposed || !pt || this.activePointers.size !== 1 || this.pointerMoved) return;
      const partId = this.raycastPartId(pt.x, pt.y);
      if (partId === null) return;
      this.longPressFired = true;
      this.setPickedPartId(partId);
      this.onPickPart(partId);
      this.onLongPressPart?.(partId, pt.x, pt.y);
    }, LONG_PRESS_MS);
  }

  private cancelLongPressTimer(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const prev = this.activePointers.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      if (
        this.pointerDownPos &&
        Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5
      ) {
        this.pointerMoved = true;
      }
      if (
        this.longPressTimer !== null &&
        this.pointerDownPos &&
        Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) >
          LONG_PRESS_SLOP_PX
      ) {
        this.cancelLongPressTimer();
        this.pointerMoved = true;
      }
      const rotSpeed = 0.0075;
      const dTheta = -dx * rotSpeed;
      const dPhi = -dy * rotSpeed;
      this.theta += dTheta;
      this.phi = Math.max(0.18, Math.min(Math.PI * 0.48, this.phi + dPhi));
      if (!this.prefersReducedMotion()) {
        this.velTheta = dTheta * 0.7;
        this.velPhi = dPhi * 0.7;
      }
      this.updateCameraTransform();
      this.invalidate();
    } else if (this.activePointers.size === 2) {
      const dist = this.computePinchDist();
      if (this.lastPinchDist !== null && dist !== null && this.lastPinchDist > 0) {
        const scale = this.lastPinchDist / dist;
        this.userZoomed = true;
        this.radius = Math.max(70, Math.min(900, this.radius * scale));
        this.updateCameraTransform();
        this.invalidate();
      }
      this.lastPinchDist = dist;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const wasSingle = this.activePointers.size === 1;
    this.cancelLongPressTimer();
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDist = null;
    }

    if (wasSingle && !this.pointerMoved && this.pointerDownPos && !this.longPressFired) {
      this.pickAtClientPos(e.clientX, e.clientY);
    }
    if (this.activePointers.size === 0) this.longPressFired = false;
    if (this.activePointers.size === 0) {
      this.pointerDownPos = null;
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const delta = e.deltaY * 0.12;
    this.userZoomed = true;
    this.radius = Math.max(70, Math.min(900, this.radius + delta));
    this.updateCameraTransform();
    this.invalidate();
  };

  private computePinchDist(): number | null {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2 || !pts[0] || !pts[1]) return null;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  /** Stable `partId` under a client-space point, or null for empty space. */
  private raycastPartId(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.camera.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const meshes: THREE.Mesh[] = [];
    for (let i = 0; i < this.cachedChunks.length; i++) {
      const m = this.cachedChunks[i]?.mesh;
      if (m) meshes.push(m);
    }

    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit || !hit.face) return null;
    const chunkIdx = (hit.object.userData as { chunkIndex?: number }).chunkIndex;
    const entry = chunkIdx !== undefined ? this.cachedChunks[chunkIdx] : undefined;
    if (!entry) return null;
    const partIndex = entry.data.partIds[hit.face.a] ?? 0;
    return this.partIdTable[partIndex] ?? null;
  }

  private pickAtClientPos(clientX: number, clientY: number): void {
    const partId = this.raycastPartId(clientX, clientY);
    this.setPickedPartId(partId);
    this.onPickPart(partId);
  }
  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.cancelLongPressTimer();
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeGhostGroup(this.ghostGroup);
      this.ghostGroup = null;
    }
    this.disposeChunkMeshes();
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

    if (
      this.activePointers.size === 0 &&
      (Math.abs(this.velTheta) > 1e-4 || Math.abs(this.velPhi) > 1e-4)
    ) {
      this.theta += this.velTheta;
      this.phi = Math.max(0.18, Math.min(Math.PI * 0.48, this.phi + this.velPhi));

      this.velTheta *= damping;
      this.velPhi *= damping;

      if (Math.abs(this.velTheta) <= 1e-4) this.velTheta = 0;
      if (Math.abs(this.velPhi) <= 1e-4) this.velPhi = 0;

      this.updateCameraTransform();
      needsMore = this.velTheta !== 0 || this.velPhi !== 0;
    }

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
    this.cancelLongPressTimer();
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
  }
}
