import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../geometry/transforms';
import {
  addPart,
  createEmptyDocument,
  getPart,
  updateGroup,
} from './document';
import { createShapePart } from './factories';
import {
  applyWorldTransformDelta,
  duplicateNodes,
  groupNodes,
  removeNodes,
  reparentNode,
  reorderSiblings,
  ungroupNode,
} from './groupOps';
import {
  canReparent,
  getAncestorIds,
  getChildIds,
  getEffectiveTransform,
  getParentId,
  isEffectivelyLocked,
  isEffectivelyMirrored,
  isEffectivelyVisible,
} from './hierarchy';
import { documentToSceneParts } from './toSceneParts';
import type { ClayDocument } from './types';

function makeDoc(): ClayDocument {
  let doc = createEmptyDocument('Hierarchy test');
  doc = addPart(doc, createShapePart('circle', { id: 'a-1', position: [-20, 10, 0] }, { size: 10 }));
  doc = addPart(doc, createShapePart('circle', { id: 'b-1', position: [20, 10, 0] }, { size: 10 }));
  return doc;
}

function worldPos(doc: ClayDocument, id: string): Vec3 {
  const t = getEffectiveTransform(doc, id);
  if (!t) throw new Error(`no transform for ${id}`);
  return t.position;
}

function expectVecClose(actual: Vec3, expected: Vec3, digits = 5): void {
  expect(actual[0]).toBeCloseTo(expected[0], digits);
  expect(actual[1]).toBeCloseTo(expected[1], digits);
  expect(actual[2]).toBeCloseTo(expected[2], digits);
}

function group(doc: ClayDocument, ids: readonly string[]) {
  const result = groupNodes(doc, ids, 'Pair');
  if (!result.groupId) throw new Error('group not created');
  return { doc: result.doc, groupId: result.groupId };
}

