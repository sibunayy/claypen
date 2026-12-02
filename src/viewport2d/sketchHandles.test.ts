import { describe, expect, it } from 'vitest';
import { updatePart, addPart, createEmptyDocument } from '../core/document/document';
import { createFreehandPart, createShapePart, createSmilePart } from '../core/document/factories';
import { documentToSceneParts } from '../core/document/toSceneParts';
import type { DocumentPart } from '../core/document/types';
import type { Vec2 } from '../core/geometry/transforms';
import { projectPart, type ProjectionView } from '../core/projection/project2d';
import type { ScenePart } from '../core/sdf/types';
import {
  applyHandleDrag,
  buildHandles,
  hitTestHandles,
  movePatch,
  snapAngle,
  type HandleDesc,
} from './sketchHandles';

function scene(part: DocumentPart): ScenePart {
  const s = documentToSceneParts(addPart(createEmptyDocument(), part))[0];
  if (!s) throw new Error('no scene part');
  return s;
}

function handle(p: ScenePart, view: ProjectionView, kind: HandleDesc['kind'], index = 0): HandleDesc {
  const h = buildHandles(p, projectPart(p, view), view, 'select').find((x) => x.kind === kind && x.index === index);
  if (!h) throw new Error(`missing handle ${kind}:${index}`);
  return h;
}

function drag(p: ScenePart, view: ProjectionView, h: HandleDesc, to: Vec2, extra: object = {}): ScenePart {
  const patch = applyHandleDrag({
    handle: h,
    part: p,
    projected: projectPart(p, view),
    view,
    start: [h.u, h.v],
    pointer: to,
    falloff: 3,
    ...extra,
  });
  if (!patch) throw new Error('no patch');
  return { ...p, ...patch } as ScenePart;
}

const box = createShapePart('roundedBox', { id: 'box', position: [10, 30, 4], colour: [0.5, 0.5, 0.5] }, { size: 20 });

describe('handles: corner scaling', () => {
  it('scales uniformly about the opposite corner (axis-aligned)', () => {
    const p = scene(box);
    const before = projectPart(p, 'front').handles.corners;
    const upperRight = handle(p, 'front', 'corner', 2);
    const to: Vec2 = [
      before[0][0] + (before[2][0] - before[0][0]) * 1.5,
      before[0][1] + (before[2][1] - before[0][1]) * 1.5,
    ];
    const next = drag(p, 'front', upperRight, to);
    expect(next.transform.scale[0]).toBeCloseTo(p.transform.scale[0] * 1.5, 6);
    expect(next.transform.scale[1]).toBeCloseTo(p.transform.scale[1] * 1.5, 6);
    expect(next.transform.scale[2]).toBe(p.transform.scale[2]); // depth untouched in Front view
    const after = projectPart(next, 'front').handles.corners;
    // The anchor (lower-left) stays put; the dragged corner lands under the pointer.
    expect(after[0][0]).toBeCloseTo(before[0][0], 4);
    expect(after[0][1]).toBeCloseTo(before[0][1], 4);
    expect(after[2][0]).toBeCloseTo(to[0], 3);
    expect(after[2][1]).toBeCloseTo(to[1], 3);
  });

  it('keeps working when the part is rotated: handles stay aligned to the part', () => {
    const rotated = { ...box, transform: { ...box.transform, rotation: [0, 0, Math.PI / 6] as const } } as DocumentPart;
    const p = scene(rotated);
    const c = projectPart(p, 'front').handles.corners;
    const grab = handle(p, 'front', 'corner', 1); // lower-right in the part's frame
    const anchor = c[3]; // opposite: upper-left
    const pull: Vec2 = [anchor[0] + (grab.u - anchor[0]) * 0.5, anchor[1] + (grab.v - anchor[1]) * 0.5];
    const next = drag(p, 'front', grab, pull);
    expect(next.transform.scale[0]).toBeCloseTo(p.transform.scale[0] * 0.5, 5);
    const after = projectPart(next, 'front').handles.corners;
    expect(after[3][0]).toBeCloseTo(anchor[0], 3);
    expect(after[3][1]).toBeCloseTo(anchor[1], 3);
    // still tilted 30° after resizing
    const angle = Math.atan2(after[1][1] - after[0][1], after[1][0] - after[0][0]);
    expect(angle).toBeCloseTo(Math.PI / 6, 4);
  });

  it('never collapses or explodes the scale', () => {
    const p = scene(box);
    const h = handle(p, 'front', 'corner', 2);
    const tiny = drag(p, 'front', h, [h.u - 500, h.v - 500]);
    expect(tiny.transform.scale[0]).toBeGreaterThanOrEqual(0.05);
    const huge = drag(p, 'front', h, [h.u + 5000, h.v + 5000]);
    expect(huge.transform.scale[0]).toBeLessThanOrEqual(p.transform.scale[0] * 30 + 1e-6);
  });
});

