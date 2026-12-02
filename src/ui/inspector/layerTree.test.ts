import { describe, expect, it } from 'vitest';
import { addPart, createEmptyDocument, updateGroup } from '../../core/document/document';
import { createShapePart } from '../../core/document/factories';
import { groupNodes, insertNodeAt } from '../../core/document/groupOps';
import { getChildIds, getParentId } from '../../core/document/hierarchy';
import type { ClayDocument } from '../../core/document/types';
import { buildLayerRows, resolveDrop, resolveStep, resolveUnnest } from './layerTree';

function makeDoc(): ClayDocument {
  let doc = createEmptyDocument('Layer tree');
  for (const id of ['a-1', 'b-1', 'c-1']) {
    doc = addPart(doc, createShapePart('circle', { id, position: [0, 10, 0] }, { size: 8 }));
  }
  return doc;
}

describe('buildLayerRows', () => {
  it('lists root nodes top-of-stack first', () => {
    const rows = buildLayerRows(makeDoc());
    expect(rows.map((r) => r.id)).toEqual(['c-1', 'b-1', 'a-1']);
    expect(rows.every((r) => r.depth === 0 && r.kind === 'part')).toBe(true);
  });

  it('nests group children one level deeper and hides them when collapsed', () => {
    const grouped = groupNodes(makeDoc(), ['a-1', 'b-1']);
    const groupId = grouped.groupId;
    expect(groupId).not.toBeNull();
    if (groupId === null) return;

    const open = buildLayerRows(grouped.doc);
    const groupRow = open.find((r) => r.id === groupId);
    expect(groupRow?.kind).toBe('group');
    expect(groupRow?.childCount).toBe(2);
    expect(open.find((r) => r.id === 'a-1')?.depth).toBe(1);

    const closed = buildLayerRows(updateGroup(grouped.doc, groupId, { collapsed: true }));
    expect(closed.some((r) => r.id === 'a-1')).toBe(false);
    expect(closed.some((r) => r.id === groupId)).toBe(true);
  });
});

describe('resolveDrop / resolveStep / resolveUnnest', () => {
  it('nests into a group and refuses cycles', () => {
    const grouped = groupNodes(makeDoc(), ['a-1', 'b-1']);
    const groupId = grouped.groupId ?? '';
    const into = resolveDrop(grouped.doc, 'c-1', groupId, 'into');
    expect(into?.parentId).toBe(groupId);
    const moved = insertNodeAt(grouped.doc, 'c-1', into?.parentId ?? null, into?.index ?? 0);
    expect(getParentId(moved, 'c-1')).toBe(groupId);

    expect(resolveDrop(grouped.doc, groupId, groupId, 'into')).toBeNull();
    const nested = groupNodes(grouped.doc, [groupId]);
    const outer = nested.groupId ?? '';
    expect(resolveDrop(nested.doc, outer, groupId, 'into')).toBeNull();
  });

  it('drops above / below a sibling in the top-first display order', () => {
    const doc = makeDoc();
    // Display: c, b, a. Dropping a ABOVE c puts it at the very top (highest ascending index).
    const above = resolveDrop(doc, 'a-1', 'c-1', 'above');
    expect(above).not.toBeNull();
    const moved = insertNodeAt(doc, 'a-1', above?.parentId ?? null, above?.index ?? 0);
    expect(getChildIds(moved, null)).toEqual(['b-1', 'c-1', 'a-1']);

    const below = resolveDrop(doc, 'c-1', 'a-1', 'below');
    const moved2 = insertNodeAt(doc, 'c-1', below?.parentId ?? null, below?.index ?? 0);
    expect(getChildIds(moved2, null)).toEqual(['c-1', 'a-1', 'b-1']);
  });

  it('steps up / down and stops at the edges', () => {
    const doc = makeDoc();
    expect(resolveStep(doc, 'c-1', 'up')).toBeNull();
    expect(resolveStep(doc, 'a-1', 'down')).toBeNull();
    const up = resolveStep(doc, 'a-1', 'up');
    const moved = insertNodeAt(doc, 'a-1', up?.parentId ?? null, up?.index ?? 0);
    expect(getChildIds(moved, null)).toEqual(['b-1', 'a-1', 'c-1']);
  });

  it('unnests a child to sit just above its folder', () => {
    const grouped = groupNodes(makeDoc(), ['a-1', 'b-1']);
    const groupId = grouped.groupId ?? '';
    expect(resolveUnnest(grouped.doc, 'c-1')).toBeNull();
    const target = resolveUnnest(grouped.doc, 'a-1');
    expect(target?.parentId).toBeNull();
    const moved = insertNodeAt(grouped.doc, 'a-1', target?.parentId ?? null, target?.index ?? 0);
    expect(getParentId(moved, 'a-1')).toBeNull();
    const rootOrder = getChildIds(moved, null);
    expect(rootOrder.indexOf('a-1')).toBeGreaterThan(rootOrder.indexOf(groupId));
  });
});
