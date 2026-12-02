// One-tap print auto-fixes: pure immutable document transforms (each is ONE undoable step).
// Zero imports from three, react, or DOM APIs.
//
// Geometry-aware fixes measure the real surface by meshing the document once at a coarse voxel
// size (default 1 mm) instead of trusting conservative analytic AABBs, so "grounded" really
// means the clay touches Y = 0 and "fits" really means the mesh fits.

import { mat4Mul, mat4Scaling, mat4Translation } from '../geometry/affine';
import { applyWorldMatrixToNodes } from '../document/groupOps';
import { getPart, updatePart } from '../document/document';
import { getEffectiveTransform, isEffectivelyMirrored } from '../document/hierarchy';
import { documentToSceneParts } from '../document/toSceneParts';
import type { ClayDocument } from '../document/types';
import { isPaintFieldEmpty } from '../sdf/paintField';
import { isSculptFieldEmpty } from '../sdf/sculptTypes';
import { findFloatingIslands } from './printChecker';
import { buildPrintMesh, type PrintMesh } from './printMesh';

export { setFlattenBase, setPlateSize } from '../document/document';

/** Comfortable build-plate target (spec: ≤ 96 mm on a 100 mm plate). */
export const SCALE_TO_FIT_TARGET_MM = 96;
/** Voxel size (mm) of the measuring mesh. */
const MEASURE_VOXEL_MM = 1.0;
/** Melt radius (mm) given to parts that were pulled toward the main body. */
const BRIDGE_MELT_MM = 3.0;
/** How far (mm) a pulled piece is pushed INTO the main body so the join is solid. */
const BRIDGE_OVERLAP_MM = 1.0;
const MAX_BRIDGE_PASSES = 4;
const SETTLED_EPS_MM = 0.15;
const NEAREST_SAMPLE_CAP = 1500;

export interface MeasuredBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface ScaleToFitOptions {
  /** Pre-measured world bounds (e.g. from the worker); skips the synchronous measuring mesh. */
  readonly bounds?: MeasuredBounds;
}

/** World-space bounds of the meshed model (voxel-accurate), or `null` for an empty document. */
export function measureDocumentBounds(
  doc: ClayDocument,
  voxelSizeMm: number = MEASURE_VOXEL_MM,
): MeasuredBounds | null {
  const mesh = measureMesh(doc, voxelSizeMm);
  if (mesh.triangleCount === 0) return null;
  const [ox, oy, oz] = mesh.offsetMm;
  return {
    min: [mesh.bounds.min[0] - ox, mesh.bounds.min[1] - oy, mesh.bounds.min[2] - oz],
    max: [mesh.bounds.max[0] - ox, mesh.bounds.max[1] - oy, mesh.bounds.max[2] - oz],
  };
}

function measureMesh(doc: ClayDocument, voxelSizeMm: number): PrintMesh {
  return buildPrintMesh({
    parts: documentToSceneParts(doc),
    sculpt: doc.sculptField,
    paint: doc.paintField,
    voxelSizeMm,
  });
}

/** Ids of the nodes directly under the document root (ungrouped parts + root groups). */
function topLevelNodeIds(doc: ClayDocument): string[] {
  const groupIds = new Set(doc.groups.map((g) => g.id));
  const ids: string[] = [];
  for (const g of doc.groups) {
    if (g.parentId === null || !groupIds.has(g.parentId)) ids.push(g.id);
  }
  for (const p of doc.parts) {
    if (p.groupId === null || !groupIds.has(p.groupId)) ids.push(p.id);
  }
  return ids;
}

/**
 * True when the document carries sculpt displacement or volumetric paint. Those fields are
 * anchored in world space, so any auto-fix that moves or scales the parts leaves them behind —
 * the UI should warn before applying a fix.
 */
export function hasWorldAnchoredFields(doc: ClayDocument): boolean {
  return !isSculptFieldEmpty(doc.sculptField) || !isPaintFieldEmpty(doc.paintField);
}

/**
 * Scale to Fit: uniformly shrinks every top-level node about the model centre so the longest
 * side is ≤ `maxTargetMm`, then centres X = 0 / Z = 0 and grounds Y = 0. Melt radii scale with
 * the model so joins keep their look. Models already inside the target are only re-centred and
 * grounded. Returns the same document when nothing needs to change.
 */
