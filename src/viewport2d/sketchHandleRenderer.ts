// Draws the selected part's transform / reshape / smile handles.

import { getMeshGeometryRegistry } from '../assets/assetStore';
import { projectPartTo2D } from '../core/projection/project2d';
import type { Vec2 } from '../core/geometry/transforms';
import type { RenderState } from './sketchRenderer';
import type { HandleDesc } from './sketchHandles';
import { worldToScreen } from './sketchCamera';

function ring(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string,
  stroke: string,
  lineWidth: number = 2,
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function arrows(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  vertical: boolean,
  stroke: string,
): void {
  const a = 3.2;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (vertical) {
    ctx.moveTo(x, y - a);
    ctx.lineTo(x, y + a);
    ctx.moveTo(x - 2, y - a + 2);
    ctx.lineTo(x, y - a);
    ctx.lineTo(x + 2, y - a + 2);
    ctx.moveTo(x - 2, y + a - 2);
    ctx.lineTo(x, y + a);
    ctx.lineTo(x + 2, y + a - 2);
  } else {
    ctx.moveTo(x - a, y);
    ctx.lineTo(x + a, y);
    ctx.moveTo(x - a + 2, y - 2);
    ctx.lineTo(x - a, y);
    ctx.lineTo(x - a + 2, y + 2);
    ctx.moveTo(x + a - 2, y - 2);
    ctx.lineTo(x + a, y);
    ctx.lineTo(x + a - 2, y + 2);
  }
  ctx.stroke();
}

function drawOne(ctx: CanvasRenderingContext2D, s: RenderState, h: HandleDesc): void {
  const [x, y] = worldToScreen(s.camera, h.u, h.v);
  const t = s.theme;
  const active = s.activeHandle !== null && s.activeHandle.kind === h.kind && s.activeHandle.index === h.index;
  const fill = active ? t.accent : t.handleFill;
  const glyph = active ? t.accentText : t.accent;

  switch (h.kind) {
    case 'corner':
      ring(ctx, x, y, h.radiusPx - 1, fill, t.accent);
      break;
    case 'rotate':
      ring(ctx, x, y, h.radiusPx, fill, t.accent);
      ctx.strokeStyle = glyph;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 3.6, -Math.PI * 0.15, Math.PI * 1.35);
      ctx.stroke();
      break;
    case 'frontThickness':
    case 'backThickness':
    case 'zOffset':
      ring(ctx, x, y, h.radiusPx + 1, fill, t.accent);
      arrows(ctx, x, y, false, glyph);
      break;
    case 'frontTaper':
    case 'backTaper':
      ring(ctx, x, y, h.radiusPx + 1, fill, t.accent);
      arrows(ctx, x, y, true, glyph);
      break;
    case 'vertex': {
      const selected = s.selectedVertex === h.index;
      const arming = active && s.removeArmed;
      ring(
        ctx,
        x,
        y,
        selected || active ? h.radiusPx - 0.5 : h.radiusPx - 1.5,
        arming ? t.cutout : selected || active ? t.accent : t.handleFill,
        arming ? t.cutout : t.accent,
        2,
      );
      break;
    }
    case 'edgeMid':
      ctx.globalAlpha = 0.75;
      ring(ctx, x, y, h.radiusPx - 1, t.handleFill, t.accent, 1.5);
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x - 2, y);
      ctx.lineTo(x + 2, y);
      ctx.moveTo(x, y - 2);
      ctx.lineTo(x, y + 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    case 'smileStart':
    case 'smileEnd':
      ring(ctx, x, y, h.radiusPx, fill, t.accent);
      break;
    case 'smileControl':
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = fill;
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-6, -6, 12, 12, 3);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      break;
  }
}

/** Handles for the selected part. Reshape vertices / midpoints and smile guides are included. */
export function drawHandles(ctx: CanvasRenderingContext2D, s: RenderState): void {
  if (s.selectedId === null || s.handles.length === 0) return;
  const scene = s.scene.find((p) => p.id === s.selectedId);
  const doc = s.docParts.get(s.selectedId);
  if (!scene || !doc || doc.locked) return;
  const cam = s.camera;
  ctx.save();

  // Oriented selection frame + rotation stem (aligned to the part's true 3D orientation).
  const hasCorners = s.handles.some((h) => h.kind === 'corner');
  if (hasCorners) {
    const hs = projectPartTo2D(scene, s.view, getMeshGeometryRegistry()).handles;
    const pts: Vec2[] = hs.corners.map((c) => worldToScreen(cam, c[0], c[1]));
    ctx.strokeStyle = s.theme.accent;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    const ul = pts[3];
    const ur = pts[2];
    const knob = worldToScreen(cam, hs.rotation[0], hs.rotation[1]);
    if (ul && ur) {
      ctx.beginPath();
      ctx.moveTo((ul[0] + ur[0]) / 2, (ul[1] + ur[1]) / 2);
      ctx.lineTo(knob[0], knob[1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Smile guide polyline start → bend → end
  const smileHandles = s.handles.filter((h) => h.kind.startsWith('smile'));
  if (smileHandles.length === 3) {
    const order = ['smileStart', 'smileControl', 'smileEnd'];
    const pts = order
      .map((k) => smileHandles.find((h) => h.kind === k))
      .filter((h): h is HandleDesc => h !== undefined)
      .map((h) => worldToScreen(cam, h.u, h.v));
    ctx.strokeStyle = s.theme.accent;
    ctx.globalAlpha = 0.5;
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Draw midpoints first so vertex handles sit on top.
  for (const h of s.handles) if (h.kind === 'edgeMid') drawOne(ctx, s, h);
  for (const h of s.handles) if (h.kind !== 'edgeMid') drawOne(ctx, s, h);
  ctx.restore();
}
