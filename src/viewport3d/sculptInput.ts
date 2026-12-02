// 3D brush stroke engine: turns pointer samples that land on the clay into sculpt / groove /
// paint strokes in the document store. No Three.js, no DOM — the controller supplies surface
// raycasts through `StrokeHost`, so the maths below is unit-testable and the controller stays lean.
//
// One continuous drag = ONE store transaction (begin → many previews → commit | cancel), which is
// what makes a whole stroke a single undo step and a second-finger cancel an O(1) rollback.

import type { Vec3 } from '../core/geometry/transforms';
import { hexToRgb } from '../core/geometry/colour';
import type { GrooveStroke } from '../core/sdf/sculptTypes';
import type { PaintStroke } from '../core/sdf/paintField';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore, isBrushTool3D, is3DContext, type GrooveProfileId, type Tool3DId } from '../store/uiStore';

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
export const STAMP_SPACING_FRACTION = 0.35;
/** Groove points are recorded at least this far apart (mm). */
export const GROOVE_MIN_SPACING_MM = 1.2;
/** A second finger inside this window of a touch stroke starting rolls the stroke back. */
export const ACCIDENT_CANCEL_MS = 120;
/** Per-stamp share of the brush strength, so a stroke of overlapping stamps builds up gently. */
const BUILD_STAMP_GAIN = 0.5;
const MAX_STAMPS_PER_SAMPLE = 10;
const PAINT_OPACITY = 0.9;
const ZERO_BOX = { min: [0, 0, 0], max: [0, 0, 0] } as const;

export interface SurfaceHit {
  readonly point: Vec3;
  readonly normal: Vec3;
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
}

