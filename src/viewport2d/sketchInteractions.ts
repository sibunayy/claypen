// One-pointer interactions for the sketch canvas: select / move / handle drags, freehand, limb,
// placement tools, reshape. Owns the in-flight interaction state; the SketchController routes
// pointers here and renders from the exposed state. Everything edits through documentStore
// (live preview → one undo entry on release; `cancelLiveEdit` rolls a stroke back in O(1)).

import { getMeshGeometryRegistry } from '../assets/assetStore';
import { getPart } from '../core/document/document';
import { documentToSceneParts } from '../core/document/toSceneParts';
import { cleanupContour } from '../core/geometry/polygonCleanup';
import { insertVertex, removeVertex } from '../core/geometry/reshape';
import type { Vec2 } from '../core/geometry/transforms';
import {
  hitTestProjectedBody,
  projectPartTo2D,
  type ProjectedPart,
  type ProjectionView,
} from '../core/projection/project2d';
import type { ScenePart } from '../core/sdf/types';
import { computeFrontSurfaceZ } from '../core/document/frontSurface';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore, type Tool2DId } from '../store/uiStore';
import type { DraftStroke } from './sketchRenderer';
import { screenToWorld, type SketchCamera } from './sketchCamera';
import {
  applyHandleDrag,
  buildHandles,
  handleLabel,
  hitTestHandles,
  movePatch,
  type HandleDesc,
} from './sketchHandles';
import {
  AUTO_CLOSE_MM,
  freehandFromStroke,
  limbFromStroke,
  placeEyes,
  placeShape,
  placeSmile,
} from './sketchPlacement';

export const ACCIDENTAL_CANCEL_MS = 120;
export const LONG_PRESS_MS = 450;
export const LONG_PRESS_SLOP_PX = 8;
const MOVE_SLOP_PX = 5;
/** Extra reach beyond a Reshape point's own hit radius that still counts as "aimed at it". */
const NEAR_MISS_PX = 44;
const REMOVE_DISTANCE_PX = 110;
const DOUBLE_TAP_MS = 340;
const MIN_POINT_SPACING_MM = 0.35;
const MAX_STROKE_POINTS = 4000;

export type PointerKind = 'mouse' | 'touch' | 'pen';

export interface PointerSample {
  id: number;
  /** Position in canvas-local CSS px. */
  x: number;
  y: number;
  kind: PointerKind;
  /** 0..1; 0.5 for mouse / finger. */
  pressure: number;
  /** Client coordinates (for the context pill). */
  clientX: number;
  clientY: number;
  t: number;
}

export interface EngineHost {
  camera(): SketchCamera;
  view(): ProjectionView;
  tool(): Tool2DId;
  /** Finger drags pan instead of draw when a Pencil has been seen and the tool creates things. */
  fingersNavigate(): boolean;
  panBy(dx: number, dy: number): void;
  requestDraw(): void;
}

