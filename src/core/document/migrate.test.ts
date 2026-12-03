import { describe, expect, it } from 'vitest';
import { createStarterDocument } from './document';
import {
  DEFAULT_DOCUMENT_TITLE,
  DocumentMigrationError,
  SCHEMA_VERSION,
  migrateDocument,
} from './migrate';
import { EMPTY_PAINT_FIELD } from '../sdf/paintField';
import { EMPTY_SCULPT_FIELD } from '../sdf/sculptTypes';

const goodPart = {
  id: 'ball-1',
  name: 'Ball',
  visible: true,
  locked: false,
  groupId: null,
  sourceKind: 'circle',
  shape: 'circle',
  params: { radius: 10, roundness: 3, halfThickness: 6 },
  transform: { position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1] },
  meltRadius: 4,
  colour: [0.5, 0.4, 0.3],
  operation: 'add',
  mirrorX: false,
};

describe('migrateDocument', () => {
  it('exposes schema version 1', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });

  it('passes a current v1 document through unchanged in substance', () => {
    const doc = createStarterDocument();
    const out = migrateDocument(doc);
    expect(out.version).toBe(1);
    expect(out.title).toBe(doc.title);
    expect(out.finish).toBe(doc.finish);
    expect(out.parts.map((p) => p.id)).toEqual(doc.parts.map((p) => p.id));
    expect(out.parts[0]?.transform.position).toEqual(doc.parts[0]?.transform.position);
    expect(out.parts[0]?.params).toMatchObject({ radius: 23, roundness: 10 });
  });

  it('fills every missing optional field of a bare legacy document', () => {
    const out = migrateDocument({ parts: [goodPart] });
    expect(out.version).toBe(1);
    expect(out.title).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(out.finish).toBe('matte');
    expect(out.groups).toEqual([]);
    expect(out.sculptField).toBe(EMPTY_SCULPT_FIELD);
    expect(out.paintField).toBe(EMPTY_PAINT_FIELD);
    expect(out.printSettings).toBeUndefined();
    expect(out.parts).toHaveLength(1);
  });

  it('repairs a sparse part: name, colour, flags, melt and operation get friendly defaults', () => {
    const out = migrateDocument({
      parts: [{ id: 'x', shape: 'star', params: { radius: 12 }, transform: {} }],
    });
    const part = out.parts[0];
    expect(part).toBeDefined();
    expect(part?.name).toBe('Star');
    expect(part?.visible).toBe(true);
    expect(part?.locked).toBe(false);
    expect(part?.groupId).toBeNull();
    expect(part?.operation).toBe('add');
    expect(part?.mirrorX).toBe(false);
    expect(part?.meltRadius).toBe(4);
    expect(part?.sourceKind).toBe('star');
    expect(part?.colour).toHaveLength(3);
    expect(part?.params).toMatchObject({ radius: 12, roundness: 0, halfThickness: 5 });
    expect(part?.transform).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
  });

  it('drops unusable parts, duplicate ids and bad scale, but keeps the rest', () => {
    const out = migrateDocument({
      title: '  Dino  ',
      finish: 'sparkly',
      parts: [
        goodPart,
        { ...goodPart }, // duplicate id
        { id: 'no-shape', params: {} },
        { id: 'bad-shape', shape: 'cube', params: {} },
        null,
        { ...goodPart, id: 'flat', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [0, -1, 1] } },
      ],
    });
    expect(out.title).toBe('Dino');
    expect(out.finish).toBe('matte');
    expect(out.parts.map((p) => p.id)).toEqual(['ball-1', 'flat']);
    expect(out.parts[1]?.transform.scale).toEqual([1, 1, 1]);
  });

  it('keeps valid print settings and discards malformed ones', () => {
    const ok = migrateDocument({
      parts: [],
      printSettings: { flattenBase: true, plateSizeMm: [120, 100, 90] },
    });
    expect(ok.printSettings).toEqual({ flattenBase: true, plateSizeMm: [120, 100, 90] });
    const bad = migrateDocument({ parts: [], printSettings: { flattenBase: 'yes', plateSizeMm: [1, 2] } });
    expect(bad.printSettings).toBeUndefined();
  });

  it('normalises groups: unknown parents, self parents and cycles become top level', () => {
    const group = (id: string, parentId: string | null) => ({ id, name: id, parentId });
    const out = migrateDocument({
      parts: [{ ...goodPart, groupId: 'ghost' }, { ...goodPart, id: 'in-a', groupId: 'a' }],
      groups: [group('a', 'b'), group('b', 'a'), group('c', 'c'), group('d', 'nope'), group('e', null)],
    });
    expect(out.groups.map((g) => g.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const a = out.groups.find((g) => g.id === 'a');
    const b = out.groups.find((g) => g.id === 'b');
    // The a <-> b loop is cut open so the tree is acyclic again.
    expect(a?.parentId === null || b?.parentId === null).toBe(true);
    expect(out.groups.find((g) => g.id === 'c')?.parentId).toBeNull();
    expect(out.groups.find((g) => g.id === 'd')?.parentId).toBeNull();
    expect(out.parts.find((p) => p.id === 'ball-1')?.groupId).toBeNull();
    expect(out.parts.find((p) => p.id === 'in-a')?.groupId).toBe('a');
    for (const g of out.groups) {
      expect(g.visible).toBe(true);
      expect(g.collapsed).toBe(false);
      expect(typeof g.order).toBe('number');
    }
  });

  it('keeps sculpt bricks held as a Map and ignores junk fields', () => {
    const brick = new Float32Array(512).fill(0.25);
    const out = migrateDocument({
      parts: [],
      sculptField: {
        voxelSize: 2,
        bricks: new Map<string, unknown>([['0,0,0', brick], ['bad', [1, 2]]]),
        grooves: [],
      },
      paintField: { strokes: 'nope' },
    });
    expect(out.sculptField.bricks.size).toBe(1);
    expect(out.sculptField.bricks.get('0,0,0')).toBe(brick);
    expect(out.paintField).toBe(EMPTY_PAINT_FIELD);
  });

  it('accepts legacy `sculpt` / `paint` keys', () => {
    const brick = new Float32Array(512);
    const out = migrateDocument({
      parts: [],
      sculpt: { voxelSize: 1.5, bricks: [{ key: '1,0,0', data: brick }], grooves: [] },
      paint: { strokes: [{ id: 's' }] },
    });
    expect(out.sculptField.voxelSize).toBe(1.5);
    expect(out.sculptField.bricks.get('1,0,0')).toBe(brick);
    expect(out.paintField.strokes).toHaveLength(1);
  });

  it('throws plain-English errors for non-documents and future schemas', () => {
    expect(() => migrateDocument(null)).toThrow(DocumentMigrationError);
    expect(() => migrateDocument('nope')).toThrow(/ClayPen toy/);
    expect(() => migrateDocument([])).toThrow(DocumentMigrationError);
    expect(() => migrateDocument({ version: 2, parts: [] })).toThrow(/newer version/);
    expect(() => migrateDocument({ version: 'one', parts: [] })).toThrow(DocumentMigrationError);
  });

  it('is idempotent', () => {
    const once = migrateDocument({ parts: [goodPart], title: 'Hi' });
    const twice = migrateDocument(once);
    expect(twice.parts).toEqual(once.parts);
    expect(twice.title).toBe('Hi');
  });
});