describe('handles: rotate, move, side profile', () => {
  it('rotate knob turns the part about the view axis and snaps near 15° steps', () => {
    const p = scene(box);
    const knob = handle(p, 'front', 'rotate');
    const pos = p.transform.position;
    const radius = Math.hypot(knob.u - pos[0], knob.v - pos[1]);
    const a0 = Math.atan2(knob.v - pos[1], knob.u - pos[0]);
    const next = drag(p, 'front', knob, [pos[0] + Math.cos(a0 + Math.PI / 2) * radius, pos[1] + Math.sin(a0 + Math.PI / 2) * radius]);
    expect(next.transform.rotation[2]).toBeCloseTo(Math.PI / 2, 6);
    expect(snapAngle(0.2618 + 0.01)).toBeCloseTo(Math.PI / 12, 6);
    expect(snapAngle(0.2618 + 0.1)).toBeCloseTo(0.3618, 6);
    // Side view rotates about X (clockwise in the Z-Y plane)
    const ps = scene(box);
    const sk = handle(ps, 'side', 'rotate');
    const sp: Vec2 = [ps.transform.position[2], ps.transform.position[1]];
    const sa = Math.atan2(sk.v - sp[1], sk.u - sp[0]);
    const turned = drag(ps, 'side', sk, [sp[0] + Math.cos(sa + Math.PI / 4) * radius, sp[1] + Math.sin(sa + Math.PI / 4) * radius]);
    expect(turned.transform.rotation[0]).toBeCloseTo(-Math.PI / 4, 6);
  });

  it('body drags move X/Y in Front, Z/Y in Side, and flip X for the mirror twin', () => {
    const p = scene(box);
    expect(movePatch(p, 'front', [0, 0], [5, 7], 0).transform?.position).toEqual([15, 37, 4]);
    expect(movePatch(p, 'front', [0, 0], [5, 7], 1).transform?.position).toEqual([5, 37, 4]);
    expect(movePatch(p, 'side', [0, 0], [5, 7], 0).transform?.position).toEqual([10, 37, 9]);
  });

  it('thickness handles change front / back thickness along the part\'s own Z axis', () => {
    const p = scene(box);
    const front = handle(p, 'side', 'frontThickness');
    const f = drag(p, 'side', front, [front.u + 4, front.v]);
    expect(f.params.frontThickness).toBeCloseTo((p.params.halfThickness ?? 0) + 4, 6);
    const back = handle(p, 'side', 'backThickness');
    const b = drag(p, 'side', back, [back.u - 3, back.v]);
    expect(b.params.backThickness).toBeCloseTo((p.params.halfThickness ?? 0) + 3, 6);
    // and the projected side silhouette really grows
    const grown = projectPart(f, 'side').bounds.maxU - projectPart(p, 'side').bounds.maxU;
    expect(grown).toBeCloseTo(4, 1);
  });

  it('Z-offset slides the part in depth; taper handles set tapers from pointer height', () => {
    const p = scene(box);
    const z = handle(p, 'side', 'zOffset');
    expect(drag(p, 'side', z, [z.u + 6, z.v]).transform.position[2]).toBeCloseTo(10, 6);

    const tf = handle(p, 'side', 'frontTaper');
    const half = tf.v - p.transform.position[1];
    const down = drag(p, 'side', tf, [tf.u, p.transform.position[1] + half * 0.6]);
    expect(down.params.frontTaper).toBeCloseTo(0.4, 2);
    const flare = drag(p, 'side', tf, [tf.u, p.transform.position[1] + half * 1.3]);
    expect(flare.params.frontTaper).toBeCloseTo(-0.3, 2);
    const extreme = drag(p, 'side', tf, [tf.u, p.transform.position[1]]);
    expect(extreme.params.frontTaper).toBeCloseTo(0.5, 6);
  });
});

