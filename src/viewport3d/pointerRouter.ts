// Pointer-event router for the 3D canvas: decides, per touch / Pencil / mouse contact, whether a
// drag SCULPTS (brush on the clay), ORBITS (empty background, Select tool, or fingers while a
// Pencil is in use) or joins a 2-finger GESTURE (pan + pinch, quick-tap = undo / redo).
//
// The controller supplies camera moves and surface raycasts through `RouterHost`; this module owns
// only input policy, so StudioController stays lean and a pointermove never touches React.

import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  ACCIDENT_CANCEL_MS,
  readActiveBrush,
  type BrushToolId,
  type InputSample,
  type SamplePointerType,
  type SculptInput,
} from './sculptInput';

/** Press-and-hold duration and drift tolerance for the 3D long-press context pill. */
export const LONG_PRESS_MS = 450;
export const LONG_PRESS_SLOP_PX = 8;
/** Pointer movement beyond this turns a tap into a drag. */
const TAP_SLOP_PX = 5;
/** All-fingers-up inside this window, with little drift, counts as a quick tap. */
const QUICK_TAP_MS = 250;
const QUICK_TAP_DRIFT_PX = 10;
/** A touch within this window of the last pen event still counts as "pen in use" (palm rejection). */
const PEN_GRACE_MS = 600;
const MAX_COALESCED = 8;

export interface RouterHost {
  stopInertia(): void;
  orbitBy(dxPx: number, dyPx: number): void;
  panBy(dxPx: number, dyPx: number): void;
  zoomBy(scale: number): void;
  /** Tap on empty space or clay with no brush: select / deselect the part under the point. */
  pickAt(clientX: number, clientY: number): void;
  /** Long-press / right-click: select the part and open the Context Pill. Returns true if opened. */
  openPartMenuAt(clientX: number, clientY: number): boolean;
  showHover(clientX: number, clientY: number, tool: BrushToolId): void;
  hideHover(): void;
  /** Highest-priority transform gizmo hooks (only wired when the Transform tool is active). */
  gizmoHitTest?(clientX: number, clientY: number): boolean;
  gizmoDragStart?(clientX: number, clientY: number): boolean;
  gizmoDragMove?(clientX: number, clientY: number): void;
  gizmoDragEnd?(commit: boolean): void;
}

type Mode = 'none' | 'orbit' | 'stroke' | 'gesture' | 'gizmo';

interface Tracked {
  readonly id: number;
  readonly type: SamplePointerType;
  x: number;
  y: number;
  readonly downX: number;
  readonly downY: number;
}

interface Session {
  readonly startT: number;
  maxPointers: number;
  maxDrift: number;
}

function pointerKind(e: PointerEvent): SamplePointerType {
  return e.pointerType === 'pen' ? 'pen' : e.pointerType === 'touch' ? 'touch' : 'mouse';
}

function toSample(e: PointerEvent, type: SamplePointerType): InputSample {
  return {
    clientX: e.clientX,
    clientY: e.clientY,
    pressure: type === 'pen' ? e.pressure : 0.5,
    tiltX: e.tiltX || 0,
    tiltY: e.tiltY || 0,
    pointerType: type,
  };
}

export class PointerRouter {
  private readonly pointers = new Map<number, Tracked>();
  private mode: Mode = 'none';
  private session: Session | null = null;
  private tapCandidate = false;
  private longPressTimer: number | null = null;
  private longPressFired = false;
  private gesture: { cx: number; cy: number; dist: number } | null = null;

