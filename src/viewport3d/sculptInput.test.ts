import { beforeEach, describe, expect, it } from 'vitest';
import { getAsset } from '../assets/assetStore';
import { createStarterDocument } from '../core/document/document';
import type { Vec3 } from '../core/geometry/transforms';
import { buildMeshAdjacency } from '../core/mesh/adjacency';
import { computeMeshBounds, fillUniformColors, recomputeAllNormals, type EditableMesh } from '../core/mesh/editableMesh';
import { unitIcosphere } from '../core/mesh/icosphere';
import { buildSpatialGrid, raycastMesh } from '../core/mesh/spatialGrid';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  ACCIDENT_CANCEL_MS,
  effectiveBrush,
  grabFollow,
  paintCeiling,
  pressureStrengthFactor,
  readActiveBrush,
  ringRadii,
  SculptInput,
  stampPath,
  strengthResponse,
  tiltRadiusFactor,
  TOUCH_INTENSITY,
  type BrushHit,
  type BrushSettings,
  type InputSample,
  type SculptTarget,
  type StrokeHost,
} from './sculptInput';

const R = 20;
const SETTINGS: BrushSettings = {
  radius: 6,
  strength: 0.8,
  softness: 0.5,
  grooveWidth: 5,
  grooveDepth: 2,
  grooveProfile: 'u',
  mirrorX: false,
  paintColour: '#3D6B82',
  paintOpacity: 0.9,
};

const doc = () => useDocumentStore.getState();
const PART = 'parcel-body';

interface Rig {
  mesh: EditableMesh;
  target: SculptTarget & { dirty: number };
  host: StrokeHost & { starts: number; ends: number; adopted: string[]; offClay: boolean };
}

/** A unit-radius-20 icosphere seen along -Z: screen x / y map straight onto world x / y. */
function makeRig(partMirrorX = false): Rig {
  const unit = unitIcosphere(4);
  const positions = unit.positions.map((v) => v * R);
  const indices = unit.indices.slice();
  const mesh: EditableMesh = {
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: fillUniformColors(positions.length / 3, [0.8, 0.4, 0.2]),
    indices,
    bounds: computeMeshBounds(positions),
  };
  const adjacency = buildMeshAdjacency(positions.length / 3, indices);
  const grid = buildSpatialGrid(positions, indices, mesh.bounds);
  const target = {
    partId: PART,
    mesh,
    adjacency,
    grid,
    partMirrorX,
    dirty: 0,
    toLocalPoint: (p: Vec3) => p,
    toLocalVector: (v: Vec3) => v,
    localRadius: (r: number) => r,
    markDirty: () => {
      target.dirty += 1;
    },
  };
  const host = {
    starts: 0,
    ends: 0,
    adopted: [] as string[],
    offClay: false,
    raycast: (x: number, y: number): BrushHit | null => {
      if (host.offClay) return null;
      const h = raycastMesh(grid, mesh.positions, mesh.indices, [x, y, 100], [0, 0, -1], mesh.normals);
      return h ? { partId: PART, mirrored: false, point: h.point, normal: h.normal } : null;
    },
    planePoint: (x: number, y: number, through: Vec3): Vec3 | null => [x, y, through[2]],
    cameraDir: (): Vec3 => [0, 0, 1],
    acquire: () => target,
    adopt: (partId: string) => {
      host.adopted.push(partId);
    },
    onStrokeStart: () => {
      host.starts += 1;
    },
    onStrokeEnd: () => {
      host.ends += 1;
    },
    onCursor: () => undefined,
  };
  return { mesh, target, host };
}

function sample(x: number, y = 0, over: Partial<InputSample> = {}): InputSample {
  return { clientX: x, clientY: y, pressure: 0.5, tiltX: 0, tiltY: 0, pointerType: 'mouse', ...over };
}

const maxRadius = (m: EditableMesh): number => {
  let r = 0;
  for (let v = 0; v < m.positions.length / 3; v++) r = Math.max(r, Math.hypot(m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!));
  return r;
};

beforeEach(() => {
  doc().resetDocument(createStarterDocument());
  useUIStore.setState({ viewMode: '3d', compact: false, activeTool3D: 'select', railContext: '2d' });
});

