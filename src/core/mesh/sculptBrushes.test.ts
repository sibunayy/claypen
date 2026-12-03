import { describe, expect, it } from 'vitest';
import { buildMeshAdjacency, type MeshAdjacency } from './adjacency';
import { cloneEditableMesh, computeMeshBounds, fillUniformColors, recomputeAllNormals, type EditableMesh } from './editableMesh';
import { unitIcosphere } from './icosphere';
import { applyMeshDelta, StrokeDeltaRecorder } from './meshDelta';
import { buildProceduralMesh } from './procedural';
import {
  applyCreaseDab,
  applyGrabDelta,
  applyPaintDab,
  applyPullPushDab,
  applySmoothDab,
  beginGrabSession,
  interpolateStrokeSteps,
  type V3,
} from './sculptBrushes';
import { buildSpatialGrid, type SpatialGrid } from './spatialGrid';

const R = 20;
const UP: V3 = [0, 0, 1];

interface Rig {
  mesh: EditableMesh;
  adjacency: MeshAdjacency;
  grid: SpatialGrid;
}

function rigOf(mesh: EditableMesh): Rig {
  return {
    mesh,
    adjacency: buildMeshAdjacency(mesh.positions.length / 3, mesh.indices),
    grid: buildSpatialGrid(mesh.positions, mesh.indices, mesh.bounds),
  };
}

function sphereRig(subdiv = 4): Rig {
  const unit = unitIcosphere(subdiv);
  const positions = unit.positions.map((v) => v * R);
  const indices = unit.indices.slice();
  return rigOf({
    positions,
    normals: recomputeAllNormals(positions, indices),
    colors: fillUniformColors(positions.length / 3, [0.8, 0.4, 0.2]),
    indices,
    bounds: computeMeshBounds(positions),
  });
}

const radius = (m: EditableMesh, v: number): number =>
  Math.hypot(m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!);

function nearestVertex(m: EditableMesh, p: V3): number {
  let best = 0;
  let bd = Infinity;
  for (let v = 0; v < m.positions.length / 3; v++) {
    const d = Math.hypot(m.positions[v * 3]! - p[0], m.positions[v * 3 + 1]! - p[1], m.positions[v * 3 + 2]! - p[2]);
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return best;
}

/** Sum of |p − mean(neighbours)| over every vertex: a roughness measure. */
function roughness(m: EditableMesh, a: MeshAdjacency): number {
  const off = a.vertNeighborsOffsets;
  const list = a.vertNeighbors;
  let total = 0;
  for (let v = 0; v < m.positions.length / 3; v++) {
    const s = off[v]!;
    const e = off[v + 1]!;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = s; k < e; k++) {
      x += m.positions[list[k]! * 3]!;
      y += m.positions[list[k]! * 3 + 1]!;
      z += m.positions[list[k]! * 3 + 2]!;
    }
    const n = e - s;
    total += Math.hypot(m.positions[v * 3]! - x / n, m.positions[v * 3 + 1]! - y / n, m.positions[v * 3 + 2]! - z / n);
  }
  return total;
}

function topOf(r: number): V3 {
  return [0, 0, r];
}

