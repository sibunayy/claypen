// Pipe tool input: draw a smooth 3D tube that hugs the clay, and drag the knots of a selected pipe.
//
// Drawing: every pointer sample raycasts the clay; a hit places the knot just off the surface
// (`hit + normal * radius * 0.35`), open air projects onto the camera-facing plane through the last
// valid knot (or the orbit target). The live tube preview is rebuilt each sample; on release the
// stroke is simplified (3D Ramer–Douglas–Peucker) to a handful of editable knots, re-centred on its
// centroid and committed as ONE undoable `pipe` part.
//
// Knot drag: pointer-down on a knot handle of the SELECTED pipe has priority over everything. The knot
// slides in the camera-facing plane through itself; the pipe rebuilds live (one part, < 1 ms) and the
// release is ONE undo step.
//
// No three.js here: the controller supplies raycasts / matrices through `PipeHost`, so the logic is
// unit-testable.

import { getPart, nextPartId, nextPartName } from '../core/document/document';
import { createPipePart } from '../core/document/factories';
import type { Vec3 } from '../core/geometry/transforms';
import { simplifyToKnotBudget } from '../core/mesh/rdp3d';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';

/** A stroke shorter than this (mm) is a tap, not a pipe. */
export const PIPE_MIN_LENGTH_MM = 4;
/** Editable knots a drawn pipe is simplified to (at most). */
export const PIPE_MAX_KNOTS = 16;
/** How far (fraction of the radius) a knot sits off the clay it hugs. */
export const PIPE_HUG_FRACTION = 0.35;

export interface PipeHost {
  /** Clay surface point + unit normal under a client point, or null (open air). */
  surfaceAt(clientX: number, clientY: number): { point: Vec3; normal: Vec3 } | null;
  /** Where the pointer ray crosses the camera-facing plane through `through`. */
  planePoint(clientX: number, clientY: number, through: Vec3): Vec3 | null;
  /** The orbit target (fallback plane for the very first sample in open air). */
  orbitTarget(): Vec3;
  /** Live tube preview (null clears it). */
  showPreview(points: readonly Vec3[] | null, radius: number, endRadius: number): void;
  localToWorld(partId: string, p: Vec3): Vec3 | null;
  worldToLocal(partId: string, p: Vec3): Vec3 | null;
  /** Index of the knot handle within touch reach of a client point, or -1. */
  hitKnot(partId: string, clientX: number, clientY: number): number;
  invalidate(): void;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The selected pipe part when the Pipe tool can edit it (unlocked), else null. */
export function selectedEditablePipeId(): string | null {
  const s = useDocumentStore.getState();
  const id = s.selectedPartId;
  if (id === null) return null;
  const part = getPart(s.history.present, id);
  return part && part.shape === 'pipe' && !part.locked ? id : null;
}

export class PipeInput {
  private points: Vec3[] = [];
  private lastValid: Vec3 | null = null;
  private drawing = false;

  private knot: {
    readonly id: string;
    readonly index: number;
    readonly through: Vec3;
    readonly grab: Vec3;
    moved: boolean;
  } | null = null;

  constructor(private readonly host: PipeHost) {}

  get isDrawing(): boolean {
    return this.drawing;
  }

  get isDraggingKnot(): boolean {
    return this.knot !== null;
  }

  // ---- Knot drag ----------------------------------------------------------------------------

  /** Starts dragging a knot of the selected pipe; false when the press missed every knot handle. */
  beginKnot(x: number, y: number): boolean {
    const id = selectedEditablePipeId();
    if (id === null) return false;
    const index = this.host.hitKnot(id, x, y);
    if (index < 0) return false;
    const part = getPart(useDocumentStore.getState().history.present, id);
    const local = part?.params.pipePoints?.[index];
    if (!part || !local) return false;
    const through = this.host.localToWorld(id, [local[0], local[1], local[2]]);
    if (!through) return false;
    const hit = this.host.planePoint(x, y, through) ?? through;
    this.knot = {
      id,
      index,
      through,
      grab: [hit[0] - through[0], hit[1] - through[1], hit[2] - through[2]],
      moved: false,
    };
    return true;
  }

  moveKnot(x: number, y: number): void {
    const k = this.knot;
    if (!k) return;
    const store = useDocumentStore.getState();
    const part = getPart(store.history.present, k.id);
    const points = part?.params.pipePoints;
    if (!part || !points) return;
    const hit = this.host.planePoint(x, y, k.through);
    if (!hit) return;
    const world: Vec3 = [hit[0] - k.grab[0], hit[1] - k.grab[1], hit[2] - k.grab[2]];
    const local = this.host.worldToLocal(k.id, world);
    if (!local) return;
    const next = points.map((p, i): [number, number, number] =>
      i === k.index ? [local[0], local[1], local[2]] : [p[0], p[1], p[2]],
    );
    k.moved = true;
    store.updatePartLive(k.id, { params: { ...part.params, pipePoints: next } });
    this.host.invalidate();
  }

