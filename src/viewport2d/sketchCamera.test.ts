import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clearCentre,
  clearRect,
  createCamera,
  fitPlate,
  gridStepMm,
  panByScreen,
  pinchPan,
  screenToWorld,
  withViewport,
  worldToScreen,
  zoomAbout,
} from './sketchCamera';

const cam = withViewport(createCamera(), 1000, 700, { top: 80, right: 40, left: 120, bottom: 0 });

describe('sketch camera', () => {
  it('maps world mm (Y up) to screen px (Y down) and back', () => {
    const c = fitPlate(cam);
    const [sx, sy] = worldToScreen(c, 12.5, 33);
    const [u, v] = screenToWorld(c, sx, sy);
    expect(u).toBeCloseTo(12.5, 9);
    expect(v).toBeCloseTo(33, 9);
    // +Y is up on screen, +X is right
    const [x0, y0] = worldToScreen(c, 0, 0);
    const [x1, y1] = worldToScreen(c, 10, 10);
    expect(x1).toBeGreaterThan(x0);
    expect(y1).toBeLessThan(y0);
  });

  it('fitPlate centres the 100 mm plate in the CLEAR area, not the pane', () => {
    const c = fitPlate(cam);
    const [cx, cy] = clearCentre(c);
    const [px, py] = worldToScreen(c, 0, 50);
    expect(px).toBeCloseTo(cx, 6);
    // plate (and a little floor headroom) sits inside the clear rectangle
    const r = clearRect(c);
    const [l, bot] = worldToScreen(c, -50, 0);
    const [rr, top] = worldToScreen(c, 50, 100);
    expect(l).toBeGreaterThan(r.x);
    expect(rr).toBeLessThan(r.x + r.w);
    expect(top).toBeGreaterThan(r.y);
    expect(bot).toBeLessThan(r.y + r.h);
    expect(Math.abs(py - cy)).toBeLessThan(r.h * 0.1);
    // the clear centre is NOT the pane centre
    expect(cx).not.toBeCloseTo(500, 0);
  });

  it('fit adapts to a bottom inset (compact sheet open)', () => {
    const open = fitPlate(withViewport(cam, 1000, 700, { ...cam.insets, bottom: 300 }));
    const closed = fitPlate(cam);
    expect(open.zoom).toBeLessThan(closed.zoom);
    const [, floor] = worldToScreen(open, 0, 0);
    expect(floor).toBeLessThan(700 - 300);
  });

  it('zoomAbout keeps the world point under the pointer fixed and clamps', () => {
    const c = fitPlate(cam);
    const [ax, ay] = [420, 300];
    const before = screenToWorld(c, ax, ay);
    const z = zoomAbout(c, ax, ay, 1.8);
    const after = screenToWorld(z, ax, ay);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
    expect(z.zoom).toBeCloseTo(c.zoom * 1.8, 9);
    expect(zoomAbout(c, ax, ay, 1e6).zoom).toBe(MAX_ZOOM);
    expect(zoomAbout(c, ax, ay, 1e-6).zoom).toBe(MIN_ZOOM);
  });

  it('panByScreen moves content with the finger', () => {
    const c = fitPlate(cam);
    const [x0, y0] = worldToScreen(c, 10, 20);
    const p = panByScreen(c, 30, -12);
    const [x1, y1] = worldToScreen(p, 10, 20);
    expect(x1 - x0).toBeCloseTo(30, 9);
    expect(y1 - y0).toBeCloseTo(-12, 9);
  });

  it('pinchPan zooms about the gesture centroid while following it', () => {
    const c = fitPlate(cam);
    const start: [number, number] = [400, 300];
    const world = screenToWorld(c, start[0], start[1]);
    const moved: [number, number] = [430, 290];
    const p = pinchPan(c, start, moved, 2);
    const [sx, sy] = worldToScreen(p, world[0], world[1]);
    expect(sx).toBeCloseTo(moved[0], 6);
    expect(sy).toBeCloseTo(moved[1], 6);
    expect(p.zoom).toBeCloseTo(c.zoom * 2, 9);
  });

  it('grid step stays readable at every zoom', () => {
    for (const z of [1.2, 3, 6, 12, 40, 64]) {
      expect(gridStepMm(z) * z).toBeGreaterThanOrEqual(18);
    }
    expect(gridStepMm(40)).toBe(1);
    expect(gridStepMm(2)).toBe(10);
  });
});