describe('Pull / Push', () => {
  it('Pull raises clay along the average normal; Push sinks it; far clay is untouched', () => {
    const pull = sphereRig();
    const push = sphereRig();
    const far = nearestVertex(pull.mesh, [0, 0, -R]);
    const top = nearestVertex(pull.mesh, topOf(R));
    const rec = new StrokeDeltaRecorder('position');
    const rec2 = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 5; i++) {
      applyPullPushDab(pull.mesh, pull.adjacency, pull.grid, topOf(R), 8, 0.8, 1, UP, rec);
      applyPullPushDab(push.mesh, push.adjacency, push.grid, topOf(R), 8, 0.8, -1, UP, rec2);
    }
    expect(radius(pull.mesh, top)).toBeGreaterThan(R + 1);
    expect(radius(push.mesh, top)).toBeLessThan(R - 1);
    expect(radius(pull.mesh, far)).toBeCloseTo(R, 4);
    expect(rec.count).toBeGreaterThan(10);
    // Moves outward along +normal: the pole stays on the Z axis.
    expect(Math.hypot(pull.mesh.positions[top * 3]!, pull.mesh.positions[top * 3 + 1]!)).toBeLessThan(0.5);
  });

  it('keeps normals, bounds and the grid in step (local normals == full rebuild)', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 4; i++) applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 8, 0.9, 1, UP, rec);
    const full = recomputeAllNormals(rig.mesh.positions, rig.mesh.indices);
    for (let i = 0; i < full.length; i++) expect(rig.mesh.normals[i]).toBe(full[i]);
    expect(rig.mesh.bounds.max[2]).toBeGreaterThan(R + 1);
  });

  it('Pull lays a smooth strip: repeated dabs do not spike the centre vertex', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 8; i++) applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 6, 0.9, 1, UP, rec);
    const top = nearestVertex(rig.mesh, topOf(R + 4));
    // A one-ring neighbour is within a modest height of the centre (no needle).
    const off = rig.adjacency.vertNeighborsOffsets;
    const list = rig.adjacency.vertNeighbors;
    let worst = 0;
    for (let k = off[top]!; k < off[top + 1]!; k++) worst = Math.max(worst, Math.abs(radius(rig.mesh, top) - radius(rig.mesh, list[k]!)));
    expect(worst).toBeLessThan(2.5);
  });

  it('leans toward the camera at grazing silhouettes and never moves the far side of a thin part', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const back = nearestVertex(rig.mesh, [0, 0, -R]);
    // Brush radius larger than the sphere's diameter would reach the back: facing filter skips it.
    applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 45, 1, 1, UP, rec);
    expect(radius(rig.mesh, back)).toBeCloseTo(R, 3);
  });

  it('runs a dab in well under 2 ms', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 100; i++) applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 7, 0.5, 1, UP, rec);
    const n = 300;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 7, 0.5, i % 2 === 0 ? 1 : -1, UP, rec);
    const per = (performance.now() - t0) / n;
    console.info(`pull/push dab: ${(per * 1000).toFixed(0)} µs (5,120 tris)`);
    expect(per).toBeLessThan(2);
  });
});

describe('Smooth', () => {
  function spiked(rig: Rig, at: V3, height: number): number {
    const v = nearestVertex(rig.mesh, at);
    const r = radius(rig.mesh, v);
    const s = (r + height) / r;
    rig.mesh.positions[v * 3] = rig.mesh.positions[v * 3]! * s;
    rig.mesh.positions[v * 3 + 1] = rig.mesh.positions[v * 3 + 1]! * s;
    rig.mesh.positions[v * 3 + 2] = rig.mesh.positions[v * 3 + 2]! * s;
    return v;
  }

  it('relaxes a spike on an unsculpted icosphere', () => {
    const rig = sphereRig();
    const clean = roughness(rig.mesh, rig.adjacency);
    const v = spiked(rig, topOf(R), 6);
    const excessBefore = roughness(rig.mesh, rig.adjacency) - clean;
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 12; i++) applySmoothDab(rig.mesh, rig.adjacency, rig.grid, topOf(R + 6), 12, 0.9, rec);
    expect(excessBefore).toBeGreaterThan(5);
    expect(roughness(rig.mesh, rig.adjacency) - clean).toBeLessThan(excessBefore * 0.5);
    expect(radius(rig.mesh, v)).toBeLessThan(R + 3);
  });

  it('relaxes a spike on a procedural (unsculpted parametric) rounded box too', () => {
    const mesh = buildProceduralMesh('roundedBox', { radius: 14, height: 14, roundness: 5, halfThickness: 10 }, [0.8, 0.4, 0.2])!;
    const rig = rigOf(mesh);
    const clean = roughness(mesh, rig.adjacency);
    const top = nearestVertex(mesh, [0, 0, 10]);
    mesh.positions[top * 3 + 2] = mesh.positions[top * 3 + 2]! + 6;
    const excessBefore = roughness(mesh, rig.adjacency) - clean;
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 12; i++) applySmoothDab(mesh, rig.adjacency, rig.grid, [mesh.positions[top * 3]!, mesh.positions[top * 3 + 1]!, mesh.positions[top * 3 + 2]!], 8, 0.9, rec);
    expect(excessBefore).toBeGreaterThan(5);
    expect(roughness(mesh, rig.adjacency) - clean).toBeLessThan(excessBefore * 0.6);
  });

  it('preserves volume (Taubin): a smoothed sphere does not shrink away', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    for (let i = 0; i < 20; i++) applySmoothDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 10, 1, rec);
    const top = nearestVertex(rig.mesh, topOf(R));
    expect(radius(rig.mesh, top)).toBeGreaterThan(R * 0.97);
  });
});

