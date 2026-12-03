// Imperative 2D sketch engine. Mounted once by SketchViewport2D (React only mounts it): pointer
// events, multi-touch gestures, Apple Pencil handling, camera and rendering all live here, so a
// pointermove never causes a React render. Drawing is render-on-demand via `requestDraw()`.

import { getMeshGeometryRegistry, subscribeAssets } from '../assets/assetStore';
import { documentToSceneParts } from '../core/document/toSceneParts';
import type { DocumentPart } from '../core/document/types';
import type { Vec2 } from '../core/geometry/transforms';
import { projectPartTo2D } from '../core/projection/project2d';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  createCamera,
  fitPlate,
  worldToScreen,
  pinchPan,
  panByScreen,
  withViewport,
  zoomAbout,
  type ClearInsets,
  type SketchCamera,
} from './sketchCamera';
import {
  InteractionEngine,
  type PointerKind,
  type PointerSample,
} from './sketchInteractions';
import { registerVertexDeleter } from './sketchBus';
import { cappedDpr, drawSketch, type HoverRing, type RenderState } from './sketchRenderer';
import { readSketchTheme, type SketchTheme } from './sketchTheme';

const QUICK_TAP_MS = 250;
const QUICK_TAP_DRIFT_PX = 10;
/** A Pencil touch within this window of the last pen event still counts as "pen in use". */
const PEN_GRACE_MS = 600;

interface TrackedPointer {
  id: number;
  kind: PointerKind;
  x: number;
  y: number;
  downX: number;
  downY: number;
}

interface Session {
  startT: number;
  maxPointers: number;
  maxDrift: number;
}

declare global {
  interface Window {
    /** Test / debug hook: world mm → client px on the sketch canvas. */
    __claypenSketch?: { toClient: (u: number, v: number) => [number, number] };
  }
}

export interface SketchControllerOptions {
  readonly canvas: HTMLCanvasElement;
  readonly container: HTMLElement;
}

export class SketchController {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly engine: InteractionEngine;

  private camera: SketchCamera = createCamera();
  private theme: SketchTheme;
  private userMoved = false;
  private sized = false;
  private rect: DOMRect;

  private readonly pointers = new Map<number, TrackedPointer>();
  private session: Session | null = null;
  /** Once a 2-finger gesture starts, remaining fingers only navigate until all lift. */
  private gestureLatched = false;
  private gestureCentre: Vec2 | null = null;
  private gestureDist = 0;

  private penEverSeen = false;
  private penDownCount = 0;
  private penLastT = -Infinity;

  private hover: HoverRing | null = null;
  private rafId: number | null = null;
  private disposed = false;

  private docPartsCache: { parts: readonly DocumentPart[]; map: Map<string, DocumentPart> } | null = null;
  private readonly cleanups: Array<() => void> = [];

  constructor(options: SketchControllerOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.rect = this.canvas.getBoundingClientRect();
    this.theme = readSketchTheme();

    this.engine = new InteractionEngine({
      camera: () => this.camera,
      view: () => useDocumentStore.getState().activeView2d,
      tool: () => useUIStore.getState().activeTool2d,
      fingersNavigate: () => useUIStore.getState().pencilDrawsFingersNavigate && this.penEverSeen,
      panBy: (dx, dy) => {
        // Reshape keeps the canvas still so a point is never dragged out from under the finger.
        if (useUIStore.getState().activeTool2d === 'reshape') return;
        this.camera = panByScreen(this.camera, dx, dy);
        this.userMoved = true;
        this.requestDraw();
      },
      requestDraw: () => this.requestDraw(),
    });

    this.bind();
    registerVertexDeleter(() => this.engine.deleteSelectedVertex());
    this.measure();
    window.__claypenSketch = {
      toClient: (u, v) => {
        const r = this.canvas.getBoundingClientRect();
        const [x, y] = worldToScreen(this.camera, u, v);
        return [r.left + x, r.top + y];
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  private bind(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      c.addEventListener(type, fn as EventListener, opts);
      this.cleanups.push(() => c.removeEventListener(type, fn as EventListener, opts));
    };

    on('pointerdown', this.onPointerDown);
    on('pointermove', this.onPointerMove);
    on('pointerup', this.onPointerUp);
    on('pointercancel', this.onPointerCancel);
    on('pointerleave', () => {
      if (this.hover) {
        this.hover = null;
        this.requestDraw();
      }
    });
    on('wheel', this.onWheel, { passive: false });
    on('contextmenu', this.onContextMenu);

    const ro = new ResizeObserver(() => this.measure());
    ro.observe(this.container);
    this.cleanups.push(() => ro.disconnect());

    // Re-read theme tokens only when the theme actually changes.
    const refreshTheme = (): void => {
      this.theme = readSketchTheme();
      this.requestDraw();
    };
    const mo = new MutationObserver(refreshTheme);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-reduce-transparency'],
    });
    this.cleanups.push(() => mo.disconnect());
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      mq.addEventListener('change', refreshTheme);
      this.cleanups.push(() => mq.removeEventListener('change', refreshTheme));
    }

