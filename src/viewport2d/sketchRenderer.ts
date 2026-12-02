// Canvas2D renderer for the sketch pane. Stateless: `drawSketch` paints one frame from a
// `RenderState`. The controller calls it from a rAF-coalesced `requestDraw`, so pointer-moves
// never touch React. Units: world mm in, CSS px out (the ctx is pre-scaled by the DPR).

import { getMeshGeometryRegistry } from '../assets/assetStore';
import type { DocumentPart } from '../core/document/types';
import type { Vec2 } from '../core/geometry/transforms';
import {
  projectPartTo2D,
  type ProjectedBody,
  type ProjectionView,
} from '../core/projection/project2d';
import { limbPointRadii } from '../core/sdf/limb';
import type { ScenePart } from '../core/sdf/types';
import type { Tool2DId } from '../store/uiStore';
import { drawHandles } from './sketchHandleRenderer';
import type { HandleDesc } from './sketchHandles';
import {
  PLATE_MM,
  gridStepMm,
  screenToWorld,
  worldToScreen,
  type SketchCamera,
} from './sketchCamera';
import { AUTO_CLOSE_MM } from './sketchPlacement';
import { rgbCss, type SketchTheme } from './sketchTheme';

/** Max device-pixel ratio the canvas renders at (Safari memory guardrail). */
export const MAX_DPR = 2;

export function cappedDpr(): number {
  return Math.min(window.devicePixelRatio || 1, MAX_DPR);
}

export interface DraftStroke {
  kind: 'draw' | 'limb';
  points: Vec2[];
  /** 0..1 per point (Apple Pencil pressure; 0.5 for fingers / mouse). */
  pressure: number[];
  /** True when the pen is within the auto-close ring of the start point. */
  nearClose: boolean;
  limbStartMm: number;
  limbEndMm: number;
}

export interface HoverRing {
  x: number;
  y: number;
}

export interface RenderState {
  camera: SketchCamera;
  view: ProjectionView;
  theme: SketchTheme;
  /** Compiled, visible parts in draw order. */
  scene: readonly ScenePart[];
  docParts: ReadonlyMap<string, DocumentPart>;
  selectedId: string | null;
  tool: Tool2DId;
  handles: readonly HandleDesc[];
  activeHandle: HandleDesc | null;
  selectedVertex: number | null;
  removeArmed: boolean;
  showGrid: boolean;
  showSymmetryAxis: boolean;
  showPlateGuide: boolean;
  draft: DraftStroke | null;
  hover: HoverRing | null;
}

function outlineColour(theme: SketchTheme): string {
  return theme.dark ? 'rgba(0,0,0,0.42)' : 'rgba(20,18,16,0.34)';
}

function drawGround(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { camera: cam, theme } = s;
  const w = cam.width;
  const h = cam.height;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, w, h);

  if (s.showGrid) {
    const step = gridStepMm(cam.zoom);
    const [u0, v1] = screenToWorld(cam, 0, 0);
    const [u1, v0] = screenToWorld(cam, w, h);
    const iMin = Math.ceil(u0 / step);
    const iMax = Math.floor(u1 / step);
    const jMin = Math.ceil(v0 / step);
    const jMax = Math.floor(v1 / step);
    if ((iMax - iMin + 1) * (jMax - jMin + 1) < 9000) {
      ctx.fillStyle = theme.dot;
      for (let i = iMin; i <= iMax; i++) {
        for (let j = jMin; j <= jMax; j++) {
          const [x, y] = worldToScreen(cam, i * step, j * step);
          ctx.fillRect(x - 1, y - 1, 2, 2);
        }
      }
    }
  }

  // Y = 0 floor line
  const [, floorY] = worldToScreen(cam, 0, 0);
  ctx.strokeStyle = theme.hairlineRaised;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(floorY) + 0.5);
  ctx.lineTo(w, Math.round(floorY) + 0.5);
  ctx.stroke();

  if (s.showPlateGuide) {
    const [x0, yTop] = worldToScreen(cam, -PLATE_MM / 2, PLATE_MM);
    const [x1, yBottom] = worldToScreen(cam, PLATE_MM / 2, 0);
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = theme.hairline;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, yTop, x1 - x0, yBottom - yTop);
    ctx.restore();

    ctx.fillStyle = theme.textSecondary;
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.fillText('100 mm plate', x1, yBottom + 6);
    if (s.view === 'side') {
      ctx.textAlign = 'left';
      ctx.fillText('Back', x0, yBottom + 6);
      ctx.textAlign = 'center';
      ctx.fillText('Front →', (x0 + x1) / 2, yBottom + 6);
    }
  }

  if (s.showSymmetryAxis && s.view === 'front') {
    const [ax] = worldToScreen(cam, 0, 0);
    ctx.save();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = theme.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(ax) + 0.5, 0);
    ctx.lineTo(Math.round(ax) + 0.5, h);
    ctx.stroke();
    ctx.restore();
  }
}