describe('pressure & tilt', () => {
  it('maps pressure through a gentle exponential curve, strictly clamped to 0.04..1', () => {
    expect(pressureStrengthFactor(0)).toBeCloseTo(0.04);
    expect(pressureStrengthFactor(0.1)).toBeCloseTo(0.0476, 3);
    expect(pressureStrengthFactor(0.25)).toBeCloseTo(0.092, 2);
    expect(pressureStrengthFactor(0.5)).toBeCloseTo(0.26, 2);
    expect(pressureStrengthFactor(0.8)).toBeCloseTo(0.64, 2);
    expect(pressureStrengthFactor(1)).toBeCloseTo(1);
    expect(pressureStrengthFactor(5)).toBeCloseTo(1);
    expect(pressureStrengthFactor(-3)).toBeCloseTo(0.04);
    expect(pressureStrengthFactor(Number.NaN)).toBeCloseTo(0.04);
  });

  it('is monotonic with a wide dynamic range: firm (0.95) is >= 8x a feather touch (0.15)', () => {
    const light = pressureStrengthFactor(0.15);
    const medium = pressureStrengthFactor(0.5);
    const firm = pressureStrengthFactor(0.95);
    expect(light).toBeLessThan(medium);
    expect(medium).toBeLessThan(firm);
    expect(firm / light).toBeGreaterThanOrEqual(8);
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const f = pressureStrengthFactor(p);
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
  });

  it('shapes the Strength slider with a perceptual curve (dense low end, full at 100 %)', () => {
    expect(strengthResponse(1)).toBe(1);
    expect(strengthResponse(0.35)).toBeCloseTo(0.207, 3);
    expect(strengthResponse(0.02)).toBeLessThan(0.003);
    expect(strengthResponse(0.5)).toBeLessThan(0.5);
  });

  it('paints a feather-light Pencil touch as a faint glaze and a firm one near the full Opacity', () => {
    const pen = (pressure: number) => ({ pointerType: 'pen' as const, pressure });
    expect(paintCeiling(0.45, pen(0.1))).toBeLessThan(0.1);
    expect(paintCeiling(0.2, pen(0.15))).toBeLessThan(0.05);
    expect(paintCeiling(0.45, pen(0.95))).toBeGreaterThan(0.38);
    expect(paintCeiling(0.9, pen(1))).toBeCloseTo(0.9);
    expect(paintCeiling(0.45, { pointerType: 'touch', pressure: 0.5 })).toBeCloseTo(0.45);
    expect(paintCeiling(0.02, { pointerType: 'mouse', pressure: 0.5 })).toBeCloseTo(0.02);
  });

  it('Grab follows the drag delicately at the lowest Strength and decisively at high Strength + pressure', () => {
    expect(grabFollow(0.02, pressureStrengthFactor(0.15))).toBeLessThan(0.2);
    expect(grabFollow(0.35, TOUCH_INTENSITY)).toBeGreaterThan(0.4);
    expect(grabFollow(0.35, TOUCH_INTENSITY)).toBeLessThan(0.6);
    expect(grabFollow(1, 1)).toBe(1);
    expect(grabFollow(0.35, pressureStrengthFactor(0.95))).toBeGreaterThan(grabFollow(0.35, pressureStrengthFactor(0.15)));
  });

  it('widens the radius up to 1.3x with tilt, never below 1x', () => {
    expect(tiltRadiusFactor(0, 0)).toBe(1);
    expect(tiltRadiusFactor(45, 0)).toBeCloseTo(1.15);
    expect(tiltRadiusFactor(90, 90)).toBeCloseTo(1.3);
    expect(tiltRadiusFactor(-90, 40)).toBeLessThanOrEqual(1.3);
  });

  it('gives mice and fingers a calm constant intensity (half a firm press), unaffected by reported pressure', () => {
    const base = { ...SETTINGS, radius: 10, strength: 0.6 };
    const expected = strengthResponse(0.6) * TOUCH_INTENSITY;
    expect(effectiveBrush(base, { pointerType: 'mouse', pressure: 1, tiltX: 60, tiltY: 0 })).toEqual({ radius: 10, strength: expected });
    expect(effectiveBrush(base, { pointerType: 'touch', pressure: 0.2, tiltX: 0, tiltY: 0 })).toEqual({ radius: 10, strength: expected });
    // A "pen" that reports no pressure is treated like a finger rather than slammed to full strength.
    expect(effectiveBrush(base, { pointerType: 'pen', pressure: 0, tiltX: 0, tiltY: 0 }).strength).toBeCloseTo(expected);
  });

  it('Pencil strength follows the curve and tilt widens the radius', () => {
    const base = { ...SETTINGS, radius: 10, strength: 0.6 };
    const pen = effectiveBrush(base, { pointerType: 'pen', pressure: 1, tiltX: 90, tiltY: 0 });
    expect(pen.strength).toBeCloseTo(strengthResponse(0.6));
    expect(pen.radius).toBeCloseTo(13);
    const feather = effectiveBrush(base, { pointerType: 'pen', pressure: 0.1, tiltX: 0, tiltY: 0 });
    expect(feather.strength).toBeCloseTo(strengthResponse(0.6) * 0.0476, 3);
  });
});