describe('Grab', () => {
  it('moves captured clay by the camera-plane delta even when dragged far outside the brush radius', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const top = nearestVertex(rig.mesh, topOf(R));
    const edgeVertex = nearestVertex(rig.mesh, [6, 0, Math.sqrt(R * R - 36)]);
    const edge0 = [rig.mesh.positions[edgeVertex * 3]!, rig.mesh.positions[edgeVertex * 3 + 1]!, rig.mesh.positions[edgeVertex * 3 + 2]!];
    const session = beginGrabSession(rig.mesh, rig.grid, topOf(R), 9, 1);
    expect(session.indices.length).toBeGreaterThan(20);

    applyGrabDelta(session, rig.mesh, rig.adjacency, rig.grid, [40, 0, 0], null, rec); // way past the radius
    const k = Array.from(session.indices).indexOf(top);
    expect(rig.mesh.positions[top * 3]!).toBeCloseTo(session.pos0[k * 3]! + 40 * session.weights[k]!, 3);
    expect(rig.mesh.positions[top * 3]!).toBeGreaterThan(30);
    // Smooth falloff: a vertex nearer the rim travels less than the centre, and clay outside is untouched.
    const kEdge = Array.from(session.indices).indexOf(edgeVertex);
    if (kEdge >= 0) {
      const moved = rig.mesh.positions[edgeVertex * 3]! - edge0[0]!;
      expect(moved).toBeLessThan(rig.mesh.positions[top * 3]! - session.pos0[k * 3]!);
    }
    const far = nearestVertex(rig.mesh, [0, 0, -R]);
    expect(radius(rig.mesh, far)).toBeCloseTo(R, 4);

    // Absolute from the drag start: moving back restores the clay.
    applyGrabDelta(session, rig.mesh, rig.adjacency, rig.grid, [0, 0, 0], null, rec);
    expect(radius(rig.mesh, top)).toBeCloseTo(R, 4);
  });

  it('captures and moves the mirrored twin side with its own delta', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const a: V3 = [12, 0, Math.sqrt(R * R - 144)];
    const b: V3 = [-12, 0, Math.sqrt(R * R - 144)];
    const va = nearestVertex(rig.mesh, a);
    const vb = nearestVertex(rig.mesh, b);
    const session = beginGrabSession(rig.mesh, rig.grid, a, 6, 1, b);
    applyGrabDelta(session, rig.mesh, rig.adjacency, rig.grid, [0, 5, 0], [0, 5, 0], rec);
    expect(rig.mesh.positions[va * 3 + 1]!).toBeGreaterThan(2);
    expect(rig.mesh.positions[vb * 3 + 1]!).toBeGreaterThan(2);
  });
});

describe('Crease', () => {
  const p0: V3 = [-5, 0, Math.sqrt(R * R - 25)];
  const p1: V3 = [5, 0, Math.sqrt(R * R - 25)];

  function carve(profile: 'v' | 'u'): { rig: Rig; shiftAt: (p: V3) => number } {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const probe = nearestVertex(rig.mesh, [0, 3.5, Math.sqrt(R * R - 12.25)]);
    const before = radius(rig.mesh, probe);
    for (const [a, b] of [[p0, [-2.5, 0, Math.sqrt(R * R - 6.25)]], [[-2.5, 0, Math.sqrt(R * R - 6.25)], [0, 0, R]], [[0, 0, R], [2.5, 0, Math.sqrt(R * R - 6.25)]], [[2.5, 0, Math.sqrt(R * R - 6.25)], p1]] as Array<[V3, V3]>) {
      applyCreaseDab(rig.mesh, rig.adjacency, rig.grid, a, b, 6, 1, 3, profile, UP, rec);
    }
    return { rig, shiftAt: () => before - radius(rig.mesh, probe) };
  }

  it('presses a groove in along the stroke (V and U profiles) and U is the broader one', () => {
    const v = carve('v');
    const u = carve('u');
    const centre = (rig: Rig): number => radius(rig.mesh, nearestVertex(rig.mesh, topOf(R)));
    expect(centre(v.rig)).toBeLessThan(R - 0.5);
    expect(centre(u.rig)).toBeLessThan(R - 0.5);
    // At about half the radius off the line the U profile has dug deeper than the sharp V.
    expect(u.shiftAt(p0)).toBeGreaterThan(v.shiftAt(p0));
  });

  it('pinches clay toward the stroke line', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const side = nearestVertex(rig.mesh, [0, 3, Math.sqrt(R * R - 9)]);
    const y0 = Math.abs(rig.mesh.positions[side * 3 + 1]!);
    for (let i = 0; i < 4; i++) applyCreaseDab(rig.mesh, rig.adjacency, rig.grid, p0, p1, 6, 1, 2, 'v', UP, rec);
    expect(Math.abs(rig.mesh.positions[side * 3 + 1]!)).toBeLessThan(y0);
  });
});

