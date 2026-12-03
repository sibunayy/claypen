import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterDocument, getPart } from '../core/document/document';
import type { Vec3 } from '../core/geometry/transforms';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import { PIPE_HUG_FRACTION, PIPE_MAX_KNOTS, PipeInput, selectedEditablePipeId, type PipeHost } from './pipeInput';

const R = 20; // clay sphere radius the fake host raycasts against

interface FakeHost extends PipeHost {
  previews: Array<readonly Vec3[] | null>;
  knotHit: number;
}

/** Client coordinates ARE world X / Y; the clay is a sphere at the origin; open air projects at z = through.z. */
function makeHost(): FakeHost {
  const host: FakeHost = {
    previews: [],
    knotHit: -1,
    surfaceAt: (x, y) => {
      const d2 = x * x + y * y;
      if (d2 >= R * R) return null;
      const z = Math.sqrt(R * R - d2);
      return { point: [x, y, z], normal: [x / R, y / R, z / R] };
    },
    planePoint: (x, y, through) => [x, y, through[2]],
    orbitTarget: () => [0, 0, 0],
    showPreview: (points) => {
      host.previews.push(points ? points.map((p): Vec3 => [p[0], p[1], p[2]]) : null);
    },
    localToWorld: (id, p) => {
      const part = getPart(useDocumentStore.getState().history.present, id);
      if (!part) return null;
      const t = part.transform.position;
      return [p[0] + t[0], p[1] + t[1], p[2] + t[2]];
    },
    worldToLocal: (id, p) => {
      const part = getPart(useDocumentStore.getState().history.present, id);
      if (!part) return null;
      const t = part.transform.position;
      return [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
    },
    hitKnot: () => host.knotHit,
    invalidate: () => undefined,
  };
  return host;
}

const store = () => useDocumentStore.getState();

beforeEach(() => {
  store().resetDocument(createStarterDocument());
  useUIStore.setState({ pipeRadius: 5, pipeEndRadius: 3, sculptMirrorX: true, activeTool3D: 'pipe' });
});

function stroke(input: PipeInput, pts: ReadonlyArray<readonly [number, number]>): string | null {
  expect(input.beginDraw(pts[0]![0], pts[0]![1])).toBe(true);
  for (const p of pts.slice(1)) input.moveDraw(p[0], p[1]);
  return input.endDraw(true);
}

const arc = (n: number): Array<[number, number]> =>
  Array.from({ length: n + 1 }, (_, i): [number, number] => {
    const t = i / n;
    return [-14 + 28 * t, 6 * Math.sin(t * Math.PI)];
  });

describe('PipeInput drawing', () => {
  it('draws ONE undoable pipe part: simplified knots, re-centred, mirrored, hugging the clay', () => {
    const host = makeHost();
    const input = new PipeInput(host);
    const id = stroke(input, arc(60));
    expect(id).toBe('pipe-1');

    const doc = store().history.present;
    const part = getPart(doc, id!)!;
    expect(part.shape).toBe('pipe');
    expect(part.mirrorX).toBe(true);
    expect(part.name).toBe('Pipe');
    expect(part.params.pipeRadius).toBe(5);
    expect(part.params.pipeEndRadius).toBe(3);
    const pts = part.params.pipePoints!;
    expect(pts.length).toBeGreaterThanOrEqual(2);
    expect(pts.length).toBeLessThanOrEqual(PIPE_MAX_KNOTS);
    expect(pts.length).toBeLessThan(30); // a 60-sample freehand arc collapses to a few knots

    // Local points are centred on the part's position (bounds centre).
    const lo = [0, 1, 2].map((a) => Math.min(...pts.map((p) => p[a]!)));
    const hi = [0, 1, 2].map((a) => Math.max(...pts.map((p) => p[a]!)));
    for (let a = 0; a < 3; a++) expect((lo[a]! + hi[a]!) / 2).toBeCloseTo(0, 6);

    // Every knot sits `radius * 0.35` off the sphere (it hugs the clay).
    for (const p of pts) {
      const w: Vec3 = [p[0] + part.transform.position[0], p[1] + part.transform.position[1], p[2] + part.transform.position[2]];
      expect(Math.hypot(w[0], w[1], w[2])).toBeCloseTo(R + 5 * PIPE_HUG_FRACTION, 4);
    }

    expect(store().history.past).toHaveLength(1);
    expect(store().history.past[0]?.label).toBe('Draw Pipe');
    expect(store().selectedPartId).toBe(id); // selected so its knot handles appear at once
    expect(selectedEditablePipeId()).toBe(id);
    expect(host.previews.some((p) => p && p.length >= 2)).toBe(true); // live preview ran
    expect(host.previews[host.previews.length - 1]).toBeNull(); // and was cleared

    store().undo();
    expect(getPart(store().history.present, id!)).toBeUndefined();
  });

  it('open air projects onto the camera plane through the last valid knot', () => {
    const host = makeHost();
    const input = new PipeInput(host);
    // Start on the clay (z ≈ 20 + lift), then leave it: the plane keeps z.
    const id = stroke(input, [
      [0, 0],
      [8, 0],
      [16, 0],
      [30, 0],
      [44, 0],
    ])!;
    const part = getPart(store().history.present, id)!;
    const zs = part.params.pipePoints!.map((p) => p[2] + part.transform.position[2]);
    const lastZ = zs[zs.length - 1]!;
    const hitZ = Math.sqrt(R * R - 16 * 16);
    expect(lastZ).toBeGreaterThan(hitZ - 0.5); // never snaps back to the origin plane
    expect(Math.abs(part.params.pipePoints![part.params.pipePoints!.length - 1]![0]! - part.params.pipePoints![0]![0]!)).toBeGreaterThan(35);
  });

  it('a tiny stroke or a cancelled stroke adds nothing and leaves no preview', () => {
    const host = makeHost();
    const input = new PipeInput(host);
    expect(stroke(input, [[0, 0], [1, 0.5]])).toBeNull();
    expect(input.beginDraw(0, 0)).toBe(true);
    input.moveDraw(20, 4);
    input.moveDraw(30, 8);
    input.cancel();
    expect(input.isDrawing).toBe(false);
    expect(store().history.present.parts).toHaveLength(4);
    expect(store().history.past).toHaveLength(0);
    expect(host.previews[host.previews.length - 1]).toBeNull();
  });

  it('uses Mirror X off and the current radius settings', () => {
    useUIStore.setState({ sculptMirrorX: false, pipeRadius: 9, pipeEndRadius: 2 });
    const input = new PipeInput(makeHost());
    const id = stroke(input, arc(30))!;
    const part = getPart(store().history.present, id)!;
    expect(part.mirrorX).toBe(false);
    expect(part.params.pipeRadius).toBe(9);
    expect(part.params.pipeEndRadius).toBe(2);
  });
});

describe('PipeInput knot drag', () => {
  function drawn(host: FakeHost): { input: PipeInput; id: string } {
    const input = new PipeInput(host);
    const id = stroke(input, arc(40))!;
    return { input, id };
  }

  it('moves a knot live and commits ONE undo step on release', () => {
    const host = makeHost();
    const { input, id } = drawn(host);
    const base = getPart(store().history.present, id)!;
    const before = base.params.pipePoints!.map((p) => [...p]);
    const pastBefore = store().history.past.length;

    host.knotHit = 1;
    // Press exactly on knot 1 (client = world X / Y), then drag 10 mm right and up.
    const knotWorld = host.localToWorld(id, base.params.pipePoints![1] as Vec3)!;
    expect(input.beginKnot(knotWorld[0], knotWorld[1])).toBe(true);
    expect(input.isDraggingKnot).toBe(true);
    input.moveKnot(knotWorld[0] + 4, knotWorld[1] + 3);
    input.moveKnot(knotWorld[0] + 10, knotWorld[1] + 6);
    const live = getPart(store().history.present, id)!.params.pipePoints!;
    expect(live[1]![0]).toBeCloseTo(before[1]![0]! + 10, 6);
    expect(live[1]![1]).toBeCloseTo(before[1]![1]! + 6, 6);
    expect(live[0]).toEqual(before[0]); // other knots untouched
    expect(store().history.past).toHaveLength(pastBefore); // nothing committed mid-drag

    input.endKnot(true);
    expect(store().history.past).toHaveLength(pastBefore + 1);
    expect(store().history.past[store().history.past.length - 1]?.label).toBe('Move Pipe Point');
    store().undo();
    expect(getPart(store().history.present, id)!.params.pipePoints).toEqual(base.params.pipePoints);
  });

  it('a missed handle starts no drag; cancel rolls the live edit back', () => {
    const host = makeHost();
    const { input, id } = drawn(host);
    host.knotHit = -1;
    expect(input.beginKnot(0, 0)).toBe(false);

    const base = getPart(store().history.present, id)!.params.pipePoints!.map((p) => [...p]);
    host.knotHit = 0;
    const w = host.localToWorld(id, getPart(store().history.present, id)!.params.pipePoints![0] as Vec3)!;
    expect(input.beginKnot(w[0], w[1])).toBe(true);
    input.moveKnot(w[0] + 12, w[1] + 12);
    input.cancel();
    expect(input.isDraggingKnot).toBe(false);
    expect(getPart(store().history.present, id)!.params.pipePoints).toEqual(base);
  });

  it('never grabs knots of a locked pipe or a non-pipe selection', () => {
    const host = makeHost();
    const { input, id } = drawn(host);
    host.knotHit = 0;
    store().toggleLocked(id);
    expect(selectedEditablePipeId()).toBeNull();
    expect(input.beginKnot(0, 0)).toBe(false);
    store().toggleLocked(id);
    store().selectPart('parcel-body');
    expect(input.beginKnot(0, 0)).toBe(false);
  });
});
