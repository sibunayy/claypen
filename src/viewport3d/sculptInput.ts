// 3D brush stroke engine. A drag on the clay edits the part's `EditableMesh` DIRECTLY, in place,
// through the headless kernels in `core/mesh/sculptBrushes.ts` - no worker, no document write per
// frame. The controller supplies surface raycasts, camera-plane points and per-part targets through
// `StrokeHost`, so everything below is unit-testable without WebGL.
//
// One continuous drag = ONE undo step: every touched vertex is remembered by a
// `StrokeDeltaRecorder` (a second finger or Escape rolls the whole stroke back instantly) and
// pointer-up commits a single versioned mesh snapshot through `meshUndo`.

import type { Vec3 } from '../core/geometry/transforms';
import { hexToRgb } from '../core/geometry/colour';
import type { MeshAdjacency } from '../core/mesh/adjacency';
import type { EditableMesh } from '../core/mesh/editableMesh';
import { StrokeDeltaRecorder } from '../core/mesh/meshDelta';
import {
  applyCreaseDab,
  applyGrabDelta,
  applyPaintDab,
  applyPullPushDab,
  applySmoothDab,
  beginGrabSession,
  interpolateStrokeSteps,
  type GrabSession,
} from '../core/mesh/sculptBrushes';
import type { SpatialGrid } from '../core/mesh/spatialGrid';
import type { ShapeKind, ShapeParams } from '../core/sdf/types';
import { commitMeshStroke } from '../store/meshUndo';
import { useUIStore, isBrushTool3D, type GrooveProfileId, type Tool3DId } from '../store/uiStore';

export type BrushToolId = 'pull' | 'push' | 'smooth' | 'grab' | 'groove' | 'paint';
export type SamplePointerType = 'mouse' | 'pen' | 'touch';

/** Undo-history labels (plain English; also shown in the Undo tooltip and toast). */
export const BRUSH_LABELS: Readonly<Record<BrushToolId, string>> = {
  pull: 'Pull Clay',
  push: 'Push Clay',
  smooth: 'Smooth Clay',
  grab: 'Grab Clay',
  groove: 'Groove',
  paint: 'Paint',
};

/** Stamps are spaced at most this fraction of the brush radius apart (no scalloped dots). */
export const STAMP_SPACING_FRACTION = 0.2;
/** Groove points are recorded at least this far apart (mm). */
export const GROOVE_MIN_SPACING_MM = 1.2;
/** A second finger inside this window of a touch stroke starting rolls the stroke back. */
export const ACCIDENT_CANCEL_MS = 120;
const MAX_STEPS_PER_SAMPLE = 12;

export interface SurfaceHit {
  readonly point: Vec3;
  readonly normal: Vec3;
}

/** A brush-eligible surface hit: the part, which side (primary / X-mirrored twin), world point + normal. */
export interface BrushHit extends SurfaceHit {
  readonly partId: string;
  readonly mirrored: boolean;
}

export interface InputSample {
  readonly clientX: number;
  readonly clientY: number;
  /** 0..1; mice report 0.5 while pressed. */
  readonly pressure: number;
  readonly tiltX: number;
  readonly tiltY: number;
  readonly pointerType: SamplePointerType;
}

export interface BrushSettings {
  readonly radius: number;
  readonly strength: number;
  readonly softness: number;
  readonly grooveWidth: number;
  readonly grooveDepth: number;
  readonly grooveProfile: GrooveProfileId;
  readonly mirrorX: boolean;
  readonly paintColour: string;
  /** Paint Opacity slider (0.02..1): the colour ceiling of one stroke before pressure scaling. */
  readonly paintOpacity: number;
}

/** One part prepared for direct editing: its live mesh, caches and world ↔ local mapping. */
export interface SculptTarget {
  readonly partId: string;
  readonly mesh: EditableMesh;
  readonly adjacency: MeshAdjacency;
  readonly grid: SpatialGrid;
  /** The part renders its own X-mirrored twin (shares the mesh, so edits show on both sides). */
  readonly partMirrorX: boolean;
  /** World point → mesh-local point (`twinSide` = through the mirrored twin's matrix). */
  toLocalPoint(world: Vec3, twinSide: boolean): Vec3;
  /** World VECTOR → mesh-local vector (no translation, not normalised). */
  toLocalVector(world: Vec3, twinSide: boolean): Vec3;
  /** World brush radius → mesh-local radius. */
  localRadius(worldRadius: number): number;
  /** Re-uploads the edited attributes (positions + normals, or colours) and re-fits bounds. */
  markDirty(flags: { positions?: boolean; normals?: boolean; colors?: boolean }): void;
}