describe('Paint', () => {
  const TARGET: V3 = [0.1, 0.3, 0.9];

  it('accumulates soft stroke alpha: monotonic, capped at the opacity, glazing on the next stroke', () => {
    const rig = sphereRig();
    const centreVertex = nearestVertex(rig.mesh, topOf(R));
    const base = [rig.mesh.colors[centreVertex * 3]!, rig.mesh.colors[centreVertex * 3 + 1]!, rig.mesh.colors[centreVertex * 3 + 2]!];
    const rec = new StrokeDeltaRecorder('color');
    const map = new Map<number, number>();

    const alphas: number[] = [];
    for (let i = 0; i < 12; i++) {
      applyPaintDab(rig.mesh, rig.grid, topOf(R), 8, TARGET, 0.9, 0.6, map, rec);
      alphas.push(map.get(centreVertex) ?? 0);
    }
    for (let i = 1; i < alphas.length; i++) expect(alphas[i]!).toBeGreaterThanOrEqual(alphas[i - 1]!);
    expect(alphas[0]!).toBeGreaterThan(0);
    expect(alphas[0]!).toBeLessThan(0.6); // one dab is never an instant stamp of the full 0.9 ceiling
    expect(alphas[alphas.length - 1]!).toBeLessThanOrEqual(0.9 + 1e-9);

    const c1 = rig.mesh.colors[centreVertex * 3 + 2]!;
    expect(c1).toBeGreaterThan(base[2]!);
    expect(c1).toBeLessThanOrEqual(TARGET[2]);
    // Geometry untouched.
    expect(radius(rig.mesh, centreVertex)).toBeCloseTo(R, 5);

    // A second stroke glazes further toward the target.
    const rec2 = new StrokeDeltaRecorder('color');
    const map2 = new Map<number, number>();
    for (let i = 0; i < 12; i++) applyPaintDab(rig.mesh, rig.grid, topOf(R), 8, TARGET, 0.9, 0.6, map2, rec2);
    expect(rig.mesh.colors[centreVertex * 3 + 2]!).toBeGreaterThan(c1);
  });

  it('softness feathers the edge: crisp paint reaches the rim harder than airbrush', () => {
    const edgeAlpha = (softness: number): number => {
      const rig = sphereRig();
      const rec = new StrokeDeltaRecorder('color');
      const map = new Map<number, number>();
      for (let i = 0; i < 6; i++) applyPaintDab(rig.mesh, rig.grid, topOf(R), 8, TARGET, 0.9, softness, map, rec);
      const edge = nearestVertex(rig.mesh, [6, 0, Math.sqrt(R * R - 36)]);
      return map.get(edge) ?? 0;
    };
    expect(edgeAlpha(0)).toBeGreaterThan(edgeAlpha(1));
  });

  it('pressure-lowered opacity paints lighter and caps lower', () => {
    const rigA = sphereRig();
    const rigB = sphereRig();
    const mapA = new Map<number, number>();
    const mapB = new Map<number, number>();
    const rec = new StrokeDeltaRecorder('color');
    const rec2 = new StrokeDeltaRecorder('color');
    for (let i = 0; i < 15; i++) {
      applyPaintDab(rigA.mesh, rigA.grid, topOf(R), 8, TARGET, 0.9, 0.5, mapA, rec);
      applyPaintDab(rigB.mesh, rigB.grid, topOf(R), 8, TARGET, 0.3, 0.5, mapB, rec2);
    }
    const v = nearestVertex(rigA.mesh, topOf(R));
    expect(mapB.get(v)!).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(mapB.get(v)!).toBeLessThan(mapA.get(v)!);
  });

  it('skips the far side of a thin part (facing filter)', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('color');
    const map = new Map<number, number>();
    applyPaintDab(rig.mesh, rig.grid, topOf(R), 45, TARGET, 0.9, 0.5, map, rec);
    const back = nearestVertex(rig.mesh, [0, 0, -R]);
    expect(map.has(back)).toBe(false);
  });
});

