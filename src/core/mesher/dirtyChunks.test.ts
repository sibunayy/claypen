import { describe, expect, it } from 'vitest';
import { createStarterDocument } from '../document/document';
import { documentToSceneParts } from '../document/toSceneParts';
import { computeSceneBounds, evaluateDistance } from '../sdf/evaluate';
import { addOrUpdatePaintStroke, EMPTY_PAINT_FIELD } from '../sdf/paintField';
import { applyPullStamp, applyPushStamp } from '../sdf/sculptField';
import { addOrUpdateGroove, EMPTY_SCULPT_FIELD, type SculptFieldData } from '../sdf/sculptField';
import type { ScenePart } from '../sdf/types';
import {
  buildDirtyChunks,
  buildDirtyChunksAsync,
  buildSceneChunks,
  chunkKey,
  dirtyChunkRange,
} from './chunkManager';
import { CHUNK_SIZE, type MeshedChunk } from './surfaceNets';

const VOXEL = 1.0; // 1 mm → 16 mm chunks (between the 1.5 mm draft and 0.7 mm final grids)
const CHUNK_MM = CHUNK_SIZE * VOXEL;

function blob(id: string, x: number, y: number, z: number, r: number): ScenePart {
  return {
    id,
    shape: 'circle',
    params: { radius: r, roundness: 1.5, halfThickness: r * 0.8 },
    transform: { position: [x, y, z], rotation: [0, 0, 0], scale: [1, 1, 1] },
    meltRadius: 2,
    colour: [0.8, 0.4, 0.2],
    operation: 'add',
  };
}

const keyMap = (chunks: readonly MeshedChunk[]): Map<string, MeshedChunk> =>
  new Map(chunks.map((c) => [c.key, c]));