type Interaction =
  | {
      kind: 'move';
      id: number;
      partId: string;
      bodyIndex: number;
      snapshot: ScenePart;
      name: string;
      locked: boolean;
      start: Vec2;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | {
      kind: 'handle';
      id: number;
      handle: HandleDesc;
      snapshot: ScenePart;
      projected: ProjectedPart;
      name: string;
      start: Vec2;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | { kind: 'pan'; id: number; lastX: number; lastY: number; moved: boolean; deselectOnTap: boolean; startX: number; startY: number }
  /** Reshape on empty canvas: the drag does nothing (the canvas never pans); a clean tap may deselect. */
  | { kind: 'idle'; id: number; deselectOnTap: boolean; startX: number; startY: number }
  | { kind: 'stroke'; id: number; tool: 'draw' | 'limb' }
  | {
      kind: 'place';
      id: number;
      tool: 'shape' | 'eyes' | 'smile';
      start: Vec2;
      startX: number;
      startY: number;
      live: boolean;
      partId: string | null;
    };

const CREATION_TOOLS: ReadonlySet<Tool2DId> = new Set(['draw', 'limb', 'shape', 'eyes', 'smile']);

export class InteractionEngine {
  private it: Interaction | null = null;
  private startT = 0;
  private longPressTimer: number | null = null;
  private longPressFired = false;
  private lastTap: { t: number; partId: string } | null = null;

  // Exposed render state
  draft: DraftStroke | null = null;
  activeHandle: HandleDesc | null = null;
  removeArmed = false;
  selectedVertex: number | null = null;

  constructor(private readonly host: EngineHost) {}

  get active(): boolean {
    return this.it !== null;
  }

  /** True while a tentative edit can still be rolled back by a second finger (≤ 120 ms). */
  canAccidentCancel(now: number): boolean {
    return this.it !== null && now - this.startT <= ACCIDENTAL_CANCEL_MS;
  }

  private get store() {
    return useDocumentStore.getState();
  }

  private world(s: { x: number; y: number }): Vec2 {
    return screenToWorld(this.host.camera(), s.x, s.y);
  }

  private slopPx(kind: PointerKind): number {
    return kind === 'mouse' ? 7 : kind === 'pen' ? 10 : 16;
  }

  // ---------------------------------------------------------------------------
  // Hit testing
  // ---------------------------------------------------------------------------

  private scene(): ScenePart[] {
    return documentToSceneParts(this.store.history.present);
  }

  hitPart(u: number, v: number, slopMm: number): { id: string; bodyIndex: number } | null {
    const scene = this.scene();
    for (const pass of [0, slopMm]) {
      for (let i = scene.length - 1; i >= 0; i--) {
        const part = scene[i];
        if (!part) continue;
        const projected = projectPartTo2D(part, this.host.view(), getMeshGeometryRegistry());
        const body = hitTestProjectedBody(projected, u, v, pass);
        if (body >= 0) return { id: part.id, bodyIndex: body };
      }
      if (slopMm <= 0) break;
    }
    return null;
  }

  /** Handles currently shown for the selected part (also used by the renderer). */
  currentHandles(): HandleDesc[] {
    const id = this.store.selectedPartId;
    if (id === null) return [];
    const doc = this.store.history.present;
    const dp = getPart(doc, id);
    const part = this.scene().find((p) => p.id === id);
    if (!dp || !part || dp.locked) return [];
    const tool = this.host.tool();
    const view = this.host.view();
    const projected = projectPartTo2D(part, view, getMeshGeometryRegistry());
    const zoom = this.host.camera().zoom;
    if (tool === 'select') return buildHandles(part, projected, view, 'select', zoom);
    if (tool === 'reshape') return buildHandles(part, projected, view, 'reshape', zoom);
    if (tool === 'smile' && part.shape === 'smile') {
      return buildHandles(part, projected, view, 'select', zoom);
    }
    return [];
  }

  // ---------------------------------------------------------------------------
  // Begin
  // ---------------------------------------------------------------------------

  begin(s: PointerSample): void {
    this.cancelLongPress();
    this.longPressFired = false;
    this.startT = s.t;
    const tool = this.host.tool();
    const view = this.host.view();
    const [u, v] = this.world(s);
    const camZoom = this.host.camera().zoom;
    const slopMm = this.slopPx(s.kind) / camZoom;

    // Fingers navigate (Pencil in use): single-finger drags pan for creation tools.
    if (s.kind === 'touch' && this.host.fingersNavigate() && CREATION_TOOLS.has(tool)) {
      this.it = { kind: 'pan', id: s.id, lastX: s.x, lastY: s.y, moved: false, deselectOnTap: false, startX: s.x, startY: s.y };
      return;
    }

    // Handles of the selected part come first.
    const handle = hitTestHandles(this.currentHandles(), u, v, camZoom, this.slopPx(s.kind));
    if (handle) {
      this.beginHandle(s, handle, [u, v]);
      return;
    }

    switch (tool) {
      case 'select':
      case 'reshape': {
        const reshaping = tool === 'reshape';
        const hit = this.hitPart(u, v, slopMm);
        if (hit) {
          const part = this.scene().find((p) => p.id === hit.id);
          const dp = getPart(this.store.history.present, hit.id);
          if (part && dp) {
            this.it = {
              kind: 'move',
              id: s.id,
              partId: hit.id,
              bodyIndex: hit.bodyIndex,
              snapshot: part,
              name: dp.name,
              locked: dp.locked || reshaping,
              start: [u, v],
              startX: s.x,
              startY: s.y,
              moved: false,
            };
            this.armLongPress(s, hit.id);
            return;
          }
        }
        if (reshaping) {
          // Reshape never pans: dragging empty canvas does nothing, so a point is never pulled
          // out from under the finger. A tap that lands near a point (a near-miss) keeps the
          // selection, so the handles don't vanish; a tap well clear of every point deselects.
          const nearHandle = hitTestHandles(this.currentHandles(), u, v, camZoom, NEAR_MISS_PX) !== null;
          this.it = { kind: 'idle', id: s.id, deselectOnTap: !nearHandle, startX: s.x, startY: s.y };
          return;
        }
        this.it = { kind: 'pan', id: s.id, lastX: s.x, lastY: s.y, moved: false, deselectOnTap: true, startX: s.x, startY: s.y };
        return;
      }
      case 'draw':
      case 'limb': {
        if (!this.guardFrontView(view)) return;
        const o = useDocumentStore.getState().toolOptions;
        this.it = { kind: 'stroke', id: s.id, tool };
        this.draft = {
          kind: tool,
          points: [[u, v]],
          pressure: [s.pressure],
          nearClose: false,
          limbStartMm: o.limbStartThickness,
          limbEndMm: o.limbEndThickness,
        };
        this.host.requestDraw();
        return;
      }
      case 'shape':
      case 'eyes':
      case 'smile': {
        if (!this.guardFrontView(view)) return;
        this.it = { kind: 'place', id: s.id, tool, start: [u, v], startX: s.x, startY: s.y, live: false, partId: null };
        return;
      }
    }
  }

  private guardFrontView(view: ProjectionView): boolean {
    if (view === 'front') return true;
    this.store.showToast('Switch to Front view to sketch new shapes');
    return false;
  }

  private beginHandle(s: PointerSample, handle: HandleDesc, start: Vec2): void {
    const id = this.store.selectedPartId;
    const doc = this.store.history.present;
    const dp = id ? getPart(doc, id) : undefined;
    if (!id || !dp) return;
    let part = this.scene().find((p) => p.id === id);
    if (!part) return;

    if (handle.kind === 'edgeMid') {
      const contour = part.params.contour;
      if (!contour) return;
      const inserted = insertVertex(contour.map((c): Vec2 => [c[0], c[1]]), handle.index);
      this.store.updatePartLive(id, {
        params: {
          ...part.params,
          contour: inserted.contour.map((c): [number, number] => [c[0], c[1]]),
        },
      });
      part = this.scene().find((p) => p.id === id) ?? part;
      handle = { ...handle, kind: 'vertex', index: inserted.index };
    }

    const projected = projectPartTo2D(part, this.host.view(), getMeshGeometryRegistry());
    if (handle.kind === 'vertex') this.selectedVertex = handle.index;
    this.activeHandle = handle;
    this.it = {
      kind: 'handle',
      id: s.id,
      handle,
      snapshot: part,
      projected,
      name: dp.name,
      start,
      startX: s.x,
      startY: s.y,
      moved: false,
    };
    this.host.requestDraw();
  }

  // ---------------------------------------------------------------------------
  // Move
  // ---------------------------------------------------------------------------

  move(samples: readonly PointerSample[]): void {
    const it = this.it;
    const last = samples[samples.length - 1];
    if (!it || !last) return;

    if (this.longPressTimer !== null) {
      const dx = last.x - (it.kind === 'pan' || it.kind === 'move' || it.kind === 'handle' || it.kind === 'place' ? it.startX : last.x);
      const dy = last.y - (it.kind === 'pan' || it.kind === 'move' || it.kind === 'handle' || it.kind === 'place' ? it.startY : last.y);
      if (Math.hypot(dx, dy) > LONG_PRESS_SLOP_PX) this.cancelLongPress();
    }

    switch (it.kind) {
      case 'move':
        this.moveDrag(it, last);
        break;
      case 'handle':
        this.handleDrag(it, last);
        break;
      case 'pan': {
        const dx = last.x - it.lastX;
        const dy = last.y - it.lastY;
        if (!it.moved && Math.hypot(last.x - it.startX, last.y - it.startY) <= MOVE_SLOP_PX) return;
        it.moved = true;
        it.lastX = last.x;
        it.lastY = last.y;
        this.host.panBy(dx, dy);
        break;
      }
      case 'idle':
        break;
      case 'stroke':
        this.strokeMove(it, samples);
        break;
      case 'place':
        this.placeMove(it, last);
        break;
    }
  }

  private moveDrag(it: Extract<Interaction, { kind: 'move' }>, s: PointerSample): void {
    if (it.locked) return;
    if (!it.moved) {
      if (Math.hypot(s.x - it.startX, s.y - it.startY) <= MOVE_SLOP_PX) return;
      it.moved = true;
      this.cancelLongPress();
      if (this.store.selectedPartId !== it.partId) this.store.selectPart(it.partId);
    }
    const patch = movePatch(it.snapshot, this.host.view(), it.start, this.world(s), it.bodyIndex);
    this.store.updatePartLive(it.partId, patch);
  }

  private handleDrag(it: Extract<Interaction, { kind: 'handle' }>, s: PointerSample): void {
    if (!it.moved) {
      if (Math.hypot(s.x - it.startX, s.y - it.startY) <= MOVE_SLOP_PX) return;
      it.moved = true;
      this.cancelLongPress();
    }
    const pointer = this.world(s);
    const partId = it.snapshot.id;
    const patch = applyHandleDrag({
      handle: it.handle,
      part: it.snapshot,
      projected: it.projected,
      view: this.host.view(),
      start: it.start,
      pointer,
      falloff: this.store.toolOptions.reshapeFalloff,
      surfaceZ: (x, y) => computeFrontSurfaceZ(this.scene().filter((p) => p.id !== partId), x, y),
    });
    if (it.handle.kind === 'vertex') {
      this.removeArmed = Math.hypot(s.x - it.startX, s.y - it.startY) > REMOVE_DISTANCE_PX;
    }
    if (patch) this.store.updatePartLive(partId, patch);
    this.host.requestDraw();
  }

  private strokeMove(it: Extract<Interaction, { kind: 'stroke' }>, samples: readonly PointerSample[]): void {
    const d = this.draft;
    if (!d) return;
    for (const s of samples) {
      if (d.points.length >= MAX_STROKE_POINTS) break;
      const [u, v] = this.world(s);
      const prev = d.points[d.points.length - 1];
      if (prev && Math.hypot(u - prev[0], v - prev[1]) < MIN_POINT_SPACING_MM) continue;
      d.points.push([u, v]);
      d.pressure.push(s.pressure);
    }
    if (it.tool === 'draw') {
      const first = d.points[0];
      const last = d.points[d.points.length - 1];
      d.nearClose =
        !!first &&
        !!last &&
        d.points.length > 12 &&
        Math.hypot(last[0] - first[0], last[1] - first[1]) < AUTO_CLOSE_MM &&
        strokeLength(d.points) > AUTO_CLOSE_MM * 3;
    }
    this.host.requestDraw();
  }

  private buildPlacement(tool: 'shape' | 'eyes' | 'smile', start: Vec2, dragTo: Vec2 | null) {
    const state = this.store;
    const doc = state.history.present;
    const scene = this.scene();
    if (tool === 'shape') return placeShape(doc, start, dragTo, state.toolOptions);
    if (tool === 'eyes') return placeEyes(doc, scene, start, dragTo, state.toolOptions);
    return placeSmile(doc, scene, start, dragTo, state.toolOptions);
  }

  private placeMove(it: Extract<Interaction, { kind: 'place' }>, s: PointerSample): void {
    if (!it.live && Math.hypot(s.x - it.startX, s.y - it.startY) <= MOVE_SLOP_PX) return;
    const to = this.world(s);
    const built = this.buildPlacement(it.tool, it.start, to);
    if (!it.live) {
      it.live = true;
      it.partId = this.store.addPartLive(built);
    } else if (it.partId) {
      this.store.updatePartLive(it.partId, {
        params: built.params,
        transform: built.transform,
        operation: built.operation,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // End / cancel
  // ---------------------------------------------------------------------------

  end(s: PointerSample): void {
    const it = this.it;
    this.cancelLongPress();
    if (!it) return;
    const consumed = this.longPressFired;
    this.it = null;
    this.activeHandle = null;
    if (consumed) {
      this.removeArmed = false;
      this.host.requestDraw();
      return;
    }

    switch (it.kind) {
      case 'move':
        this.endMove(it, s);
        break;
      case 'handle':
        this.endHandle(it);
        break;
      case 'pan':
        if (!it.moved && it.deselectOnTap) {
          this.store.selectPart(null);
          this.selectedVertex = null;
        }
        break;
      case 'idle':
        if (it.deselectOnTap && Math.hypot(s.x - it.startX, s.y - it.startY) <= MOVE_SLOP_PX) {
          this.store.selectPart(null);
          this.selectedVertex = null;
        }
        break;
      case 'stroke':
        this.endStroke(it);
        break;
      case 'place':
        this.endPlace(it);
        break;
    }
    this.removeArmed = false;
    this.host.requestDraw();
  }

  private endMove(it: Extract<Interaction, { kind: 'move' }>, s: PointerSample): void {
    if (it.moved) {
      this.store.commitPartChange(`Move ${it.name}`);
      return;
    }
    // Tap: select (and double-tap in Reshape converts a parametric shape to Free Edit).
    const wasSelected = this.store.selectedPartId === it.partId;
    this.store.selectPart(it.partId);
    this.selectedVertex = null;
    const isDouble =
      this.lastTap !== null && this.lastTap.partId === it.partId && s.t - this.lastTap.t < DOUBLE_TAP_MS;
    this.lastTap = { t: s.t, partId: it.partId };
    if (isDouble && wasSelected && this.host.tool() === 'reshape') {
      this.lastTap = null;
      this.store.convertSelectedToFreehand();
    }
  }

  private endHandle(it: Extract<Interaction, { kind: 'handle' }>): void {
    const partId = it.snapshot.id;
    if (!it.moved) {
      // A plain tap on a vertex just selects it (Delete removes it); an inserted midpoint stays.
      if (it.handle.kind === 'vertex') this.store.commitPartChange(`Add point to ${it.name}`);
      else this.store.cancelLiveEdit();
      return;
    }
    if (it.handle.kind === 'vertex') {
      const contour = it.snapshot.params.contour?.map((c): Vec2 => [c[0], c[1]]);
      if (this.removeArmed && contour) {
        const removed = removeVertex(contour, it.handle.index);
        if (removed) {
          this.store.updatePartLive(partId, {
            params: { ...it.snapshot.params, contour: removed.map((c): [number, number] => [c[0], c[1]]) },
          });
          this.selectedVertex = null;
          this.store.commitPartChange(`Remove point from ${it.name}`);
        } else {
          this.store.cancelLiveEdit();
          this.store.showToast('Keep at least 4 points');
        }
        return;
      }
      // Guarantee a valid simple polygon after the drag.
      const live = getPart(this.store.history.present, partId);
      const liveContour = live?.params.contour;
      if (live && liveContour) {
        const cleaned = cleanupContour(liveContour.map((c): Vec2 => [c[0], c[1]])).contour;
        this.store.updatePartLive(partId, {
          params: { ...live.params, contour: cleaned.map((c): [number, number] => [c[0], c[1]]) },
        });
        this.selectedVertex = null;
      }
    }
    this.store.commitPartChange(handleLabel(it.handle.kind, it.name));
  }

  private endStroke(it: Extract<Interaction, { kind: 'stroke' }>): void {
    const d = this.draft;
    this.draft = null;
    if (!d) return;
    const state = this.store;
    const doc = state.history.present;
    const part =
      it.tool === 'draw'
        ? freehandFromStroke(doc, d.points, state.toolOptions)
        : limbFromStroke(doc, d.points, state.toolOptions);
    if (part) {
      state.addPart(part, { label: `Add ${part.name}` });
    } else if (d.points.length > 2) {
      state.showToast(it.tool === 'draw' ? 'Draw a bigger loop' : 'Draw a longer line');
    }
  }

  private endPlace(it: Extract<Interaction, { kind: 'place' }>): void {
    if (it.live) {
      const part = it.partId ? getPart(this.store.history.present, it.partId) : undefined;
      this.store.commitPartChange(part ? `Add ${part.name}` : 'Add shape');
      return;
    }
    const built = this.buildPlacement(it.tool, it.start, null);
    this.store.addPart(built, { label: `Add ${built.name}` });
  }

  /** Rolls back whatever is in flight (second finger within 120 ms, Pencil landing, pointercancel). */
  cancel(): void {
    this.cancelLongPress();
    const it = this.it;
    this.it = null;
    this.draft = null;
    this.activeHandle = null;
    this.removeArmed = false;
    if (it) this.store.cancelLiveEdit();
    this.host.requestDraw();
  }

  /**
   * Ends the in-flight interaction as if the pointer had lifted (a second finger arrived after
   * the 120 ms window): drags commit what they did, strokes finish.
   */
  commitAsEnd(s: PointerSample): void {
    this.end(s);
  }

  // ---------------------------------------------------------------------------
  // Long press, vertex delete
  // ---------------------------------------------------------------------------

  private armLongPress(s: PointerSample, partId: string): void {
    this.cancelLongPress();
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (!this.it) return;
      this.longPressFired = true;
      // Drop any drag preview, then open the floating Context Pill at the press point.
      this.store.cancelLiveEdit();
      this.store.selectPart(partId);
      useUIStore.getState().openContextPill(partId, s.clientX, s.clientY);
      this.it = null;
      this.host.requestDraw();
    }, LONG_PRESS_MS);
  }

  cancelLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  /** Opens the Context Pill for the part under (clientX, clientY) — right-click / trackpad. */
  openContextAt(local: Vec2, clientX: number, clientY: number): boolean {
    const [u, v] = screenToWorld(this.host.camera(), local[0], local[1]);
    const hit = this.hitPart(u, v, 8 / this.host.camera().zoom);
    if (!hit) return false;
    this.store.selectPart(hit.id);
    useUIStore.getState().openContextPill(hit.id, clientX, clientY);
    return true;
  }

  /** Delete / Backspace on a selected contour point (Reshape tool). */
  deleteSelectedVertex(): boolean {
    if (this.host.tool() !== 'reshape' || this.selectedVertex === null) return false;
    const id = this.store.selectedPartId;
    const part = id ? getPart(this.store.history.present, id) : undefined;
    const contour = part?.params.contour;
    if (!id || !part || !contour || part.locked) return false;
    const removed = removeVertex(contour.map((c): Vec2 => [c[0], c[1]]), this.selectedVertex);
    if (!removed) {
      this.store.showToast('Keep at least 4 points');
      return true;
    }
    this.store.updatePartLive(id, {
      params: { ...part.params, contour: removed.map((c): [number, number] => [c[0], c[1]]) },
    });
    this.store.commitPartChange(`Remove point from ${part.name}`);
    this.selectedVertex = null;
    this.host.requestDraw();
    return true;
  }

  resetSelection(): void {
    this.selectedVertex = null;
  }

  dispose(): void {
    this.cancelLongPress();
    this.it = null;
  }
}

function strokeLength(points: readonly Vec2[]): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) l += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return l;
}