  private penEverSeen = false;
  private penDownCount = 0;
  private penLastT = -Infinity;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: RouterHost,
    private readonly sculpt: SculptInput,
    private readonly now: () => number = () => performance.now(),
  ) {
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  get pointerCount(): number {
    return this.pointers.size;
  }

  dispose(): void {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onCancel);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('contextmenu', this.onContextMenu);
    this.clearLongPress();
    if (this.sculpt.active) this.sculpt.cancel();
    for (const id of Array.from(this.pointers.keys())) this.releaseCapture(id);
    this.pointers.clear();
  }

  /** Abandons any in-flight interaction (context lost, Escape, tool change). */
  cancelAll(): void {
    this.clearLongPress();
    if (this.mode === 'gizmo') this.host.gizmoDragEnd?.(false);
    if (this.sculpt.active) this.sculpt.cancel();
    for (const id of Array.from(this.pointers.keys())) this.releaseCapture(id);
    this.pointers.clear();
    this.mode = 'none';
    this.session = null;
    this.gesture = null;
  }

  // -------------------------------------------------------------------------
  // Policy helpers
  // -------------------------------------------------------------------------

  private penInUse(t: number): boolean {
    return this.penDownCount > 0 || t - this.penLastT < PEN_GRACE_MS;
  }

  /** Fingers navigate (never draw) once a Pencil has been seen, when the shared preference is on. */
  private fingersNavigate(type: SamplePointerType): boolean {
    return (
      type === 'touch' && useUIStore.getState().pencilDrawsFingersNavigate && this.penEverSeen
    );
  }

  private releaseCapture(id: number): void {
    try {
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    } catch {
      // ignore
    }
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Pointer events
  // -------------------------------------------------------------------------

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return; // right-click → contextmenu handler
    e.preventDefault();
    const type = pointerKind(e);
    const t = this.now();

    if (type === 'pen') {
      this.penEverSeen = true;
      this.penDownCount++;
      this.penLastT = t;
      // The Pencil always wins: abandon any finger interaction in flight.
      if (this.pointers.size > 0) this.cancelAll();
    } else if (type === 'touch' && this.penInUse(t)) {
      return; // palm rejection
    }

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointers can't always be captured
    }
    this.pointers.set(e.pointerId, {
      id: e.pointerId,
      type,
      x: e.clientX,
      y: e.clientY,
      downX: e.clientX,
      downY: e.clientY,
    });

    if (this.pointers.size === 1) {
      this.session = { startT: t, maxPointers: 1, maxDrift: 0 };
      this.startSingle(e, type, t);
      return;
    }

    // Second / third contact: navigation takes over.
    if (this.session) this.session.maxPointers = Math.max(this.session.maxPointers, this.pointers.size);
    this.clearLongPress();
    this.tapCandidate = false;
    if (this.mode === 'gizmo') {
      // A second finger cancels the gizmo drag (leaving the object where it was).
      this.host.gizmoDragEnd?.(false);
      this.mode = 'none';
    } else if (this.mode === 'stroke') {
      // 120 ms accidental-stroke rule: a second finger right after a touch stroke began rolls it back.
      if (this.sculpt.startedWith === 'touch' && t - this.sculpt.startedAt <= ACCIDENT_CANCEL_MS) {
        this.sculpt.cancel();
      } else {
        this.sculpt.end();
      }
    }
    this.host.hideHover();
    this.beginGesture();
  };

  private startSingle(e: PointerEvent, type: SamplePointerType, t: number): void {
    void t;
    this.host.stopInertia();
    this.longPressFired = false;
    const brush = readActiveBrush();

    // Transform gizmo wins over every other interaction. Empty background still orbits.
    if (this.host.gizmoDragStart?.(e.clientX, e.clientY)) {
      this.mode = 'gizmo';
      this.tapCandidate = false;
      this.clearLongPress();
      this.host.hideHover();
      return;
    }

    if (brush && !this.fingersNavigate(type)) {
      if (this.sculpt.begin(brush, toSample(e, type))) {
        this.mode = 'stroke';
        this.tapCandidate = false;
        return;
      }
      // Pointer-down on empty background: never leave the user unable to rotate.
    }

    this.mode = 'orbit';
    this.tapCandidate = true;
    this.host.hideHover();
    this.clearLongPress();
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (this.mode !== 'orbit' || !this.tapCandidate || this.pointers.size !== 1) return;
      const p = this.pointers.values().next().value as Tracked | undefined;
      if (!p) return;
      if (this.host.openPartMenuAt(p.x, p.y)) {
        this.longPressFired = true;
        this.tapCandidate = false;
      }
    }, LONG_PRESS_MS);
  }

  private onMove = (e: PointerEvent): void => {
    const tracked = this.pointers.get(e.pointerId);
    const type = pointerKind(e);

    if (!tracked) {
      // Hover (Pencil, trackpad, mouse with no buttons): brush preview ring.
      if (type !== 'touch' && e.buttons === 0 && this.pointers.size === 0) {
        if (type === 'pen') {
          this.penEverSeen = true;
          this.penLastT = this.now();
        }
        const brush = readActiveBrush();
        if (brush) this.host.showHover(e.clientX, e.clientY, brush);
        else this.host.hideHover();
      }
      return;
    }

    if (type === 'pen') this.penLastT = this.now();
    const dx = e.clientX - tracked.x;
    const dy = e.clientY - tracked.y;
    tracked.x = e.clientX;
    tracked.y = e.clientY;
    if (this.session) {
      this.session.maxDrift = Math.max(
        this.session.maxDrift,
        Math.hypot(e.clientX - tracked.downX, e.clientY - tracked.downY),
      );
    }

    if (this.mode === 'gesture') {
      if (this.pointers.size >= 2) this.updateGesture();
      return;
    }

    if (this.mode === 'gizmo') {
      this.host.gizmoDragMove?.(e.clientX, e.clientY);
      return;
    }

    if (this.mode === 'stroke') {
      this.sculpt.move(this.samplesOf(e, type));
      return;
    }

    if (this.mode === 'orbit' && this.pointers.size === 1) {
      const drift = Math.hypot(e.clientX - tracked.downX, e.clientY - tracked.downY);
      if (drift > TAP_SLOP_PX) this.tapCandidate = false;
      if (drift > LONG_PRESS_SLOP_PX) this.clearLongPress();
      this.host.hideHover();
      this.host.orbitBy(dx, dy);
    }
  };

  private samplesOf(e: PointerEvent, type: SamplePointerType): InputSample[] {
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    if (coalesced.length <= 1) return [toSample(e, type)];
    const stride = Math.ceil(coalesced.length / MAX_COALESCED);
    const out: InputSample[] = [];
    for (let i = 0; i < coalesced.length; i += stride) {
      const ce = coalesced[i];
      if (ce) out.push(toSample(ce, type));
    }
    const last = coalesced[coalesced.length - 1];
    if (last && out.length > 0) out[out.length - 1] = toSample(last, type);
    return out;
  }

  private onUp = (e: PointerEvent): void => {
    const type = pointerKind(e);
    const t = this.now();
    if (type === 'pen') {
      this.penDownCount = Math.max(0, this.penDownCount - 1);
      this.penLastT = t;
    }
    const tracked = this.pointers.get(e.pointerId);
    if (!tracked) return;
    this.releaseCapture(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.clearLongPress();

    if (this.mode === 'gizmo') {
      this.host.gizmoDragEnd?.(true);
      this.mode = 'none';
      this.session = null;
      return;
    }

    if (this.mode === 'stroke') {
      this.sculpt.end();
      this.mode = 'none';
      this.session = null;
      return;
    }

    if (this.mode === 'gesture') {
      if (this.pointers.size >= 2) this.beginGesture();
      else this.gesture = null;
      if (this.pointers.size === 0) this.finishGesture(t);
      return;
    }

    const wasTap = this.mode === 'orbit' && this.tapCandidate && !this.longPressFired;
    this.mode = 'none';
    this.session = null;
    this.tapCandidate = false;
    if (wasTap && this.pointers.size === 0) this.host.pickAt(e.clientX, e.clientY);
  };

  private onCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'pen') this.penDownCount = Math.max(0, this.penDownCount - 1);
    if (!this.pointers.has(e.pointerId)) return;
    this.releaseCapture(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.clearLongPress();
    if (this.mode === 'gizmo') this.host.gizmoDragEnd?.(false);
    else if (this.mode === 'stroke') this.sculpt.cancel();
    this.tapCandidate = false;
    if (this.pointers.size === 0) {
      this.mode = 'none';
      this.session = null;
      this.gesture = null;
    }
  };

  private onLeave = (): void => {
    if (this.pointers.size === 0) this.host.hideHover();
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    this.clearLongPress();
    this.host.openPartMenuAt(e.clientX, e.clientY);
  };

  // -------------------------------------------------------------------------
  // Two / three finger gestures + wheel
  // -------------------------------------------------------------------------

  private firstTwo(): [Tracked, Tracked] | null {
    const [a, b] = Array.from(this.pointers.values());
    return a && b ? [a, b] : null;
  }

  private beginGesture(): void {
    this.mode = 'gesture';
    this.host.stopInertia();
    const pair = this.firstTwo();
    if (!pair) {
      this.gesture = null;
      return;
    }
    const [a, b] = pair;
    this.gesture = {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }

  /** 2-finger drag pans; pinch zooms. */
  private updateGesture(): void {
    const pair = this.firstTwo();
    const g = this.gesture;
    if (!pair || !g) return;
    const [a, b] = pair;
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    this.host.panBy(cx - g.cx, cy - g.cy);
    if (Math.abs(dist - g.dist) > 0.5) this.host.zoomBy(g.dist / dist);
    this.gesture = { cx, cy, dist };
  }

  /** All fingers up: a quick, still 2-finger tap undoes; a 3-finger tap redoes (each toasts). */
  private finishGesture(t: number): void {
    const session = this.session;
    this.session = null;
    this.mode = 'none';
    this.gesture = null;
    if (!session || session.maxPointers < 2) return;
    if (t - session.startT < QUICK_TAP_MS && session.maxDrift < QUICK_TAP_DRIFT_PX) {
      const store = useDocumentStore.getState();
      if (session.maxPointers === 2) store.undo();
      else store.redo();
    }
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Trackpad pinch (and Ctrl + wheel) zoom.
      this.host.zoomBy(Math.exp(e.deltaY * 0.01));
    } else {
      // Two-finger trackpad scroll pans.
      this.host.panBy(-e.deltaX, -e.deltaY);
    }
  };
}