/** Counts undirected edges (positions welded across chunk seams) not shared by exactly 2 triangles. */
function countNonManifoldEdges(chunks: readonly MeshedChunk[]): number {
  const welded = new Map<string, number>();
  const idOf = (c: MeshedChunk, i: number): number => {
    const k = `${(c.positions[i * 3] ?? 0).toFixed(4)},${(c.positions[i * 3 + 1] ?? 0).toFixed(4)},${(c.positions[i * 3 + 2] ?? 0).toFixed(4)}`;
    let id = welded.get(k);
    if (id === undefined) {
      id = welded.size;
      welded.set(k, id);
    }
    return id;
  };
  const edges = new Map<string, number>();
  for (const c of chunks) {
    for (let t = 0; t < c.indices.length; t += 3) {
      const v = [idOf(c, c.indices[t] ?? 0), idOf(c, c.indices[t + 1] ?? 0), idOf(c, c.indices[t + 2] ?? 0)];
      for (let e = 0; e < 3; e++) {
        const a = v[e] ?? 0;
        const b = v[(e + 1) % 3] ?? 0;
        if (a === b) continue;
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
  }
  let bad = 0;
  for (const n of edges.values()) if (n !== 2) bad += 1;
  return bad;
}

function expectSamePositions(a: MeshedChunk, b: MeshedChunk): void {
  expect(a.positions.length).toBe(b.positions.length);
  expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
  expect(Array.from(a.indices)).toEqual(Array.from(b.indices));
}

describe('dirtyChunkRange', () => {
  it('covers exactly the chunks whose 1-voxel-haloed region intersects the dirty AABB', () => {
    // A point at world x = 0 sits on the shared corner of chunks -1 and 0 only.
    const r = dirtyChunkRange({ min: [0, 0, 0], max: [0, 0, 0] }, VOXEL);
    expect([r.minCx, r.maxCx]).toEqual([-1, 0]);
    expect([r.minCy, r.maxCy]).toEqual([-1, 0]);

    // A box spanning the middle of chunk 3 touches only chunk 3.
    const mid = (3 * CHUNK_MM) + CHUNK_MM / 2;
    const one = dirtyChunkRange(
      { min: [mid - 2, mid - 2, mid - 2], max: [mid + 2, mid + 2, mid + 2] },
      VOXEL,
    );
    expect([one.minCx, one.maxCx, one.minCy, one.maxCy, one.minCz, one.maxCz]).toEqual([3, 3, 3, 3, 3, 3]);
  });
});

describe('incremental dirty-chunk meshing', () => {
  const doc = createStarterDocument();
  // The starter parts are separate pieces (meltRadius 0); this suite exercises the SDF mesher on a
  // fused (melted) parcel, which is what Voxel Remesh produces.
  const parts = documentToSceneParts(doc).map((p, i) => ({ ...p, meltRadius: ([5.5, 2.2, 2.6, 2.4] as const)[i] ?? 2.4 }));

  // Find the body's top surface above (x, z) = (8, 8), then pull a small bump up out of it,
  // away from every other chunk.
  let yTop = 40;
  for (let lo = 0, hi = 40, i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (evaluateDistance(parts, 8, mid, 8) < 0) lo = mid;
    else hi = mid;
    yTop = lo;
  }
  const stamp = applyPullStamp(EMPTY_SCULPT_FIELD, [8, yTop, 8], 3.5, 1, false);
  const sculpted: SculptFieldData = stamp.field;

  const base = buildSceneChunks(parts, VOXEL);
  const full = buildSceneChunks(parts, VOXEL, undefined, sculpted);
  const patch = buildDirtyChunks(parts, VOXEL, stamp.dirtyBounds, sculpted);

  it('meshes strictly fewer chunks than the full scene (benchmark)', () => {
    // eslint-disable-next-line no-console
    console.info(
      `[dirty-chunk benchmark] full scene: ${full.chunks.length} meshed chunks | ` +
        `patch: ${patch.chunks.length} meshed of ${patch.touchedKeys.length} touched`,
    );
    expect(patch.touchedKeys.length).toBeGreaterThan(0);
    expect(patch.touchedKeys.length).toBeLessThan(full.chunks.length);
    expect(patch.chunks.length).toBeLessThan(full.chunks.length);
    expect(patch.chunks.length).toBeGreaterThan(0);
  });

  it('every patched chunk is identical (same global grid) to the full build of the sculpted scene', () => {
    const fullByKey = keyMap(full.chunks);
    for (const c of patch.chunks) {
      expect(c.key).toBe(chunkKey(c.cx, c.cy, c.cz));
      const f = fullByKey.get(c.key);
      expect(f).toBeDefined();
      if (f) expectSamePositions(c, f);
    }
    expect(patch.partIdTable).toEqual(full.partIdTable);

    // ...and the sculpt really changed the surface there (the comparison above is not vacuous).
    const baseByKey = keyMap(base.chunks);
    const changed = patch.chunks.some((c) => {
      const b = baseByKey.get(c.key);
      return !b || Array.from(b.positions).join() !== Array.from(c.positions).join();
    });
    expect(changed).toBe(true);
  });

  it('dirty bounds are complete: base + patch stitches into exactly the full sculpted mesh', () => {
    const touched = new Set(patch.touchedKeys);
    const stitched = [...base.chunks.filter((c) => !touched.has(c.key)), ...patch.chunks];
    const fullByKey = keyMap(full.chunks);

    expect(new Set(stitched.map((c) => c.key))).toEqual(new Set(full.chunks.map((c) => c.key)));
    for (const c of stitched) {
      const f = fullByKey.get(c.key);
      if (f) expectSamePositions(c, f);
    }
  });

  it('produces valid, watertight triangles on stitched coordinates', () => {
    const touched = new Set(patch.touchedKeys);
    const stitched = [...base.chunks.filter((c) => !touched.has(c.key)), ...patch.chunks];
    for (const c of stitched) {
      expect(c.positions.length).toBeGreaterThan(0);
      for (const v of c.positions) expect(Number.isFinite(v)).toBe(true);
    }
    expect(countNonManifoldEdges(stitched)).toBe(0);
    for (const c of patch.chunks) {
      for (let i = 0; i < c.normals.length; i += 3) {
        expect(Math.hypot(c.normals[i] ?? 0, c.normals[i + 1] ?? 0, c.normals[i + 2] ?? 0)).toBeCloseTo(1, 3);
      }
    }
  });

  it('the async patch builder matches the sync one and can be aborted', async () => {
    const res = await buildDirtyChunksAsync(parts, VOXEL, stamp.dirtyBounds, () => false, async () => undefined, sculpted);
    expect(res).not.toBeNull();
    expect(res?.touchedKeys).toEqual(patch.touchedKeys);
    expect(res?.chunks.map((c) => c.key)).toEqual(patch.chunks.map((c) => c.key));

    const aborted = await buildDirtyChunksAsync(parts, VOXEL, stamp.dirtyBounds, () => true, async () => undefined, sculpted);
    expect(aborted).toBeNull();
  });

  it('groove carves re-mesh only the groove footprint', () => {
    const g = addOrUpdateGroove(EMPTY_SCULPT_FIELD, {
      id: 'seam',
      points: [[-8, 24, 14], [8, 24, 14]],
      width: 4,
      depth: 2,
      profile: 'u',
      mirrorX: false,
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    });
    const gPatch = buildDirtyChunks(parts, VOXEL, g.dirtyBounds, g.field);
    const gFull = buildSceneChunks(parts, VOXEL, undefined, g.field);
    expect(gPatch.touchedKeys.length).toBeLessThan(gFull.chunks.length);
    const fullByKey = keyMap(gFull.chunks);
    for (const c of gPatch.chunks) {
      const f = fullByKey.get(c.key);
      if (f) expectSamePositions(c, f);
    }
  });

  it('paint strokes recolour only the touched chunks and leave geometry untouched', () => {
    const p = addOrUpdatePaintStroke(EMPTY_PAINT_FIELD, {
      id: 'p',
      points: [[0, 14, 16]],
      radius: 5,
      softness: 0,
      colour: [0.1, 0.9, 0.2],
      opacity: 1,
      mirrorX: false,
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    });
    const pPatch = buildDirtyChunks(parts, VOXEL, p.dirtyBounds, undefined, p.field);
    const baseByKey = keyMap(base.chunks);
    let recoloured = 0;
    for (const c of pPatch.chunks) {
      const b = baseByKey.get(c.key);
      expect(b).toBeDefined();
      if (!b) continue;
      expect(Array.from(c.positions)).toEqual(Array.from(b.positions));
      for (let i = 0; i < c.colours.length; i++) {
        if (Math.abs((c.colours[i] ?? 0) - (b.colours[i] ?? 0)) > 1e-6) {
          recoloured += 1;
          break;
        }
      }
    }
    expect(recoloured).toBeGreaterThan(0);
  });
});

describe('carving a chunk completely empty', () => {
  // One small blob sitting wholly inside chunk (0,0,0).
  const parts = [blob('lone', 8, 8, 8, 4)];
  const before = buildSceneChunks(parts, VOXEL);

  it('reports the emptied chunk in touchedKeys so the controller can drop its mesh', () => {
    expect(before.chunks.map((c) => c.key)).toContain('0,0,0');

    let sculpt: SculptFieldData = EMPTY_SCULPT_FIELD;
    let dirty = { min: [8, 8, 8], max: [8, 8, 8] } as ReturnType<typeof applyPushStamp>['dirtyBounds'];
    for (let i = 0; i < 5; i++) {
      const r = applyPushStamp(sculpt, [8, 8, 8], 28, 1, false);
      sculpt = r.field;
      dirty = r.dirtyBounds;
    }

    const patch = buildDirtyChunks(parts, VOXEL, dirty, sculpt);
    expect(patch.touchedKeys).toContain('0,0,0');
    expect(patch.chunks.map((c) => c.key)).not.toContain('0,0,0');
    expect(patch.chunks.length).toBe(0);

    // And a full rebuild agrees: the mesh is gone entirely.
    expect(buildSceneChunks(parts, VOXEL, undefined, sculpt).chunks.length).toBe(0);
  });
});

describe('scene bounds with sculpt', () => {
  const parts = [blob('lone', 0, 12, 0, 8)];

  it('computeSceneBounds expands when clay is pulled outward (both call shapes)', () => {
    const before = computeSceneBounds(parts, 0);
    const pulled = applyPullStamp(EMPTY_SCULPT_FIELD, [before.maxX, 12, 0], 10, 1, false).field;

    const after = computeSceneBounds(parts, 0, false, pulled);
    expect(after.maxX).toBeGreaterThan(before.maxX + 5);
    expect(computeSceneBounds(parts, pulled).maxX).toBe(after.maxX);
    expect(after.minX).toBe(before.minX); // untouched side unchanged
    expect(computeSceneBounds(parts, 0, false, EMPTY_SCULPT_FIELD)).toEqual(before);
  });

  it('pulled clay is never clipped by stale bounds: the mesh really grows past the old extent', () => {
    const before = computeSceneBounds(parts, 0);
    const pulled = applyPullStamp(EMPTY_SCULPT_FIELD, [before.maxX - 1, 12, 0], 10, 1, false).field;
    const maxX = (chunks: readonly MeshedChunk[]): number => {
      let m = -Infinity;
      for (const c of chunks) for (let i = 0; i < c.positions.length; i += 3) m = Math.max(m, c.positions[i] ?? -Infinity);
      return m;
    };
    const plain = maxX(buildSceneChunks(parts, VOXEL).chunks);
    const grown = maxX(buildSceneChunks(parts, VOXEL, undefined, pulled).chunks);
    expect(grown).toBeGreaterThan(plain + 1);
  });
});