export function fixScaleToFit(
  doc: ClayDocument,
  maxTargetMm: number = SCALE_TO_FIT_TARGET_MM,
  options: ScaleToFitOptions = {},
): ClayDocument {
  const bounds = options.bounds ?? measureDocumentBounds(doc);
  if (!bounds) return doc;

  // Half a voxel of safety per side: the measuring mesh can under-read sharp tips slightly.
  const pad = options.bounds ? 0 : MEASURE_VOXEL_MM;
  const w = bounds.max[0] - bounds.min[0] + pad;
  const h = bounds.max[1] - bounds.min[1] + pad;
  const d = bounds.max[2] - bounds.min[2] + pad;
  const longest = Math.max(w, h, d, 1e-6);
  const s = Math.min(1, maxTargetMm / longest);

  const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
  const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
  const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
  // After scaling about the centre: X/Z centres stay, the floor moves to cy - s·(cy - minY).
  const floorY = cy - s * (cy - bounds.min[1]);
  const tx = -cx;
  const ty = -floorY;
  const tz = -cz;

  // Below the measuring mesh's own accuracy a nudge is noise: treat as already centred/grounded.
  const noMove =
    Math.abs(tx) < SETTLED_EPS_MM && Math.abs(ty) < SETTLED_EPS_MM && Math.abs(tz) < SETTLED_EPS_MM;
  if (s === 1 && noMove) return doc;

  const scaleAboutCentre = mat4Mul(
    mat4Translation([cx, cy, cz]),
    mat4Mul(mat4Scaling([s, s, s]), mat4Translation([-cx, -cy, -cz])),
  );
  const matrix = mat4Mul(mat4Translation([tx, ty, tz]), scaleAboutCentre);

  let next = applyWorldMatrixToNodes(doc, topLevelNodeIds(doc), matrix);
  if (s !== 1) {
    for (const p of next.parts) {
      const patch: { meltRadius: number; flattenBaseY?: number } = { meltRadius: p.meltRadius * s };
      if (p.flattenBaseY !== undefined) patch.flattenBaseY = ty + cy + s * (p.flattenBaseY - cy);
      next = updatePart(next, p.id, patch);
    }
  } else {
    for (const p of next.parts) {
      if (p.flattenBaseY !== undefined) next = updatePart(next, p.id, { flattenBaseY: p.flattenBaseY + ty });
    }
  }
  return next;
}

// ---------------------------------------------------------------------------
// Melt Floating Pieces
// ---------------------------------------------------------------------------

interface BridgeMove {
  readonly partIds: readonly string[];
  readonly delta: readonly [number, number, number];
}

/** Nearest vertex pair between two vertex sets (uniformly sub-sampled), as `[islandVertex, mainVertex]`. */
function nearestVertexPair(
  mesh: PrintMesh,
  islandVerts: Uint32Array,
  mainVerts: Uint32Array,
): { a: readonly [number, number, number]; b: readonly [number, number, number] } | null {
  const sa = Math.max(1, Math.ceil(islandVerts.length / NEAREST_SAMPLE_CAP));
  const sb = Math.max(1, Math.ceil(mainVerts.length / NEAREST_SAMPLE_CAP));
  let best = Infinity;
  let out: { a: [number, number, number]; b: [number, number, number] } | null = null;
  for (let i = 0; i < islandVerts.length; i += sa) {
    const va = (islandVerts[i] ?? 0) * 3;
    const ax = mesh.positions[va] ?? 0;
    const ay = mesh.positions[va + 1] ?? 0;
    const az = mesh.positions[va + 2] ?? 0;
    for (let j = 0; j < mainVerts.length; j += sb) {
      const vb = (mainVerts[j] ?? 0) * 3;
      const bx = mesh.positions[vb] ?? 0;
      const by = mesh.positions[vb + 1] ?? 0;
      const bz = mesh.positions[vb + 2] ?? 0;
      const dsq = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2;
      if (dsq < best) {
        best = dsq;
        out = { a: [ax, ay, az], b: [bx, by, bz] };
      }
    }
  }
  return out;
}

