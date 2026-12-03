import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMemoryForTests } from '../assets/assetStore';
import { createEmptyDocument, getPart } from '../core/document/document';
import { createFreehandPart } from '../core/document/factories';
import type { Vec2 } from '../core/geometry/transforms';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore, type Tool2DId } from '../store/uiStore';
import { createCamera, worldToScreen } from './sketchCamera';
import { InteractionEngine, type EngineHost, type PointerSample } from './sketchInteractions';

const BLOB_ID = 'blob';
let nextPointer = 1;

function sample(x: number, y: number, t = 0): PointerSample {
  return { id: nextPointer, x, y, kind: 'touch', pressure: 0.5, clientX: x, clientY: y, t };
}

function setup(tool: Tool2DId) {
  clearMemoryForTests();
  const doc = createEmptyDocument();
  useDocumentStore.getState().resetDocument(doc);
  const blob = createFreehandPart(
    Array.from({ length: 24 }, (_, i): Vec2 => [Math.cos((i / 24) * Math.PI * 2) * 15, Math.sin((i / 24) * Math.PI * 2) * 15]),
    { id: BLOB_ID, position: [5, 40, 0] },
  );
  useDocumentStore.getState().addPart(blob, { label: 'Add blob' });
  useDocumentStore.getState().selectPart(BLOB_ID);
  useUIStore.getState().setActiveTool2d(tool);

  const camera = createCamera();
  const panBy = vi.fn();
  const host: EngineHost = {
    camera: () => camera,
    view: () => 'front',
    tool: () => useUIStore.getState().activeTool2d,
    fingersNavigate: () => false,
    panBy,
    requestDraw: () => undefined,
  };
  return { engine: new InteractionEngine(host), panBy, camera };
}

function drag(engine: InteractionEngine, from: Vec2, to: Vec2): void {
  nextPointer += 1;
  engine.begin(sample(from[0], from[1], 0));
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    engine.move([sample(x, y, i * 16)]);
  }
  engine.end(sample(to[0], to[1], 200));
}

beforeEach(() => {
  // The engine arms a long-press timer on window; the node test env has none.
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Reshape never pans the 2D canvas', () => {
  it('dragging empty canvas in Reshape does not pan, deselect or edit anything', () => {
    const { engine, panBy } = setup('reshape');
    const before = getPart(useDocumentStore.getState().history.present, BLOB_ID);
    drag(engine, [60, 60], [210, 210]);
    drag(engine, [700, 520], [550, 520]);
    expect(panBy).not.toHaveBeenCalled();
    expect(useDocumentStore.getState().selectedPartId).toBe(BLOB_ID);
    expect(getPart(useDocumentStore.getState().history.present, BLOB_ID)).toEqual(before);
  });

  it('dragging empty canvas in Select still pans (only Reshape is locked)', () => {
    const { engine, panBy } = setup('select');
    drag(engine, [60, 60], [210, 210]);
    expect(panBy).toHaveBeenCalled();
  });

  it('a vertex handle drag moves the point smoothly without panning', () => {
    const { engine, panBy, camera } = setup('reshape');
    const handle = engine.currentHandles().find((h) => h.kind === 'vertex' && h.index === 0);
    expect(handle).toBeDefined();
    if (!handle) return;
    const [sx, sy] = worldToScreen(camera, handle.u, handle.v);
    const before = getPart(useDocumentStore.getState().history.present, BLOB_ID)?.params.contour?.[0];
    drag(engine, [sx, sy], [sx + 40, sy - 20]);
    const after = getPart(useDocumentStore.getState().history.present, BLOB_ID)?.params.contour?.[0];
    expect(panBy).not.toHaveBeenCalled();
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    expect(Math.hypot((after?.[0] ?? 0) - (before?.[0] ?? 0), (after?.[1] ?? 0) - (before?.[1] ?? 0))).toBeGreaterThan(2);
  });

  it('a tap that just misses a point keeps the selection; a tap far away deselects', () => {
    const { engine, panBy, camera } = setup('reshape');
    const handle = engine.currentHandles().find((h) => h.kind === 'vertex' && h.index === 0);
    expect(handle).toBeDefined();
    if (!handle) return;
    const [sx, sy] = worldToScreen(camera, handle.u, handle.v);

    // 38 px outside the point (clear of its body, inside the near-miss reach): nothing is lost.
    drag(engine, [sx + 38, sy], [sx + 38, sy]);
    expect(useDocumentStore.getState().selectedPartId).toBe(BLOB_ID);

    drag(engine, [40, 40], [40, 40]);
    expect(useDocumentStore.getState().selectedPartId).toBeNull();
    expect(panBy).not.toHaveBeenCalled();
  });
});