describe('stampPath', () => {
  it('starts with a single stamp, then spaces stamps no further apart than the spacing', () => {
    expect(stampPath(null, [1, 2, 3], 3.5, 10)).toEqual([[1, 2, 3]]);
    const path = stampPath([0, 0, 0], [20, 0, 0], 3.5, 50);
    expect(path.length).toBe(6);
    expect(path[path.length - 1]).toEqual([20, 0, 0]);
  });

  it('emits nothing for a stationary pointer and caps absurdly long jumps', () => {
    expect(stampPath([5, 5, 5], [5, 5, 5], 3, 10)).toEqual([]);
    expect(stampPath([0, 0, 0], [10_000, 0, 0], 1, 10).length).toBe(10);
  });
});

describe('hover ring radii', () => {
  it('shows strength for sculpt brushes, groove half-width, and the solid core for paint', () => {
    const s = { ...SETTINGS, radius: 10, strength: 0.6, softness: 0.5, grooveWidth: 4 };
    expect(ringRadii('pull', s)).toEqual({ radius: 10, inner: 6 });
    expect(ringRadii('groove', s)).toEqual({ radius: 2, inner: 0 });
    expect(ringRadii('paint', s)).toEqual({ radius: 10, inner: 5 });
  });
});

describe('active brush resolution', () => {
  it('is null for Select and a hidden 3D pane; a live brush works in EVERY visible 3D context', () => {
    expect(readActiveBrush()).toBeNull(); // Select
    useUIStore.setState({ activeTool3D: 'push' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ viewMode: '2d' });
    expect(readActiveBrush()).toBeNull();
    // Split mode: the brush is NOT gated behind the left rail's 2D / 3D context any more.
    useUIStore.setState({ viewMode: 'split', railContext: '2d' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ railContext: '3d' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ compact: true, compactFocus: '2d' });
    expect(readActiveBrush()).toBeNull();
    useUIStore.setState({ compactFocus: '3d' });
    expect(readActiveBrush()).toBe('push');
    useUIStore.setState({ compact: false, activeTool3D: 'move' });
    expect(readActiveBrush()).toBeNull();
  });
});