describe('Mirror X', () => {
  it('dabs at a point and its X mirror make symmetric edits across X = 0', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const a: V3 = [9, 4, Math.sqrt(R * R - 97)];
    const b: V3 = [-a[0], a[1], a[2]];
    for (let i = 0; i < 4; i++) {
      applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, a, 6, 0.8, 1, UP, rec);
      applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, b, 6, 0.8, 1, UP, rec);
    }
    let compared = 0;
    for (let v = 0; v < rig.mesh.positions.length / 3; v++) {
      const x = rig.mesh.positions[v * 3]!;
      if (x <= 0.5) continue;
      // The mirror twin of v sits at (-x0, y0, z0) in the ORIGINAL mesh; find it by its start position.
      const unit = unitIcosphere(4);
      const mx = -unit.positions[v * 3]! * R;
      let twin = -1;
      for (let w = 0; w < unit.positions.length / 3; w++) {
        if (Math.abs(unit.positions[w * 3]! * R - mx) < 1e-3 && Math.abs(unit.positions[w * 3 + 1]! - unit.positions[v * 3 + 1]!) < 1e-5 && Math.abs(unit.positions[w * 3 + 2]! - unit.positions[v * 3 + 2]!) < 1e-5) {
          twin = w;
          break;
        }
      }
      if (twin < 0) continue;
      expect(radius(rig.mesh, v)).toBeCloseTo(radius(rig.mesh, twin), 3);
      compared++;
      if (compared > 400) break;
    }
    expect(compared).toBeGreaterThan(50);
  });
});