/** What the controller provides: raycasts, camera helpers, part targets and lifecycle hooks. */
export interface StrokeHost {
  /** Nearest brush-eligible hit under the pointer, optionally restricted to one part. */
  raycast(clientX: number, clientY: number, partId?: string): BrushHit | null;
  /** Intersection of the pointer ray with the camera-parallel plane through `through`. */
  planePoint(clientX: number, clientY: number, through: Vec3): Vec3 | null;
  /** Unit vector from the scene toward the camera. */
  cameraDir(): Vec3;
  /** Makes the part sculpt-ready (private mesh + adjacency + grid), or null if it cannot be edited. */
  acquire(partId: string): SculptTarget | null;
  /** The viewport keeps the live mesh when the stroke commits (no rebuild from the snapshot). */
  adopt(partId: string, shape: ShapeKind, params: ShapeParams): void;
  onStrokeStart(): void;
  onStrokeEnd(): void;
  /** Cursor feedback (hover ring) while a stroke is live. */
  onCursor(hit: SurfaceHit | null, settings: BrushSettings, tool: BrushToolId): void;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Calm constant intensity for fingers and mice (they report no real pressure): half of a firm Pencil press. */
export const TOUCH_INTENSITY = 0.5;

/**
 * Apple Pencil pressure (0..1) → intensity multiplier (0.04..1). A gentle exponential curve in the
 * spirit of Nomad / Procreate: a feather-light touch (0.1) is ~0.05, a medium press (0.5) ~0.26 and
 * only a firm press (≥ 0.9) approaches 1. Strictly clamped, so a slam can never exceed 1.
 */
export function pressureStrengthFactor(pressure: number): number {
  const p = Number.isFinite(pressure) ? clamp(pressure, 0, 1) : 0;
  return 0.04 + 0.96 * Math.pow(p, 2.1);
}

/** Perceptual response of the Strength slider (0..1): the low end is dense, so 20 % is genuinely gentle. */
export function strengthResponse(strength: number): number {
  return Math.pow(clamp(strength, 0, 1), 1.5);
}

/** True when a sample carries real Apple Pencil pressure (a pen reporting 0 is treated like a finger). */
function hasPenPressure(sample: Pick<InputSample, 'pointerType' | 'pressure'>): boolean {
  return sample.pointerType === 'pen' && sample.pressure > 0;
}

/** Brush intensity multiplier for a sample: the pressure curve for a Pencil, a calm constant otherwise. */
export function inputIntensity(sample: Pick<InputSample, 'pointerType' | 'pressure'>): number {
  return hasPenPressure(sample) ? pressureStrengthFactor(sample.pressure) : TOUCH_INTENSITY;
}

/**
 * Paint colour ceiling for one stroke: the Opacity slider scaled by pressure. A firm Pencil press lays
 * down ~the full Opacity, a feather-light one only a ~20 % glaze of it; fingers / mice use it as is.
 */
export function paintCeiling(opacity: number, sample: Pick<InputSample, 'pointerType' | 'pressure'>): number {
  const o = clamp(opacity, 0, 1);
  return hasPenPressure(sample) ? o * (0.15 + 0.85 * pressureStrengthFactor(sample.pressure)) : o;
}

/** Groove depth multiplier: a Pencil presses deeper the harder it is pushed; fingers / mice use 0.7. */
export function grooveIntensity(sample: Pick<InputSample, 'pointerType' | 'pressure'>): number {
  return hasPenPressure(sample) ? 0.2 + 0.8 * pressureStrengthFactor(sample.pressure) : 0.7;
}

/**
 * How much of the pointer drag a Grab carries the clay along (0.1..1): the lowest Strength nudges
 * delicately, a firm press at high Strength follows the drag one-to-one.
 */
export function grabFollow(strength: number, intensity: number): number {
  return clamp(0.1 + 0.9 * Math.sqrt(clamp(strength, 0, 1)) * (0.5 + 0.5 * clamp(intensity, 0, 1)), 0.1, 1);
}

/** Pen tilt (degrees, ±90) → radius multiplier: a leaning Pencil paints a slightly wider brush. */
export function tiltRadiusFactor(tiltX: number, tiltY: number): number {
  const tiltMag = clamp(Math.hypot(tiltX, tiltY) / 90, 0, 1);
  return clamp(1 + tiltMag * 0.3, 1.0, 1.3);
}

/**
 * Radius and kernel strength for a sample: the Strength slider through its perceptual curve, times the
 * Pencil pressure curve (or the calm finger / mouse constant). A leaning Pencil widens the radius.
 */
export function effectiveBrush(
  base: BrushSettings,
  sample: Pick<InputSample, 'pointerType' | 'pressure' | 'tiltX' | 'tiltY'>,
): { radius: number; strength: number } {
  return {
    radius: sample.pointerType === 'pen' ? base.radius * tiltRadiusFactor(sample.tiltX, sample.tiltY) : base.radius,
    strength: strengthResponse(base.strength) * inputIntensity(sample),
  };
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * Points to stamp when the brush moves `from → to`: interpolated so neighbours are never further
 * apart than `spacing`, ending exactly on `to`. `from` itself is excluded (it was already stamped).
 * `maxCount` bounds work on absurdly long jumps.
 */
export function stampPath(from: Vec3 | null, to: Vec3, spacing: number, maxCount: number): Vec3[] {
  if (from === null) return [to];
  const d = dist(from, to);
  if (!(d > 1e-6) || !(spacing > 0)) return d > 1e-6 ? [to] : [];
  return interpolateStrokeSteps(from, to, spacing, maxCount);
}

// ---------------------------------------------------------------------------
// Store bridge
// ---------------------------------------------------------------------------

/**
 * The brush the 3D canvas should act on right now, or `null` (orbit / pick only). A brush tool is
 * live whenever the 3D pane is visible: Split mode no longer hides it behind the left rail's 2D / 3D
 * context, so dragging on the clay always sculpts or paints.
 */
export function readActiveBrush(): BrushToolId | null {
  const ui = useUIStore.getState();
  const tool: Tool3DId = ui.activeTool3D;
  if (!isBrushTool3D(tool)) return null;
  const pane3dVisible = ui.compact ? ui.compactFocus === '3d' : ui.viewMode !== '2d';
  return pane3dVisible ? (tool as BrushToolId) : null;
}

export function readBrushSettings(): BrushSettings {
  const ui = useUIStore.getState();
  return {
    radius: ui.brushRadius,
    strength: ui.brushStrength,
    softness: ui.brushSoftness,
    grooveWidth: ui.grooveWidth,
    grooveDepth: ui.grooveDepth,
    grooveProfile: ui.grooveProfile,
    mirrorX: ui.sculptMirrorX,
    paintColour: ui.paintColour,
    paintOpacity: ui.paintOpacity,
  };
}

/** Outer / inner hover-ring radii (mm) for a brush: size + strength (or paint's solid core). */
export function ringRadii(tool: BrushToolId, s: BrushSettings): { radius: number; inner: number } {
  switch (tool) {
    case 'groove':
      return { radius: s.grooveWidth / 2, inner: 0 };
    case 'paint':
      return { radius: s.radius, inner: s.radius * (1 - s.softness) };
    default:
      return { radius: s.radius, inner: s.radius * s.strength };
  }
}

// ---------------------------------------------------------------------------
// Stroke engine
// ---------------------------------------------------------------------------

const reflectPoint = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

function normalised(v: Vec3, fallback: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : fallback;
}

export class SculptInput {
  private tool: BrushToolId | null = null;
  private target: SculptTarget | null = null;
  private recorder: StrokeDeltaRecorder | null = null;
  private started = 0;
  private type: SamplePointerType = 'mouse';
  /** Which side of the part the stroke began on (primary / X-mirrored twin). */
  private twinSide = false;

  private lastWorld: Vec3 | null = null;
  /** Screen position of the previous sample (to re-project sub-steps onto the surface). */
  private lastClient: [number, number] | null = null;
  private strokeAlpha = new Map<number, number>();

  // Grab
  private grab: GrabSession | null = null;
  private grabOrigin: Vec3 | null = null;
  private grabHasMirror = false;

  constructor(
    private readonly host: StrokeHost,
    private readonly readSettings: () => BrushSettings = readBrushSettings,
  ) {}

  get active(): boolean {
    return this.tool !== null;
  }

  get startedAt(): number {
    return this.started;
  }

  get startedWith(): SamplePointerType {
    return this.type;
  }

  /** Starts a stroke if the pointer is on editable clay. Returns false on a miss (caller orbits). */
  begin(tool: BrushToolId, sample: InputSample, now: number = performance.now()): boolean {
    const hit = this.host.raycast(sample.clientX, sample.clientY);
    if (!hit) return false;
    const target = this.host.acquire(hit.partId);
    if (!target) return false;

    this.tool = tool;
    this.target = target;
    this.recorder = new StrokeDeltaRecorder(tool === 'paint' ? 'color' : 'position');
    this.started = now;
    this.type = sample.pointerType;
    this.twinSide = hit.mirrored;
    this.lastWorld = hit.point;
    this.lastClient = [sample.clientX, sample.clientY];
    this.strokeAlpha = new Map();
    this.grab = null;
    this.grabOrigin = null;
    this.host.onStrokeStart();

    const settings = this.readSettings();
    if (tool === 'grab') {
      this.beginGrab(hit, settings, sample);
    } else {
      this.dabAt(tool, hit.point, hit.point, settings, sample);
      this.flush();
    }
    this.host.onCursor(hit, settings, tool);
    return true;
  }

  /** Feeds (coalesced) samples; each one is sub-stepped so fast Pencil strokes stay continuous. */
  move(samples: readonly InputSample[]): void {
    const tool = this.tool;
    const target = this.target;
    if (tool === null || target === null || samples.length === 0) return;
    const settings = this.readSettings();
    let cursor: BrushHit | null = null;

    for (const sample of samples) {
      if (tool === 'grab') {
        this.moveGrab(sample, settings);
        continue;
      }
      const last = this.lastWorld;
      if (!last) continue;
      const hit = this.host.raycast(sample.clientX, sample.clientY, target.partId);
      let next: Vec3 | null;
      if (hit) {
        next = hit.point;
        cursor = hit;
      } else {
        // Slipped off a curved silhouette: keep dragging on the camera plane through the last hit.
        next = this.host.planePoint(sample.clientX, sample.clientY, last);
      }
      if (!next) continue;
      const eff = effectiveBrush(settings, sample);
      const spacing = STAMP_SPACING_FRACTION * (tool === 'groove' ? settings.grooveWidth * 0.5 : eff.radius);
      // Distance-based stamping: a slow drag delivers many tiny moves (a Pencil reports at 240 Hz), and
      // dabbing every one of them would pile up ~10x the intended strength. Wait until the brush has
      // travelled a full spacing, so the clay builds per distance covered, not per event received.
      const travelled = dist(last, next);
      if (travelled < spacing) continue;
      const lastClient = this.lastClient;
      const chord = interpolateStrokeSteps(
        last,
        next,
        travelled / Math.max(1, Math.round(travelled / spacing)),
        MAX_STEPS_PER_SAMPLE,
      );
      let from = last;
      for (let k = 0; k < chord.length; k++) {
        let p: Vec3 = chord[k]!;
        if (lastClient && k < chord.length - 1) {
          // Re-project each interior step onto the surface (screen-space lerp + raycast) so a fast
          // flick over a curved part follows the clay instead of cutting across the chord.
          const t = (k + 1) / chord.length;
          const onSurface = this.host.raycast(
            lastClient[0] + (sample.clientX - lastClient[0]) * t,
            lastClient[1] + (sample.clientY - lastClient[1]) * t,
            target.partId,
          );
          if (onSurface) p = onSurface.point;
        }
        this.dabAt(tool, from, p, settings, sample);
        from = p;
      }
      this.lastWorld = from;
      this.lastClient = [sample.clientX, sample.clientY];
    }
    this.flush();
    if (cursor) this.host.onCursor(cursor, settings, tool);
  }

  /** Pointer up: commit the whole stroke as ONE undo step (nothing changed = no step). */
  end(): void {
    const tool = this.tool;
    const target = this.target;
    const recorder = this.recorder;
    if (tool === null || target === null || recorder === null) return;
    const changed = recorder.finalize(target.mesh, target.partId) !== null;
    if (changed) {
      commitMeshStroke(target.partId, target.mesh, BRUSH_LABELS[tool], (patch) =>
        this.host.adopt(target.partId, patch.shape, patch.params),
      );
    }
    this.reset();
  }

  /** Accidental stroke (second finger) / pointercancel / Escape: restore every touched vertex. */
  cancel(): void {
    const target = this.target;
    const recorder = this.recorder;
    if (this.tool === null || target === null || recorder === null) return;
    if (recorder.count > 0) {
      recorder.rollback(target.mesh, target.adjacency, target.grid);
      target.markDirty({ positions: true, normals: true, colors: true });
    }
    this.reset();
  }

  private reset(): void {
    this.tool = null;
    this.target = null;
    this.recorder = null;
    this.lastWorld = null;
    this.lastClient = null;
    this.grab = null;
    this.grabOrigin = null;
    this.strokeAlpha = new Map();
    this.host.onStrokeEnd();
  }

  /** Uploads whatever the dabs since the last flush changed (once per move event). */
  private flush(): void {
    const target = this.target;
    const tool = this.tool;
    if (!target || !tool) return;
    if (tool === 'paint') target.markDirty({ colors: true });
    else target.markDirty({ positions: true, normals: true });
  }

  // -------------------------------------------------------------------------
  // Dabs
  // -------------------------------------------------------------------------

  /** One brush application at world point `to` (`from` = the previous dab, for the groove segment). */
  private dabAt(tool: BrushToolId, from: Vec3, to: Vec3, s: BrushSettings, sample: InputSample): void {
    const target = this.target;
    const recorder = this.recorder;
    if (!target || !recorder) return;
    const eff = effectiveBrush(s, sample);
    const cam = this.host.cameraDir();
    const mirrorToo = s.mirrorX && !target.partMirrorX;

    const run = (a: Vec3, b: Vec3, camera: Vec3, twin: boolean): void => {
      const localB = target.toLocalPoint(b, twin);
      const camLocal = normalised(target.toLocalVector(camera, twin), [0, 0, 1]);
      switch (tool) {
        case 'pull':
        case 'push':
          applyPullPushDab(
            target.mesh,
            target.adjacency,
            target.grid,
            localB,
            target.localRadius(eff.radius),
            eff.strength,
            tool === 'pull' ? 1 : -1,
            camLocal,
            recorder,
          );
          break;
        case 'smooth':
          applySmoothDab(target.mesh, target.adjacency, target.grid, localB, target.localRadius(eff.radius), eff.strength, recorder);
          break;
        case 'groove': {
          const localA = target.toLocalPoint(a, twin);
          applyCreaseDab(
            target.mesh,
            target.adjacency,
            target.grid,
            localA,
            localB,
            target.localRadius(s.grooveWidth * 0.5),
            grooveIntensity(sample),
            target.localRadius(s.grooveDepth),
            s.grooveProfile,
            camLocal,
            recorder,
          );
          break;
        }
        case 'paint': {
          const rgb = hexToRgb(s.paintColour) ?? [0.24, 0.42, 0.51];
          const opacity = paintCeiling(s.paintOpacity, sample);
          applyPaintDab(
            target.mesh,
            target.grid,
            localB,
            target.localRadius(eff.radius),
            rgb,
            opacity,
            s.softness,
            this.strokeAlpha,
            recorder,
          );
          break;
        }
        case 'grab':
          break;
      }
    };

    run(from, to, cam, this.twinSide);
    if (mirrorToo) run(reflectPoint(from), reflectPoint(to), reflectPoint(cam), false);
  }

  // -------------------------------------------------------------------------
  // Grab
  // -------------------------------------------------------------------------

  private beginGrab(hit: BrushHit, s: BrushSettings, sample: InputSample): void {
    const target = this.target;
    if (!target) return;
    const eff = effectiveBrush(s, sample);
    const mirrorToo = s.mirrorX && !target.partMirrorX;
    this.grabOrigin = hit.point;
    this.grabHasMirror = mirrorToo;
    this.grab = beginGrabSession(
      target.mesh,
      target.grid,
      target.toLocalPoint(hit.point, this.twinSide),
      target.localRadius(eff.radius),
      grabFollow(s.strength, inputIntensity(sample)),
      mirrorToo ? target.toLocalPoint(reflectPoint(hit.point), false) : null,
    );
  }

  /** Drags the captured clay along the camera-facing plane through the grab origin. */
  private moveGrab(sample: InputSample, s: BrushSettings): void {
    void s;
    const target = this.target;
    const session = this.grab;
    const origin = this.grabOrigin;
    const recorder = this.recorder;
    if (!target || !session || !origin || !recorder) return;
    const p = this.host.planePoint(sample.clientX, sample.clientY, origin);
    if (!p) return;
    const world: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
    const delta = target.toLocalVector(world, this.twinSide);
    const mirrorDelta = this.grabHasMirror ? target.toLocalVector(reflectPoint(world), false) : null;
    applyGrabDelta(session, target.mesh, target.adjacency, target.grid, delta, mirrorDelta, recorder);
    this.lastWorld = p;
  }
}