    this.bindDprListener();

    this.cleanups.push(
      // A newly imported mesh turns its box stand-in into a true silhouette: redraw once.
      subscribeAssets(() => this.requestDraw()),
      useDocumentStore.subscribe((state, prev) => {
        if (state.selectedPartId !== prev.selectedPartId) this.engine.resetSelection();
        this.requestDraw();
      }),
      useUIStore.subscribe((state, prev) => {
        if (state.activeTool2d !== prev.activeTool2d) {
          this.engine.resetSelection();
          this.requestDraw();
        }
      }),
    );
  }

  /**
   * Moving the window to another screen, or browser / Stage Manager zoom, changes
   * `devicePixelRatio` without resizing the canvas — re-arm a dppx query and redraw crisply.
   */
  private dprQuery: MediaQueryList | null = null;

  private bindDprListener(): void {
    if (this.disposed || typeof window.matchMedia !== 'function') return;
    try {
      this.dprQuery?.removeEventListener('change', this.handleDprChange);
      this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      this.dprQuery.addEventListener('change', this.handleDprChange);
    } catch {
      this.dprQuery = null; // unsupported media query
    }
  }

  private handleDprChange = (): void => {
    if (this.disposed) return;
    this.requestDraw(); // `draw()` re-reads the capped DPR and resizes the backing store
    this.bindDprListener(); // the query is bound to ONE ratio, so follow the new one
  };

  setInsets(insets: { top: number; right: number; left: number; bottom?: number }): void {
    const next: ClearInsets = {
      top: insets.top,
      right: insets.right,
      left: insets.left,
      bottom: insets.bottom ?? 0,
    };
    const cur = this.camera.insets;
    if (
      cur.top === next.top &&
      cur.right === next.right &&
      cur.left === next.left &&
      cur.bottom === next.bottom
    ) {
      return;
    }
    this.camera = withViewport(this.camera, this.camera.width, this.camera.height, next);
    if (!this.userMoved) this.camera = fitPlate(this.camera);
    this.requestDraw();
  }

  /** Re-centres the plate in the clear area (and re-enables auto-fit). */
  fit(): void {
    this.userMoved = false;
    this.camera = fitPlate(this.camera);
    this.requestDraw();
  }

  private measure(): void {
    if (this.disposed) return;
    this.rect = this.canvas.getBoundingClientRect();
    const { width, height } = this.rect;
    if (width <= 0 || height <= 0) return;
    this.camera = withViewport(this.camera, width, height, this.camera.insets);
    if (!this.sized || !this.userMoved) this.camera = fitPlate(this.camera);
    this.sized = true;
    this.requestDraw();
  }

  // ---------------------------------------------------------------------------
  // Pointers
  // ---------------------------------------------------------------------------

  private sample(e: PointerEvent): PointerSample {
    const kind: PointerKind = e.pointerType === 'pen' ? 'pen' : e.pointerType === 'touch' ? 'touch' : 'mouse';
    return {
      id: e.pointerId,
      x: e.clientX - this.rect.left,
      y: e.clientY - this.rect.top,
      kind,
      pressure: kind === 'pen' ? Math.min(1, Math.max(0.05, e.pressure || 0.5)) : 0.5,
      clientX: e.clientX,
      clientY: e.clientY,
      t: performance.now(),
    };
  }

  private penInUse(now: number): boolean {
    return this.penDownCount > 0 || now - this.penLastT < PEN_GRACE_MS;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.rect = this.canvas.getBoundingClientRect();
    const s = this.sample(e);

    if (s.kind === 'pen') {
      this.penEverSeen = true;
      this.penDownCount++;
      this.penLastT = s.t;
      // The Pencil always wins: abandon any finger interaction / gesture in flight.
      if (this.pointers.size > 0) {
        this.engine.cancel();
        for (const id of Array.from(this.pointers.keys())) this.releaseCapture(id);
        this.pointers.clear();
        this.session = null;
        this.gestureLatched = false;
      }
    } else if (s.kind === 'touch' && this.penInUse(s.t)) {
      return; // palm rejection
    }

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointers can't always be captured
    }
    this.pointers.set(s.id, { id: s.id, kind: s.kind, x: s.x, y: s.y, downX: s.x, downY: s.y });

    if (this.pointers.size === 1) {
      this.session = { startT: s.t, maxPointers: 1, maxDrift: 0 };
      this.gestureLatched = false;
      this.engine.begin(s);
      this.requestDraw();
      return;
    }

    // Second / third finger.
    if (this.session) this.session.maxPointers = Math.max(this.session.maxPointers, this.pointers.size);
    if (!this.gestureLatched) {
      if (this.engine.active) {
        if (this.engine.canAccidentCancel(s.t)) this.engine.cancel(); // 120 ms accidental-stroke rollback
        else this.engine.commitAsEnd(s);
      }
      this.beginGesture();
    }
    this.requestDraw();
  };

  private onPointerMove = (e: PointerEvent): void => {
    const tracked = this.pointers.get(e.pointerId);
    const s = this.sample(e);

    if (!tracked) {
      // Hover ring for Apple Pencil / trackpad / mouse (no contact).
      if (s.kind !== 'touch' && e.buttons === 0) {
        if (s.kind === 'pen') {
          this.penEverSeen = true;
          this.penLastT = s.t;
        }
        this.hover = { x: s.x, y: s.y };
        this.requestDraw();
      }
      return;
    }

    if (s.kind === 'pen') this.penLastT = s.t;
    tracked.x = s.x;
    tracked.y = s.y;
    if (this.session) {
      this.session.maxDrift = Math.max(this.session.maxDrift, Math.hypot(s.x - tracked.downX, s.y - tracked.downY));
    }

    if (this.pointers.size >= 2 || this.gestureLatched) {
      if (this.pointers.size >= 2) this.updateGesture();
      return;
    }

    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const samples = coalesced.length > 0 ? coalesced.map((ce) => this.sample(ce)) : [s];
    for (const smp of samples) smp.id = e.pointerId;
    this.hover = s.kind === 'pen' ? { x: s.x, y: s.y } : null;
    this.engine.move(samples);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const s = this.sample(e);
    if (s.kind === 'pen') {
      this.penDownCount = Math.max(0, this.penDownCount - 1);
      this.penLastT = s.t;
    }
    if (!this.pointers.has(e.pointerId)) return;
    this.releaseCapture(e.pointerId);
    this.pointers.delete(e.pointerId);

    if (this.gestureLatched) {
      if (this.pointers.size < 2) {
        this.gestureCentre = null;
      } else {
        this.beginGesture();
      }
      if (this.pointers.size === 0) this.finishSession(s.t);
      return;
    }

    this.engine.end(s);
    if (this.pointers.size === 0) this.finishSession(s.t);
    this.requestDraw();
  };

  private onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'pen') this.penDownCount = Math.max(0, this.penDownCount - 1);
    if (!this.pointers.has(e.pointerId)) return;
    this.releaseCapture(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (!this.gestureLatched) this.engine.cancel();
    if (this.pointers.size === 0) {
      this.session = null;
      this.gestureLatched = false;
    }
    this.requestDraw();
  };

  private releaseCapture(id: number): void {
    try {
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    } catch {
      // ignore
    }
  }

  // ---------------------------------------------------------------------------
  // Two / three finger gestures
  // ---------------------------------------------------------------------------

  private beginGesture(): void {
    this.gestureLatched = true;
    const [a, b] = Array.from(this.pointers.values());
    if (!a || !b) return;
    this.gestureCentre = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    this.gestureDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }

  private updateGesture(): void {
    const [a, b] = Array.from(this.pointers.values());
    if (!a || !b || !this.gestureCentre) return;
    const centre: Vec2 = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    // In Reshape the pinch still zooms, but the centre is pinned so the canvas never pans.
    const from: Vec2 = useUIStore.getState().activeTool2d === 'reshape' ? centre : this.gestureCentre;
    this.camera = pinchPan(this.camera, from, centre, dist / this.gestureDist);
    this.gestureCentre = centre;
    this.gestureDist = dist;
    this.userMoved = true;
    this.requestDraw();
  }

  /** All fingers up: a quick, still 2-finger tap undoes; a 3-finger tap redoes. */
  private finishSession(now: number): void {
    const session = this.session;
    this.session = null;
    this.gestureLatched = false;
    this.gestureCentre = null;
    if (!session || session.maxPointers < 2) return;
    if (now - session.startT < QUICK_TAP_MS && session.maxDrift < QUICK_TAP_DRIFT_PX) {
      const store = useDocumentStore.getState();
      if (session.maxPointers === 2) store.undo();
      else store.redo();
    }
  }

  // ---------------------------------------------------------------------------
  // Wheel / right-click
  // ---------------------------------------------------------------------------

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - this.rect.left;
    const y = e.clientY - this.rect.top;
    if (e.ctrlKey || e.metaKey) {
      this.camera = zoomAbout(this.camera, x, y, Math.exp(-e.deltaY * 0.01));
    } else if (useUIStore.getState().activeTool2d !== 'reshape') {
      this.camera = panByScreen(this.camera, -e.deltaX, -e.deltaY);
    } else {
      return;
    }
    this.userMoved = true;
    this.requestDraw();
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    this.rect = this.canvas.getBoundingClientRect();
    this.engine.openContextAt([e.clientX - this.rect.left, e.clientY - this.rect.top], e.clientX, e.clientY);
  };

  // ---------------------------------------------------------------------------
  // Rendering (render-on-demand)
  // ---------------------------------------------------------------------------

  requestDraw(): void {
    if (this.disposed || this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.draw();
    });
  }

  private docPartMap(parts: readonly DocumentPart[]): Map<string, DocumentPart> {
    if (this.docPartsCache && this.docPartsCache.parts === parts) return this.docPartsCache.map;
    const map = new Map<string, DocumentPart>(parts.map((p) => [p.id, p]));
    this.docPartsCache = { parts, map };
    return map;
  }

  private buildState(): RenderState {
    const store = useDocumentStore.getState();
    const doc = store.history.present;
    return {
      camera: this.camera,
      view: store.activeView2d,
      theme: this.theme,
      scene: documentToSceneParts(doc),
      docParts: this.docPartMap(doc.parts),
      selectedId: store.selectedPartId,
      tool: useUIStore.getState().activeTool2d,
      handles: this.engine.currentHandles(),
      activeHandle: this.engine.activeHandle,
      selectedVertex: this.engine.selectedVertex,
      removeArmed: this.engine.removeArmed,
      showGrid: store.showGrid,
      showSymmetryAxis: store.showSymmetryAxis,
      showPlateGuide: store.showPlateGuide,
      draft: this.engine.draft,
      hover: this.hover,
    };
  }

  private draw(): void {
    if (this.disposed) return;
    const { width, height } = this.camera;
    if (width <= 0 || height <= 0) return;
    const dpr = cappedDpr();
    const tw = Math.round(width * dpr);
    const th = Math.round(height * dpr);
    if (this.canvas.width !== tw || this.canvas.height !== th) {
      this.canvas.width = tw;
      this.canvas.height = th;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    drawSketch(ctx, this.buildState());
    ctx.restore();
  }

  /** Test / debug hook: projected silhouette bounds of a part in the current view. */
  debugPartBounds(partId: string): { minU: number; maxU: number; minV: number; maxV: number } | null {
    const scene = documentToSceneParts(useDocumentStore.getState().history.present).find((p) => p.id === partId);
    return scene
      ? projectPartTo2D(scene, useDocumentStore.getState().activeView2d, getMeshGeometryRegistry()).bounds
      : null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.engine.dispose();
    this.dprQuery?.removeEventListener('change', this.handleDprChange);
    this.dprQuery = null;
    registerVertexDeleter(null);
    delete window.__claypenSketch;
    for (const fn of this.cleanups.splice(0)) fn();
    for (const id of this.pointers.keys()) this.releaseCapture(id);
    this.pointers.clear();
  }
}