/** What the controller provides: surface raycasts and stroke lifecycle hooks. */
export interface StrokeHost {
  raycast(clientX: number, clientY: number): SurfaceHit | null;
  /** Intersection of the pointer ray with the camera-parallel plane through `through`. */
  dragPoint(clientX: number, clientY: number, through: Vec3): Vec3 | null;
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

/** Pen pressure → strength multiplier, strictly clamped so hard presses never blow up the mesh. */
export function pressureStrengthFactor(pressure: number): number {
  return clamp(0.45 + 0.7 * pressure, 0.45, 1.15);
}

/** Pen tilt (degrees, ±90) → radius multiplier: a leaning Pencil paints a slightly wider brush. */
export function tiltRadiusFactor(tiltX: number, tiltY: number): number {
  const tiltMag = clamp(Math.hypot(tiltX, tiltY) / 90, 0, 1);
  return clamp(1 + tiltMag * 0.3, 1.0, 1.3);
}

/** Radius and strength after Apple Pencil pressure / tilt (mice and fingers pass through unchanged). */
export function effectiveBrush(
  base: BrushSettings,
  sample: Pick<InputSample, 'pointerType' | 'pressure' | 'tiltX' | 'tiltY'>,
): { radius: number; strength: number } {
  if (sample.pointerType !== 'pen' || !(sample.pressure > 0)) {
    return { radius: base.radius, strength: base.strength };
  }
  return {
    radius: base.radius * tiltRadiusFactor(sample.tiltX, sample.tiltY),
    strength: base.strength * pressureStrengthFactor(sample.pressure),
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
  const n = Math.min(maxCount, Math.max(1, Math.ceil(d / spacing)));
  const out: Vec3[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push([
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
      from[2] + (to[2] - from[2]) * t,
    ]);
  }
  return out;
}

let strokeCounter = 0;
function nextStrokeId(prefix: string): string {
  strokeCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${strokeCounter}`;
}

// ---------------------------------------------------------------------------
// Store bridge
// ---------------------------------------------------------------------------

/** The brush the 3D canvas should act on right now, or `null` (orbit / pick only). */
export function readActiveBrush(): BrushToolId | null {
  const ui = useUIStore.getState();
  if (!is3DContext(ui)) return null;
  const tool: Tool3DId = ui.activeTool3D;
  return isBrushTool3D(tool) ? (tool as BrushToolId) : null;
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

export class SculptInput {
  private tool: BrushToolId | null = null;
  private started = 0;
  private type: SamplePointerType = 'mouse';

  private lastStamp: Vec3 | null = null;
  private grabPrev: Vec3 | null = null;
  private points: Vec3[] = [];
  private strokeId = '';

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

  /** Starts a stroke if the pointer is on the clay. Returns false on a miss (caller orbits). */
  begin(tool: BrushToolId, sample: InputSample, now: number = performance.now()): boolean {
    const hit = this.host.raycast(sample.clientX, sample.clientY);
    if (!hit) return false;

    const doc = useDocumentStore.getState();
    if (tool === 'groove') doc.beginGroovePreview();
    else if (tool === 'paint') doc.beginPaintPreview();
    else doc.beginSculptPreview();

    this.tool = tool;
    this.started = now;
    this.type = sample.pointerType;
    this.lastStamp = null;
    this.grabPrev = hit.point;
    this.points = [];
    this.strokeId = nextStrokeId(tool);
    this.host.onStrokeStart();
    this.apply(tool, hit, sample);
    this.host.onCursor(hit, this.readSettings(), tool);
    return true;
  }

  /** Feeds (coalesced) samples. Raycasts every sample so fast Pencil strokes stay continuous. */
  move(samples: readonly InputSample[]): void {
    const tool = this.tool;
    if (tool === null || samples.length === 0) return;
    let lastHit: SurfaceHit | null = null;
    for (const sample of samples) {
      if (tool === 'grab') {
        const prev = this.grabPrev;
        if (!prev) continue;
        const next = this.host.dragPoint(sample.clientX, sample.clientY, prev);
        if (next) {
          this.applyGrab(prev, next, sample);
          lastHit = { point: next, normal: [0, 1, 0] };
        }
        continue;
      }
      const hit = this.host.raycast(sample.clientX, sample.clientY);
      if (!hit) continue; // sliding off the clay: skip, the stroke continues when it returns
      lastHit = hit;
      this.apply(tool, hit, sample);
    }
    if (tool !== 'grab' && lastHit) this.host.onCursor(lastHit, this.readSettings(), tool);
  }

  /** Pointer up: commit the whole stroke as ONE undo step. */
  end(): void {
    const tool = this.tool;
    if (tool === null) return;
    const doc = useDocumentStore.getState();
    if (tool === 'groove') doc.commitGrooveStroke();
    else if (tool === 'paint') doc.commitPaintStroke();
    else doc.commitSculptStroke(BRUSH_LABELS[tool]);
    this.reset();
  }

  /** Accidental stroke (second finger) / pointercancel: roll everything back. */
  cancel(): void {
    const tool = this.tool;
    if (tool === null) return;
    const doc = useDocumentStore.getState();
    if (tool === 'groove') doc.cancelGrooveStroke();
    else if (tool === 'paint') doc.cancelPaintStroke();
    else doc.cancelSculptStroke();
    this.reset();
  }

  private reset(): void {
    this.tool = null;
    this.lastStamp = null;
    this.grabPrev = null;
    this.points = [];
    this.host.onStrokeEnd();
  }

  private apply(tool: BrushToolId, hit: SurfaceHit, sample: InputSample): void {
    const s = this.readSettings();
    const doc = useDocumentStore.getState();
    const eff = effectiveBrush(s, sample);

    switch (tool) {
      case 'pull':
      case 'push':
      case 'smooth': {
        const gain = tool === 'smooth' ? 1 : BUILD_STAMP_GAIN;
        const path = stampPath(
          this.lastStamp,
          hit.point,
          STAMP_SPACING_FRACTION * eff.radius,
          MAX_STAMPS_PER_SAMPLE,
        );
        for (const p of path) {
          doc.previewSculptStamp(tool, {
            center: p,
            radius: eff.radius,
            strength: eff.strength * gain,
            mirrorX: s.mirrorX,
          });
        }
        this.lastStamp = hit.point;
        return;
      }
      case 'grab':
        return; // grab acts on drag deltas (applyGrab), not on the surface hit itself
      case 'groove': {
        if (!this.recordPoint(hit.point, GROOVE_MIN_SPACING_MM)) return;
        const stroke: GrooveStroke = {
          id: this.strokeId,
          points: this.points,
          width: s.grooveWidth,
          depth: s.grooveDepth,
          profile: s.grooveProfile,
          mirrorX: s.mirrorX,
          bounds: ZERO_BOX,
        };
        doc.previewGrooveStroke(stroke);
        return;
      }
      case 'paint': {
        const radius = eff.radius;
        if (!this.recordPoint(hit.point, Math.max(0.8, radius * 0.2))) return;
        const rgb = hexToRgb(s.paintColour) ?? [0.24, 0.42, 0.51];
        const stroke: PaintStroke = {
          id: this.strokeId,
          points: this.points,
          radius,
          softness: s.softness,
          colour: rgb,
          opacity: PAINT_OPACITY,
          mirrorX: s.mirrorX,
          bounds: ZERO_BOX,
        };
        doc.previewPaintStroke(stroke);
        return;
      }
    }
  }

  private applyGrab(prev: Vec3, next: Vec3, sample: InputSample): void {
    if (dist(prev, next) < 0.05) return;
    const s = this.readSettings();
    const eff = effectiveBrush(s, sample);
    useDocumentStore.getState().previewSculptStamp('grab', {
      center: prev,
      to: next,
      radius: eff.radius,
      strength: eff.strength,
      mirrorX: s.mirrorX,
    });
    this.grabPrev = next;
  }

  /** Appends a surface point when it is far enough from the last one. */
  private recordPoint(p: Vec3, minSpacing: number): boolean {
    const last = this.points[this.points.length - 1];
    if (last && dist(last, p) < minSpacing) return false;
    this.points = this.points.concat([p]);
    return true;
  }
}