function tracePieces(
  ctx: CanvasRenderingContext2D,
  cam: SketchCamera,
  pieces: readonly (readonly Vec2[])[],
): void {
  ctx.beginPath();
  for (const piece of pieces) {
    for (let i = 0; i < piece.length; i++) {
      const p = piece[i];
      if (!p) continue;
      const [x, y] = worldToScreen(cam, p[0], p[1]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

function traceOutline(ctx: CanvasRenderingContext2D, cam: SketchCamera, outline: readonly Vec2[]): void {
  ctx.beginPath();
  outline.forEach((p, i) => {
    const [x, y] = worldToScreen(cam, p[0], p[1]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

function drawClayBody(
  ctx: CanvasRenderingContext2D,
  s: RenderState,
  body: ProjectedBody,
  part: DocumentPart,
  selected: boolean,
  alpha: number,
  twin: boolean,
): void {
  const cam = s.camera;
  ctx.save();
  ctx.lineJoin = 'round';
  if (twin) {
    // Live Mirror X preview: a soft fill with a dashed outline (no under-stroke, so no seams).
    ctx.globalAlpha = 0.5;
    tracePieces(ctx, cam, body.pieces);
    ctx.fillStyle = rgbCss(part.colour);
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = selected ? s.theme.accent : outlineColour(s.theme);
    traceOutline(ctx, cam, body.outline);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.globalAlpha = alpha;
  tracePieces(ctx, cam, body.pieces);
  // Stroke first, fill on top: the outer half of the stroke forms a clean outline of the union.
  ctx.strokeStyle = selected ? s.theme.accent : outlineColour(s.theme);
  ctx.lineWidth = selected ? 5 : 2.4;
  ctx.stroke();
  ctx.fillStyle = rgbCss(part.colour);
  ctx.fill();
  ctx.restore();
}

/** Pupils: a dark disc inside each eye ellipse. */
function drawPupils(
  ctx: CanvasRenderingContext2D,
  s: RenderState,
  body: ProjectedBody,
  scene: ScenePart,
  alpha: number,
): void {
  const pupil = scene.params.pupilColour;
  if (!pupil) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = rgbCss(pupil);
  for (const ring of body.rings) {
    let cx = 0;
    let cy = 0;
    for (const p of ring) {
      cx += p[0];
      cy += p[1];
    }
    cx /= Math.max(1, ring.length);
    cy /= Math.max(1, ring.length);
    ctx.beginPath();
    ring.forEach((p, i) => {
      const [x, y] = worldToScreen(s.camera, cx + (p[0] - cx) * 0.52, cy + (p[1] - cy) * 0.52);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawCutOutBody(
  ctx: CanvasRenderingContext2D,
  s: RenderState,
  body: ProjectedBody,
  selected: boolean,
  alpha: number,
): void {
  const cam = s.camera;
  ctx.save();
  ctx.globalAlpha = alpha;
  tracePieces(ctx, cam, body.pieces);
  ctx.fillStyle = s.theme.cutoutSoft;
  ctx.fill();

  // Diagonal negative hatch, clipped to the cut-out silhouette.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = s.theme.cutout;
  ctx.globalAlpha = alpha * 0.4;
  ctx.lineWidth = 1;
  const spacing = 7;
  const reach = cam.width + cam.height;
  ctx.beginPath();
  for (let d = -cam.height; d < reach; d += spacing) {
    ctx.moveTo(d, 0);
    ctx.lineTo(d + cam.height, cam.height);
  }
  ctx.stroke();
  ctx.restore();

  // Dashed coral outline.
  ctx.globalAlpha = alpha;
  ctx.setLineDash([7, 5]);
  ctx.lineJoin = 'round';
  ctx.lineWidth = selected ? 3 : 2;
  ctx.strokeStyle = s.theme.cutout;
  traceOutline(ctx, cam, body.outline);
  ctx.stroke();
  ctx.restore();
}

function drawParts(ctx: CanvasRenderingContext2D, s: RenderState): void {
  for (const scene of s.scene) {
    const doc = s.docParts.get(scene.id);
    if (!doc) continue;
    const projected = projectPartTo2D(scene, s.view, getMeshGeometryRegistry());
    const selected = scene.id === s.selectedId;
    const cut = scene.operation === 'subtract';
    projected.bodies.forEach((body, i) => {
      const alpha = i === 0 ? (doc.locked ? 0.82 : 1) : 0.5; // live Mirror X twin
      if (cut) drawCutOutBody(ctx, s, body, selected, alpha);
      else {
        drawClayBody(ctx, s, body, doc, selected, alpha, i === 1);
        if (scene.shape === 'eyes') drawPupils(ctx, s, body, scene, i === 1 ? 0.5 : alpha);
      }
    });
  }
}

function drawDraft(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const d = s.draft;
  if (!d || d.points.length === 0) return;
  const cam = s.camera;
  const screen = d.points.map((p) => worldToScreen(cam, p[0], p[1]));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (d.kind === 'draw') {
    const first = d.points[0];
    if (first) {
      const [sx, sy] = worldToScreen(cam, first[0], first[1]);
      ctx.beginPath();
      ctx.arc(sx, sy, AUTO_CLOSE_MM * cam.zoom, 0, Math.PI * 2);
      if (d.nearClose) {
        ctx.fillStyle = s.theme.accentSoft;
        ctx.fill();
      }
      ctx.setLineDash(d.nearClose ? [] : [4, 5]);
      ctx.strokeStyle = s.theme.accent;
      ctx.globalAlpha = d.nearClose ? 0.9 : 0.4;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    // Pressure-shaped ink
    ctx.strokeStyle = s.theme.accent;
    for (let i = 1; i < screen.length; i++) {
      const a = screen[i - 1];
      const b = screen[i];
      if (!a || !b) continue;
      const p = d.pressure[i] ?? 0.5;
      ctx.lineWidth = 2 + p * 3.5;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    if (d.nearClose && first) {
      const last = screen[screen.length - 1];
      const [sx, sy] = worldToScreen(cam, first[0], first[1]);
      if (last) {
        ctx.setLineDash([3, 5]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(last[0], last[1]);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }
    }
  } else {
    // Limb preview: a tapered tube of round-capped segments.
    const radii = limbPointRadii(
      d.points.map((p): [number, number, number] => [p[0], p[1], 0]),
      d.limbStartMm / 2,
      d.limbEndMm / 2,
    );
    ctx.strokeStyle = s.theme.accentSoft;
    for (let i = 1; i < screen.length; i++) {
      const a = screen[i - 1];
      const b = screen[i];
      if (!a || !b) continue;
      const r = ((radii[i] ?? 1) + (radii[i - 1] ?? 1)) / 2;
      ctx.lineWidth = Math.max(3, r * 2 * cam.zoom);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.strokeStyle = s.theme.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    screen.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.stroke();
  }
  ctx.restore();
}

function drawHover(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const hv = s.hover;
  if (!hv) return;
  ctx.save();
  ctx.strokeStyle = s.theme.accent;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(hv.x, hv.y, 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = s.theme.accent;
  ctx.beginPath();
  ctx.arc(hv.x, hv.y, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawEmptyHint(ctx: CanvasRenderingContext2D, s: RenderState): void {
  if (s.scene.length > 0 || s.draft) return;
  const cam = s.camera;
  const cx = cam.insets.left + (cam.width - cam.insets.left - cam.insets.right) / 2;
  const cy = cam.insets.top + (cam.height - cam.insets.top - cam.insets.bottom) / 2;
  ctx.save();
  ctx.setLineDash([5, 6]);
  ctx.strokeStyle = s.theme.hairlineRaised;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy - 18, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = s.theme.text;
  ctx.font = '500 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.fillText('Sketch a shape', cx, cy + 62);
  ctx.fillStyle = s.theme.textSecondary;
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.fillText(`${s.view === 'front' ? 'Front' : 'Side'} view · 100 mm plate`, cx, cy + 82);
  ctx.restore();
}

/** Paints one complete frame. The context must already be scaled by the DPR. */
export function drawSketch(ctx: CanvasRenderingContext2D, s: RenderState): void {
  drawGround(ctx, s);
  drawParts(ctx, s);
  drawDraft(ctx, s);
  drawHandles(ctx, s);
  drawHover(ctx, s);
  drawEmptyHint(ctx, s);
}