  endKnot(commit: boolean): void {
    const k = this.knot;
    this.knot = null;
    if (!k) return;
    const store = useDocumentStore.getState();
    if (commit && k.moved) store.commitPartChange('Move Pipe Point');
    else store.cancelLiveEdit();
    this.host.invalidate();
  }

  // ---- Drawing --------------------------------------------------------------------------------

  private spacing(): number {
    const ui = useUIStore.getState();
    return Math.max(1.2, Math.min(ui.pipeRadius, ui.pipeEndRadius) * 0.5);
  }

  /** The knot position for one pointer sample (clay-hugging or open-air plane). */
  private sample(x: number, y: number): Vec3 | null {
    const ui = useUIStore.getState();
    const hit = this.host.surfaceAt(x, y);
    if (hit) {
      const lift = ui.pipeRadius * PIPE_HUG_FRACTION;
      return [hit.point[0] + hit.normal[0] * lift, hit.point[1] + hit.normal[1] * lift, hit.point[2] + hit.normal[2] * lift];
    }
    return this.host.planePoint(x, y, this.lastValid ?? this.host.orbitTarget());
  }

  beginDraw(x: number, y: number): boolean {
    const p = this.sample(x, y);
    if (!p) return false;
    this.drawing = true;
    this.points = [p];
    this.lastValid = p;
    this.preview();
    return true;
  }

  moveDraw(x: number, y: number): void {
    if (!this.drawing) return;
    const p = this.sample(x, y);
    if (!p) return;
    const last = this.points[this.points.length - 1];
    if (last && dist(last, p) < this.spacing()) return;
    this.points.push(p);
    this.lastValid = p;
    this.preview();
  }

  private preview(): void {
    const ui = useUIStore.getState();
    this.host.showPreview(this.points.length >= 2 ? this.points : null, ui.pipeRadius, ui.pipeEndRadius);
    this.host.invalidate();
  }

  /**
   * Finishes the stroke. Commits ONE undoable `pipe` part (selected afterwards so its knot handles
   * appear at once) and returns its id; null when cancelled or too short.
   */
  endDraw(commit: boolean): string | null {
    const raw = this.points;
    this.drawing = false;
    this.points = [];
    this.lastValid = null;
    this.host.showPreview(null, 0, 0);
    this.host.invalidate();
    if (!commit || raw.length < 2) return null;
    let length = 0;
    for (let i = 1; i < raw.length; i++) length += dist(raw[i - 1]!, raw[i]!);
    if (length < PIPE_MIN_LENGTH_MM) return null;

    const ui = useUIStore.getState();
    const epsilon = Math.max(0.5, Math.min(ui.pipeRadius, ui.pipeEndRadius) * 0.3);
    const knots = simplifyToKnotBudget(raw, epsilon, PIPE_MAX_KNOTS);
    if (knots.length < 2) return null;

    // Re-centre on the bounds centre so the gizmo pivot / transform origin sit in the middle.
    let lo: Vec3 = [Infinity, Infinity, Infinity];
    let hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const k of knots) {
      lo = [Math.min(lo[0], k[0]), Math.min(lo[1], k[1]), Math.min(lo[2], k[2])];
      hi = [Math.max(hi[0], k[0]), Math.max(hi[1], k[1]), Math.max(hi[2], k[2])];
    }
    const centre: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const local = knots.map((k): Vec3 => [k[0] - centre[0], k[1] - centre[1], k[2] - centre[2]]);

    const store = useDocumentStore.getState();
    const doc = store.history.present;
    const id = nextPartId(doc, 'pipe');
    const base = createPipePart(local, {
      id,
      radius: ui.pipeRadius,
      endRadius: ui.pipeEndRadius,
      position: centre,
      mirrorX: ui.sculptMirrorX,
      colour: store.toolOptions.activeColour,
    });
    return store.addPart({ ...base, name: nextPartName(doc, 'Pipe') }, { label: 'Draw Pipe' });
  }

  /** Abandons any in-flight stroke or knot drag (Escape, second finger, context loss). */
  cancel(): void {
    if (this.drawing) this.endDraw(false);
    if (this.knot) this.endKnot(false);
  }
}