describe('hierarchical document wiring', () => {
  it('groups parts at their centroid without any world-position jump', () => {
    const doc = makeDoc();
    const beforeA = worldPos(doc, 'a-1');
    const beforeB = worldPos(doc, 'b-1');
    const { doc: grouped, groupId } = group(doc, ['a-1', 'b-1']);

    expect(grouped.groups).toHaveLength(1);
    const record = grouped.groups[0];
    expect(record?.id).toBe(groupId);
    expect(record?.name).toBe('Pair');
    expect(getPart(grouped, 'a-1')?.groupId).toBe(groupId);
    expect(getPart(grouped, 'b-1')?.groupId).toBe(groupId);
    expect(record?.transform.position[0]).toBeCloseTo(0, 5);
    expect(record?.transform.position[1]).toBeCloseTo(10, 5);

    expectVecClose(worldPos(grouped, 'a-1'), beforeA);
    expectVecClose(worldPos(grouped, 'b-1'), beforeB);
    expect(getAncestorIds(grouped, 'a-1')).toEqual([groupId]);
  });

  it('composes nested groups correctly and preserves every world transform', () => {
    const inner = group(makeDoc(), ['a-1', 'b-1']);
    const outer = group(inner.doc, [inner.groupId]);
    const doc = outer.doc;

    expect(getParentId(doc, inner.groupId)).toBe(outer.groupId);
    expect(getAncestorIds(doc, 'a-1')).toEqual([inner.groupId, outer.groupId]);
    expectVecClose(worldPos(doc, 'a-1'), [-20, 10, 0]);
    expectVecClose(worldPos(doc, 'b-1'), [20, 10, 0]);

    // Setting the outer group's absolute local transform shifts the whole subtree.
    const moved = updateGroup(doc, outer.groupId, {
      transform: { position: [10, 5, -4], rotation: [0, 0, 0], scale: [1, 1, 1] },
    });
    expectVecClose(worldPos(moved, 'a-1'), [-10, 5, -4]);
    expectVecClose(worldPos(moved, 'b-1'), [30, 5, -4]);
  });

  it('ungroups by baking the group transform into each child (zero jump)', () => {
    const inner = group(makeDoc(), ['a-1', 'b-1']);
    const transformed = updateGroup(inner.doc, inner.groupId, {
      transform: { position: [7, -3, 5], rotation: [0, 0, 0.35], scale: [1.2, 1.2, 1.2] },
    });
    const beforeA = worldPos(transformed, 'a-1');
    const beforeB = worldPos(transformed, 'b-1');

    const ungrouped = ungroupNode(transformed, inner.groupId);
    expect(ungrouped.groups).toHaveLength(0);
    expect(getPart(ungrouped, 'a-1')?.groupId).toBeNull();
    expect(getPart(ungrouped, 'b-1')?.groupId).toBeNull();
    expectVecClose(worldPos(ungrouped, 'a-1'), beforeA);
    expectVecClose(worldPos(ungrouped, 'b-1'), beforeB);
  });

  it('rejects parent cycles and keeps the original document', () => {
    const inner = group(makeDoc(), ['a-1', 'b-1']);
    const outer = group(inner.doc, [inner.groupId]);
    const doc = outer.doc;

    expect(canReparent(doc, outer.groupId, inner.groupId)).toBe(false);
    expect(canReparent(doc, inner.groupId, outer.groupId)).toBe(true);
    expect(reparentNode(doc, outer.groupId, inner.groupId)).toBe(doc);
    expect(reparentNode(doc, 'a-1', 'missing-group')).toBe(doc);
  });

  it('reparents a part into a group and out again preserving its world transform', () => {
    const doc = makeDoc();
    const created = group(doc, ['b-1']);
    const before = worldPos(created.doc, 'a-1');
    const inside = reparentNode(created.doc, 'a-1', created.groupId);
    expect(getPart(inside, 'a-1')?.groupId).toBe(created.groupId);
    expectVecClose(worldPos(inside, 'a-1'), before);

    const outside = reparentNode(inside, 'a-1', null, 0);
    expect(getPart(outside, 'a-1')?.groupId).toBeNull();
    expectVecClose(worldPos(outside, 'a-1'), before);
    expect(getChildIds(outside, null)[0]).toBe('a-1');
  });

  it('reorders siblings without touching world transforms', () => {
    const doc = makeDoc();
    const reordered = reorderSiblings(doc, null, ['b-1', 'a-1']);
    expect(getChildIds(reordered, null)).toEqual(['b-1', 'a-1']);
    expectVecClose(worldPos(reordered, 'a-1'), [-20, 10, 0]);
    expect(reorderSiblings(reordered, null, ['b-1', 'a-1'])).toBe(reordered);
  });

  it('does not double-transform a child whose ancestor is also selected', () => {
    const { doc, groupId } = group(makeDoc(), ['a-1', 'b-1']);
    const beforeA = worldPos(doc, 'a-1');
    const moved = applyWorldTransformDelta(doc, [groupId, 'a-1'], {
      kind: 'translate',
      delta: [5, 2, 0],
    });
    expectVecClose(worldPos(moved, 'a-1'), [beforeA[0] + 5, beforeA[1] + 2, beforeA[2]]);
    expectVecClose(worldPos(moved, 'b-1'), [25, 12, 0]);
  });

  it('rotates and uniformly / non-uniformly scales around a shared pivot', () => {
    const doc = makeDoc();
    const pivot: Vec3 = [0, 10, 0];

    const rotated = applyWorldTransformDelta(
      doc,
      ['a-1', 'b-1'],
      { kind: 'rotate', axis: [0, 0, 1], angle: Math.PI / 2 },
      pivot,
    );
    expectVecClose(worldPos(rotated, 'a-1'), [0, -10, 0], 4);
    expectVecClose(worldPos(rotated, 'b-1'), [0, 30, 0], 4);

    const uniform = applyWorldTransformDelta(
      doc,
      ['a-1', 'b-1'],
      { kind: 'scale', scale: [2, 2, 2] },
      pivot,
    );
    expectVecClose(worldPos(uniform, 'a-1'), [-40, 10, 0], 4);
    expectVecClose(worldPos(uniform, 'b-1'), [40, 10, 0], 4);

    const stretched = applyWorldTransformDelta(
      doc,
      ['a-1'],
      { kind: 'scale', scale: [1, 2, 1] },
      [pivot[0], 10, 0],
    );
    const t = getEffectiveTransform(stretched, 'a-1');
    expect(t?.scale[1]).toBeCloseTo(2, 4);
    expect(t?.position[1]).toBeCloseTo(10, 4);
  });

  it('duplicates single parts and nested groups with fresh ids and a +6 mm X offset', () => {
    const doc = makeDoc();
    const parts = duplicateNodes(doc, ['a-1', 'b-1']);
    expect(parts.newIds).toHaveLength(2);
    expect(parts.newIds).not.toContain('a-1');
    const aCopy = getPart(parts.doc, parts.newIds[0] ?? '');
    expect(aCopy?.groupId).toBeNull();
    expect(aCopy?.name).toBe('Circle copy');
    expect(aCopy?.transform.position[0]).toBeCloseTo(-14, 5);

    const inner = group(doc, ['a-1', 'b-1']);
    const innerId = inner.groupId;
    const copy = duplicateNodes(inner.doc, [innerId]);
    expect(copy.newIds).toHaveLength(1);
    const newGroupId = copy.newIds[0] ?? '';
    expect(newGroupId).not.toBe(innerId);
    const newGroup = copy.doc.groups.find((g) => g.id === newGroupId);
    expect(newGroup).toBeDefined();
    const members = copy.doc.parts.filter((p) => p.groupId === newGroupId);
    expect(members).toHaveLength(2);
    const copiedA = members.find((p) => p.name === 'Circle copy');
    expect(copiedA).toBeDefined();
    if (copiedA) expect(worldPos(copy.doc, copiedA.id)[0]).toBeCloseTo(-20 + 6, 5);
    // Originals are unchanged.
    expect(worldPos(copy.doc, 'a-1')[0]).toBeCloseTo(-20, 5);
  });

  it('inherits group visibility, lock and mirror through nesting into 3D compilation', () => {
    const inner = group(makeDoc(), ['a-1', 'b-1']);
    const outer = group(inner.doc, [inner.groupId]);
    let doc = outer.doc;

    const hidden = updateGroup(doc, outer.groupId, { visible: false });
    expect(isEffectivelyVisible(hidden, 'a-1')).toBe(false);
    expect(documentToSceneParts(hidden).map((p) => p.id)).toEqual([]);

    const locked = updateGroup(doc, inner.groupId, { locked: true });
    expect(isEffectivelyLocked(locked, 'a-1')).toBe(true);

    const mirrored = updateGroup(doc, outer.groupId, { mirrorX: true });
    expect(isEffectivelyMirrored(mirrored, 'a-1')).toBe(true);
    const compiled = documentToSceneParts(mirrored).find((p) => p.id === 'a-1');
    expect(compiled?.mirrorX).toBe(true);
    expect(documentToSceneParts(doc).find((p) => p.id === 'a-1')?.mirrorX).toBe(false);
  });

  it('removeNodes deletes a group together with its whole subtree', () => {
    const inner = group(makeDoc(), ['a-1', 'b-1']);
    const removed = removeNodes(inner.doc, [inner.groupId]);
    expect(removed.parts).toHaveLength(0);
    expect(removed.groups).toHaveLength(0);
    expect(removeNodes(removed, [inner.groupId])).toBe(removed);
  });
});