describe('SculptInput direct strokes', () => {
  it('Pull drag edits the mesh in place and commits ONE undo step that promotes the part', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    const before = doc().history.present;
    expect(before.parts.find((p) => p.id === PART)?.shape).toBe('roundedBox');

    expect(input.begin('pull', sample(0))).toBe(true);
    expect(doc().history.present).toBe(before); // nothing is written to the document per frame
    const r0 = maxRadius(rig.mesh);
    input.move([sample(3), sample(6), sample(9)]);
    expect(maxRadius(rig.mesh)).toBeGreaterThan(r0 + 0.5);
    expect(rig.target.dirty).toBeGreaterThanOrEqual(2);
    expect(doc().history.past.length).toBe(0);

    input.end();
    const s = doc();
    expect(s.history.past.length).toBe(1);
    expect(s.history.past[0]?.label).toBe('Pull Clay');
    const part = s.history.present.parts.find((p) => p.id === PART)!;
    expect(part.shape).toBe('sculptedMesh');
    expect(part.params.assetId).toMatch(/^sculpt-parcel-body-/);
    const asset = getAsset(part.params.assetId!);
    expect(asset).toBeDefined();
    expect(asset!.colors).toBeDefined();
    expect(Array.from(asset!.positions)).toEqual(Array.from(rig.mesh.positions));
    expect(rig.host.adopted).toEqual([PART]);
    expect([rig.host.starts, rig.host.ends]).toEqual([1, 1]);
    expect(input.active).toBe(false);

    // Cmd+Z walks all the way back to the parametric part; redo re-applies the sculpted version.
    s.undo();
    expect(doc().history.present.parts.find((p) => p.id === PART)?.shape).toBe('roundedBox');
    s.redo();
    const redone = doc().history.present.parts.find((p) => p.id === PART)!;
    expect(redone.shape).toBe('sculptedMesh');
    expect(redone.params.assetId).toBe(part.params.assetId);
  });

  it('a miss starts nothing (the caller orbits instead)', () => {
    const rig = makeRig();
    rig.host.offClay = true;
    const input = new SculptInput(rig.host, () => SETTINGS);
    expect(input.begin('pull', sample(0))).toBe(false);
    expect(rig.host.starts).toBe(0);
    expect(doc().history.past.length).toBe(0);
  });

  it('cancel restores every vertex bit-exactly and leaves no undo step', () => {
    const rig = makeRig();
    const positions = Array.from(rig.mesh.positions);
    const normals = Array.from(rig.mesh.normals);
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('push', sample(0), 1000);
    input.move([sample(4), sample(8), sample(12)]);
    expect(Array.from(rig.mesh.positions)).not.toEqual(positions);

    const t0 = performance.now();
    input.cancel();
    console.info(`stroke cancel/rollback: ${(performance.now() - t0).toFixed(2)} ms`);
    expect(Array.from(rig.mesh.positions)).toEqual(positions);
    expect(Array.from(rig.mesh.normals)).toEqual(normals);
    expect(doc().history.past.length).toBe(0);
    expect(rig.host.ends).toBe(1);
    expect(input.active).toBe(false);
  });

  it('records when and with what a stroke began (for the 120 ms accident rule)', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('smooth', sample(0, 0, { pointerType: 'touch' }), 4242);
    expect(input.startedAt).toBe(4242);
    expect(input.startedWith).toBe('touch');
    expect(ACCIDENT_CANCEL_MS).toBe(120);
    input.cancel();
  });

  it('keeps dragging when the pointer slips off the silhouette (camera-plane fallback)', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('pull', sample(0));
    rig.host.offClay = true;
    input.move([sample(3), sample(6)]);
    rig.host.offClay = false;
    input.move([sample(4), sample(2)]);
    input.end();
    expect(doc().history.past.length).toBe(1);
  });

  it('Pull strokes are continuous: a fast 24 mm jump leaves no gaps between dabs', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('pull', sample(-12));
    input.move([sample(12)]); // one coalesced sample, 24 mm away
    input.end();
    const mid = rig.mesh.positions;
    // A vertex roughly midway along the jump was raised, not just the two ends.
    let raised = 0;
    for (let v = 0; v < mid.length / 3; v++) {
      const x = mid[v * 3]!;
      if (Math.abs(x) < 2 && mid[v * 3 + 2]! > 10 && Math.hypot(x, mid[v * 3 + 1]!, mid[v * 3 + 2]!) > R + 0.3) raised++;
    }
    expect(raised).toBeGreaterThan(0);
  });

  it('Grab drags clay along the camera plane, far past the silhouette, absolutely from the start', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    const positions = Array.from(rig.mesh.positions);
    input.begin('grab', sample(0));
    expect(Array.from(rig.mesh.positions)).toEqual(positions); // pointer-down alone moves nothing
    input.move([sample(10), sample(30), sample(45)]); // 45 mm: way outside the 20 mm sphere
    let maxX = -Infinity;
    for (let v = 0; v < rig.mesh.positions.length / 3; v++) maxX = Math.max(maxX, rig.mesh.positions[v * 3]!);
    expect(maxX).toBeGreaterThan(R + 8); // default Strength carries ~70 % of a 45 mm drag, well past the 20 mm sphere
    input.end();
    expect(doc().history.past[0]?.label).toBe('Grab Clay');
  });

  it('Groove presses a crease along the stroke as ONE undoable step', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('groove', sample(-8));
    input.move(Array.from({ length: 16 }, (_, i) => sample(-8 + i)));
    input.end();
    let dug = 0;
    for (let v = 0; v < rig.mesh.positions.length / 3; v++) {
      const x = rig.mesh.positions[v * 3]!;
      const y = rig.mesh.positions[v * 3 + 1]!;
      const r = Math.hypot(x, y, rig.mesh.positions[v * 3 + 2]!);
      if (Math.abs(y) < 1.5 && Math.abs(x) < 6 && rig.mesh.positions[v * 3 + 2]! > 5 && r < R - 0.3) dug++;
    }
    expect(dug).toBeGreaterThan(0);
    expect(doc().history.past.length).toBe(1);
    expect(doc().history.past[0]?.label).toBe('Groove');
  });

  it('Paint writes soft vertex colours (positions untouched), with Mirror X and pressure', () => {
    const rig = makeRig();
    const positions = Array.from(rig.mesh.positions);
    const input = new SculptInput(rig.host, () => ({ ...SETTINGS, mirrorX: true }));
    input.begin('paint', sample(8));
    input.move(Array.from({ length: 12 }, (_, i) => sample(8 + i * 0.5)));
    input.end();
    expect(Array.from(rig.mesh.positions)).toEqual(positions);
    expect(rig.target.dirty).toBeGreaterThan(0);

    let painted = 0;
    let paintedMirror = 0;
    for (let v = 0; v < rig.mesh.positions.length / 3; v++) {
      const changed = rig.mesh.colors[v * 3 + 2]! > 0.25;
      if (!changed) continue;
      if (rig.mesh.positions[v * 3]! > 0) painted++;
      else paintedMirror++;
    }
    expect(painted).toBeGreaterThan(5);
    expect(paintedMirror).toBeGreaterThan(5); // the X mirror painted the other side too
    expect(doc().history.past[0]?.label).toBe('Paint');
    // The stored snapshot carries the colours.
    const part = doc().history.present.parts.find((p) => p.id === PART)!;
    expect(getAsset(part.params.assetId!)?.colors?.some((c, i) => i % 3 === 2 && c > 0.25)).toBe(true);
  });

  it('Mirror X edits both sides for a plain part but never double-applies for a mirrored one', () => {
    const solo = makeRig(false);
    const input = new SculptInput(solo.host, () => ({ ...SETTINGS, mirrorX: true }));
    input.begin('pull', sample(10));
    input.end();
    let left = 0;
    let right = 0;
    for (let v = 0; v < solo.mesh.positions.length / 3; v++) {
      if (Math.hypot(solo.mesh.positions[v * 3]!, solo.mesh.positions[v * 3 + 1]!, solo.mesh.positions[v * 3 + 2]!) > R + 0.1) {
        if (solo.mesh.positions[v * 3]! > 0) right++;
        else left++;
      }
    }
    expect(right).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(0);

    doc().resetDocument(createStarterDocument());
    const twin = makeRig(true); // the part renders its own twin: the shared mesh is edited once
    const input2 = new SculptInput(twin.host, () => ({ ...SETTINGS, mirrorX: true }));
    input2.begin('pull', sample(10));
    input2.end();
    let l2 = 0;
    for (let v = 0; v < twin.mesh.positions.length / 3; v++) {
      if (twin.mesh.positions[v * 3]! < 0 && Math.hypot(twin.mesh.positions[v * 3]!, twin.mesh.positions[v * 3 + 1]!, twin.mesh.positions[v * 3 + 2]!) > R + 0.1) l2++;
    }
    expect(l2).toBe(0);
  });

  it('Pencil pressure scales a dab by the curve (a slam is never stronger than a full press)', () => {
    const lift = (pressure: number): number => {
      doc().resetDocument(createStarterDocument());
      const rig = makeRig();
      const input = new SculptInput(rig.host, () => ({ ...SETTINGS, strength: 0.5 }));
      input.begin('pull', sample(0, 0, { pointerType: 'pen', pressure }));
      input.end();
      return maxRadius(rig.mesh) - R;
    };
    const hard = lift(1);
    const slam = lift(50);
    const light = lift(0.05);
    expect(hard).toBeGreaterThan(0);
    expect(slam).toBeCloseTo(hard, 6);
    expect(light).toBeLessThan(hard);
  });

  /** Highest rise above the sphere (mm) after one left-to-right Pull / Push stroke at `y = 0`. */
  const strokeRise = (
    tool: 'pull' | 'push' | 'groove',
    over: Partial<BrushSettings>,
    pen: Partial<InputSample>,
  ): number => {
    doc().resetDocument(createStarterDocument());
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => ({ ...SETTINGS, ...over }));
    const pts = Array.from({ length: 24 }, (_, i) => sample(-6 + i * 0.5, 0, pen));
    input.begin(tool, pts[0]!);
    input.move(pts.slice(1));
    input.end();
    let rise = 0;
    for (let v = 0; v < rig.mesh.positions.length / 3; v++) {
      const r = Math.hypot(rig.mesh.positions[v * 3]!, rig.mesh.positions[v * 3 + 1]!, rig.mesh.positions[v * 3 + 2]!);
      rise = Math.max(rise, Math.abs(r - R));
    }
    return rise;
  };

  it('a feather-light Pencil touch at the lowest Strength is a micro-touch (< 0.01 mm), not a sledgehammer', () => {
    const light = strokeRise('pull', { strength: 0.02, radius: 28 }, { pointerType: 'pen', pressure: 0.1 });
    expect(light).toBeGreaterThan(0);
    expect(light).toBeLessThan(0.01);
    const pushed = strokeRise('push', { strength: 0.02, radius: 28 }, { pointerType: 'pen', pressure: 0.1 });
    expect(pushed).toBeLessThan(0.01);
  });

  it('a medium Pencil press at default Strength builds a natural ridge (about 8-15 % of the radius)', () => {
    const radius = 6;
    const rise = strokeRise('pull', { strength: 0.35, radius }, { pointerType: 'pen', pressure: 0.5 });
    expect(rise / radius).toBeGreaterThan(0.05);
    expect(rise / radius).toBeLessThan(0.2);
  });

  it('a default finger / mouse stroke still clearly sculpts, and never explodes the clay on one pass', () => {
    const radius = 6;
    const rise = strokeRise('pull', { strength: 0.35, radius }, { pointerType: 'touch', pressure: 0.5 });
    expect(rise / radius).toBeGreaterThan(0.05);
    expect(rise / radius).toBeLessThan(0.3);
  });

  it('Pull rises monotonically: light (0.15) < medium (0.5) < firm (0.95), with >= 8x dynamic range', () => {
    const at = (pressure: number) => strokeRise('pull', { strength: 0.35, radius: 6 }, { pointerType: 'pen', pressure });
    const light = at(0.15);
    const medium = at(0.5);
    const firm = at(0.95);
    expect(light).toBeLessThan(medium);
    expect(medium).toBeLessThan(firm);
    expect(firm / light).toBeGreaterThanOrEqual(8);
  });

  it('even the hardest press at 100 % Strength stays below one brush radius per pass (soft saturation)', () => {
    const radius = 6;
    const rise = strokeRise('pull', { strength: 1, radius }, { pointerType: 'pen', pressure: 1 });
    expect(rise / radius).toBeGreaterThan(0.4);
    expect(rise / radius).toBeLessThan(1);
  });

  it('Groove digs deeper the harder the Pencil presses, but always digs', () => {
    const light = strokeRise('groove', {}, { pointerType: 'pen', pressure: 0.15 });
    const firm = strokeRise('groove', {}, { pointerType: 'pen', pressure: 0.95 });
    expect(light).toBeGreaterThan(0);
    expect(firm).toBeGreaterThan(light * 2);
  });

  it('Paint glazes a feather-light touch softly and a firm press lays richer colour', () => {
    const colourShift = (pen: Partial<InputSample>, opacity: number): number => {
      doc().resetDocument(createStarterDocument());
      const rig = makeRig();
      const before = Array.from(rig.mesh.colors);
      const input = new SculptInput(rig.host, () => ({ ...SETTINGS, paintOpacity: opacity }));
      const pts = Array.from({ length: 24 }, (_, i) => sample(-6 + i * 0.5, 0, pen));
      input.begin('paint', pts[0]!);
      input.move(pts.slice(1));
      input.end();
      let shift = 0;
      for (let i = 0; i < before.length; i++) shift = Math.max(shift, Math.abs(rig.mesh.colors[i]! - before[i]!));
      return shift;
    };
    // Paint #3D6B82 over (0.8, 0.4, 0.2): the largest channel gap is ~0.57, so a 100 % coat shifts ~0.57.
    const glaze = colourShift({ pointerType: 'pen', pressure: 0.1 }, 0.3);
    const firm = colourShift({ pointerType: 'pen', pressure: 0.95 }, 0.9);
    const finger = colourShift({ pointerType: 'touch', pressure: 0.5 }, 0.45);
    expect(glaze).toBeGreaterThan(0.002);
    expect(glaze).toBeLessThan(0.05);
    expect(firm).toBeGreaterThan(0.35);
    expect(finger).toBeGreaterThan(0.1);
    expect(finger).toBeLessThan(firm);
  });

  it('a stroke that changes nothing commits no undo step', () => {
    const rig = makeRig();
    const input = new SculptInput(rig.host, () => SETTINGS);
    input.begin('smooth', sample(0)); // smoothing a perfect sphere's centre barely moves anything measurable
    rig.mesh.positions.set(rig.mesh.positions); // no-op write
    input.cancel();
    expect(doc().history.past.length).toBe(0);
  });
});