function partsOwning(mesh: PrintMesh, vertices: Uint32Array): Set<string> {
  const ids = new Set<number>();
  for (let i = 0; i < vertices.length; i++) ids.add(mesh.partIds[vertices[i] ?? 0] ?? 0);
  const out = new Set<string>();
  for (const id of ids) {
    const name = mesh.partIdTable[id];
    if (name !== undefined) out.add(name);
  }
  return out;
}

/**
 * Melt Floating Pieces: every disconnected piece of clay is pulled along the shortest line to the
 * nearest point of the main grounded body, pushed ~1 mm into it, and given a generous melt
 * radius so the union fuses into one connected solid. Mirrored parts stay symmetric (the twin
 * follows automatically). Repeats up to four times until the mesh is a single component.
 */
export function fixMeltFloatingPieces(doc: ClayDocument): ClayDocument {
  let current = doc;
  for (let pass = 0; pass < MAX_BRIDGE_PASSES; pass++) {
    const mesh = measureMesh(current, MEASURE_VOXEL_MM);
    if (mesh.triangleCount === 0) return current;
    const report = findFloatingIslands(mesh);
    if (report.floatingIslandCount === 0) return current;

    const mainParts = partsOwning(mesh, report.mainVertexIndices);
    const moves: BridgeMove[] = [];
    const claimed = new Set<string>();

    for (const island of report.islands) {
      const pair = nearestVertexPair(mesh, island.vertexIndices, report.mainVertexIndices);
      if (!pair) continue;
      const vx = pair.b[0] - pair.a[0];
      const vy = pair.b[1] - pair.a[1];
      const vz = pair.b[2] - pair.a[2];
      const dist = Math.hypot(vx, vy, vz);
      // Travel the gap plus a little overlap, along the connecting line.
      const travel = dist + BRIDGE_OVERLAP_MM;
      const ux = dist > 1e-9 ? vx / dist : 0;
      const uy = dist > 1e-9 ? vy / dist : 1;
      const uz = dist > 1e-9 ? vz / dist : 0;
      const worldDelta: readonly [number, number, number] = [ux * travel, uy * travel, uz * travel];
      const side = island.centroid[0] < 0 ? -1 : 1;

      for (const partId of partsOwning(mesh, island.vertexIndices)) {
        // A part that also builds the main body can't be moved without dragging that along.
        if (mainParts.has(partId) || claimed.has(partId)) continue;
        const part = getPart(current, partId);
        if (!part) continue;
        claimed.add(partId);
        moves.push({ partIds: [partId], delta: mirroredDelta(worldDelta, side, current, partId) });
      }
    }

    if (moves.length === 0) {
      // Nothing movable: still fatten the melt of every island part so near-misses fuse.
      let bumped = current;
      for (const island of report.islands) {
        for (const partId of partsOwning(mesh, island.vertexIndices)) {
          const part = getPart(bumped, partId);
          if (part && part.meltRadius < BRIDGE_MELT_MM) {
            bumped = updatePart(bumped, partId, { meltRadius: BRIDGE_MELT_MM });
          }
        }
      }
      return bumped;
    }

    for (const move of moves) {
      current = applyWorldMatrixToNodes(current, move.partIds, mat4Translation(move.delta));
      for (const id of move.partIds) {
        const part = getPart(current, id);
        if (part && part.meltRadius < BRIDGE_MELT_MM) {
          current = updatePart(current, id, { meltRadius: BRIDGE_MELT_MM });
        }
      }
    }
  }
  return current;
}

/**
 * A mirrored part evaluates at |x|, so translating it by δx moves its +X body by +δx and its −X
 * body by −δx. To move the body that sits on `side` by `delta`, flip X when that body is the
 * mirror twin of the part's own position.
 */
function mirroredDelta(
  delta: readonly [number, number, number],
  side: 1 | -1,
  doc: ClayDocument,
  partId: string,
): readonly [number, number, number] {
  if (!isEffectivelyMirrored(doc, partId)) return delta;
  const px = getEffectiveTransform(doc, partId)?.position[0] ?? 0;
  if (Math.abs(px) < 1e-6) return delta;
  const ownSide = px < 0 ? -1 : 1;
  return ownSide === side ? delta : [-delta[0], delta[1], delta[2]];
}