describe('StrokeDeltaRecorder / MeshDelta', () => {
  it('rollback restores bit-exact positions, normals, bounds and colours', () => {
    const rig = sphereRig();
    const snapshot = cloneEditableMesh(rig.mesh);
    const recP = new StrokeDeltaRecorder('position');
    const recC = new StrokeDeltaRecorder('color');
    const map = new Map<number, number>();
    for (let i = 0; i < 6; i++) {
      applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 8, 0.9, 1, UP, recP);
      applySmoothDab(rig.mesh, rig.adjacency, rig.grid, [4, 0, 19], 6, 0.8, recP);
      applyPaintDab(rig.mesh, rig.grid, topOf(R), 8, [0.1, 0.9, 0.2], 0.9, 0.5, map, recC);
    }
    expect(rig.mesh.positions).not.toEqual(snapshot.positions);

    const t0 = performance.now();
    recP.rollback(rig.mesh, rig.adjacency, rig.grid);
    recC.rollback(rig.mesh);
    const ms = performance.now() - t0;
    console.info(`stroke rollback: ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(5);
    expect(Array.from(rig.mesh.positions)).toEqual(Array.from(snapshot.positions));
    expect(Array.from(rig.mesh.normals)).toEqual(Array.from(snapshot.normals));
    expect(Array.from(rig.mesh.colors)).toEqual(Array.from(snapshot.colors));
    expect(rig.mesh.bounds).toEqual(snapshot.bounds);
  });

  it('finalize + applyMeshDelta undo / redo are exact for positions and colours', () => {
    const rig = sphereRig();
    const start = cloneEditableMesh(rig.mesh);
    const recP = new StrokeDeltaRecorder('position');
    const recC = new StrokeDeltaRecorder('color');
    const map = new Map<number, number>();
    for (let i = 0; i < 5; i++) {
      applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 8, 0.9, 1, UP, recP);
      applyPaintDab(rig.mesh, rig.grid, topOf(R), 8, [0.9, 0.1, 0.1], 0.9, 0.4, map, recC);
    }
    const end = cloneEditableMesh(rig.mesh);
    const dP = recP.finalize(rig.mesh, 'p1');
    const dC = recC.finalize(rig.mesh, 'p1');
    expect(dP).not.toBeNull();
    expect(dC).not.toBeNull();
    if (!dP || !dC) return;
    expect(dP.partId).toBe('p1');
    for (let k = 1; k < dP.indices.length; k++) expect(dP.indices[k]!).toBeGreaterThan(dP.indices[k - 1]!);

    const t0 = performance.now();
    applyMeshDelta(rig.mesh, rig.adjacency, rig.grid, dP, 'undo');
    applyMeshDelta(rig.mesh, rig.adjacency, rig.grid, dC, 'undo');
    console.info(`delta undo: ${(performance.now() - t0).toFixed(2)} ms (${dP.indices.length} verts)`);
    expect(Array.from(rig.mesh.positions)).toEqual(Array.from(start.positions));
    expect(Array.from(rig.mesh.normals)).toEqual(Array.from(start.normals));
    expect(Array.from(rig.mesh.colors)).toEqual(Array.from(start.colors));

    applyMeshDelta(rig.mesh, rig.adjacency, rig.grid, dP, 'redo');
    applyMeshDelta(rig.mesh, rig.adjacency, rig.grid, dC, 'redo');
    expect(Array.from(rig.mesh.positions)).toEqual(Array.from(end.positions));
    expect(Array.from(rig.mesh.normals)).toEqual(Array.from(end.normals));
    expect(Array.from(rig.mesh.colors)).toEqual(Array.from(end.colors));
    expect(rig.mesh.bounds).toEqual(end.bounds);
  });

  it('an unchanged stroke finalizes to null; untouched vertices are never recorded', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    rec.touch(rig.mesh, 3);
    expect(rec.has(3)).toBe(true);
    expect(rec.has(4)).toBe(false);
    expect(rec.finalize(rig.mesh, 'x')).toBeNull();
  });
});

describe('kernel timings (5,120-triangle mesh, 7 mm brush)', () => {
  it('every dab stays far under the 2 ms frame budget', () => {
    const rig = sphereRig();
    const rec = new StrokeDeltaRecorder('position');
    const recC = new StrokeDeltaRecorder('color');
    const map = new Map<number, number>();
    const session = beginGrabSession(rig.mesh, rig.grid, topOf(R), 7, 1);
    const kernels: Array<[string, (i: number) => void]> = [
      ['pull', () => applyPullPushDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 7, 0.6, 1, UP, rec)],
      ['smooth', () => applySmoothDab(rig.mesh, rig.adjacency, rig.grid, topOf(R), 7, 0.6, rec)],
      ['crease', () => applyCreaseDab(rig.mesh, rig.adjacency, rig.grid, [-3, 0, 19.7], [3, 0, 19.7], 4, 1, 2, 'v', UP, rec)],
      ['paint', () => applyPaintDab(rig.mesh, rig.grid, topOf(R), 7, [0.2, 0.4, 0.9], 0.9, 0.5, map, recC)],
      ['grab', (i) => applyGrabDelta(session, rig.mesh, rig.adjacency, rig.grid, [Math.sin(i) * 3, 0, 0], null, rec)],
    ];
    const lines: string[] = [];
    for (const [name, run] of kernels) {
      for (let i = 0; i < 200; i++) run(i);
      const n = 500;
      const t0 = performance.now();
      for (let i = 0; i < n; i++) run(i);
      const per = (performance.now() - t0) / n;
      lines.push(`${name} ${(per * 1000).toFixed(0)} µs`);
      expect(per, name).toBeLessThan(2);
    }
    console.info(`brush dab timings: ${lines.join(' | ')}`);
  });
});

describe('interpolateStrokeSteps', () => {
  it('sub-steps a fast drag at the spacing, ending exactly on p1', () => {
    const steps = interpolateStrokeSteps([0, 0, 0], [10, 0, 0], 2, 12);
    expect(steps.length).toBe(5);
    expect(steps[steps.length - 1]).toEqual([10, 0, 0]);
    let prev: V3 = [0, 0, 0];
    for (const s of steps) {
      expect(Math.hypot(s[0] - prev[0], s[1] - prev[1], s[2] - prev[2])).toBeLessThanOrEqual(2 + 1e-9);
      prev = s;
    }
  });

  it('caps absurd jumps at maxSteps and emits nothing when stationary', () => {
    expect(interpolateStrokeSteps([0, 0, 0], [1000, 0, 0], 1, 12).length).toBe(12);
    expect(interpolateStrokeSteps([1, 1, 1], [1, 1, 1], 1)).toEqual([]);
  });
});