describe('handles: reshape vertices and smile', () => {
  const blob = createFreehandPart(
    Array.from({ length: 24 }, (_, i): Vec2 => [Math.cos((i / 24) * Math.PI * 2) * 15, Math.sin((i / 24) * Math.PI * 2) * 15]),
    { id: 'blob', position: [5, 40, 0] },
  );

  it('offers vertex + midpoint handles only for freehand parts in Front view', () => {
    const p = scene(blob);
    const hs = buildHandles(p, projectPart(p, 'front'), 'front', 'reshape');
    expect(hs.filter((h) => h.kind === 'vertex')).toHaveLength(24);
    expect(hs.filter((h) => h.kind === 'edgeMid')).toHaveLength(24);
    expect(buildHandles(p, projectPart(p, 'side'), 'side', 'reshape')).toHaveLength(0);
    const star = scene(createShapePart('star', { id: 's' }));
    expect(buildHandles(star, projectPart(star, 'front'), 'front', 'reshape')).toHaveLength(0);
  });

  it('dragging a vertex pulls its neighbours with a smooth falloff', () => {
    const p = scene(blob);
    const v = buildHandles(p, projectPart(p, 'front'), 'front', 'reshape').find((h) => h.kind === 'vertex' && h.index === 0);
    expect(v).toBeDefined();
    if (!v) return;
    const next = drag(p, 'front', v, [v.u + 6, v.v + 2]);
    const a = p.params.contour ?? [];
    const b = next.params.contour ?? [];
    const dist = (i: number): number => Math.hypot((b[i]?.[0] ?? 0) - (a[i]?.[0] ?? 0), (b[i]?.[1] ?? 0) - (a[i]?.[1] ?? 0));
    expect(dist(0)).toBeCloseTo(Math.hypot(6, 2), 6);
    expect(dist(1)).toBeGreaterThan(0);
    expect(dist(1)).toBeLessThan(dist(0));
    expect(dist(2)).toBeLessThan(dist(1));
    expect(dist(4)).toBe(0);
    expect(dist(23)).toBeGreaterThan(0); // wraps around the ring
    expect(dist(12)).toBe(0);
  });

  it('smile handles move the arc points and re-hug the surface', () => {
    const smile = scene(createSmilePart({ id: 'smile', smileStart: [-9, 0, 5], smileControl: [0, -7, 5], smileEnd: [9, 0, 5] }));
    const hs = buildHandles(smile, projectPart(smile, 'front'), 'front', 'select');
    expect(hs.map((h) => h.kind).sort()).toEqual(['smileControl', 'smileEnd', 'smileStart']);
    const end = hs.find((h) => h.kind === 'smileEnd');
    if (!end) throw new Error('no end handle');
    const next = drag(smile, 'front', end, [14, 2], { surfaceZ: () => 11.5 });
    expect(next.params.smileEnd).toEqual([14, 2, 11.5]);
    expect(next.params.smileStart).toBe(smile.params.smileStart); // untouched points keep identity
  });
});

describe('handle hit testing', () => {
  it('picks the nearest handle inside its radius plus touch slop', () => {
    const hs: HandleDesc[] = [
      { kind: 'corner', index: 0, u: 0, v: 0, radiusPx: 8 },
      { kind: 'corner', index: 1, u: 2, v: 0, radiusPx: 8 },
    ];
    expect(hitTestHandles(hs, 0.2, 0, 6, 0)?.index).toBe(0);
    expect(hitTestHandles(hs, 1.8, 0, 6, 0)?.index).toBe(1);
    expect(hitTestHandles(hs, 1, 5, 6, 0)).toBeNull();
    expect(hitTestHandles(hs, 0, 4, 6, 16)?.kind).toBe('corner'); // finger slop
  });

  it('every patch keeps untouched nested records (structural sharing)', () => {
    const doc = addPart(createEmptyDocument(), box);
    const p = scene(box);
    const next = updatePart(doc, 'box', movePatch(p, 'front', [0, 0], [3, 3], 0));
    expect(next.parts[0]?.params).toBe(doc.parts[0]?.params);
    expect(next.parts[0]?.colour).toBe(doc.parts[0]?.colour);
  });
});
