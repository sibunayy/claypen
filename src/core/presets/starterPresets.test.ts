import { describe, expect, it } from 'vitest';
import { documentToSceneParts } from '../document/toSceneParts';
import { getPrintSettings } from '../document/types';
import { migrateDocument } from '../document/migrate';
import { checkWatertight, findFloatingIslands } from '../print/printChecker';
import { PRINT_CHECK_VOXEL_SIZE, buildPrintMesh } from '../print/printMesh';
import { STARTER_PRESETS, getStarterPreset, type StarterPresetId } from './starterPresets';

const EXPECTED_IDS: readonly StarterPresetId[] = [
  'cuteBear',
  'rocketShip',
  'friendlyMonster',
  'deskCharm',
  'blankStudio',
];

function meshOf(id: StarterPresetId) {
  const doc = getStarterPreset(id)?.createDocument();
  if (!doc) throw new Error(`missing preset ${id}`);
  const mesh = buildPrintMesh({
    parts: documentToSceneParts(doc),
    sculpt: doc.sculptField,
    paint: doc.paintField,
    flattenBase: getPrintSettings(doc).flattenBase,
    // The same resolution Print Check uses, so the sealed result here is what a child would see.
    voxelSizeMm: PRINT_CHECK_VOXEL_SIZE,
  });
  return { doc, mesh };
}

describe('starter presets', () => {
  it('ships the five required presets, in order, with friendly metadata', () => {
    expect(STARTER_PRESETS.map((p) => p.id)).toEqual(EXPECTED_IDS);
    expect(STARTER_PRESETS.map((p) => p.name)).toEqual([
      'Cute Bear',
      'Rocket Ship',
      'Friendly Monster',
      'Desk Charm',
      'Blank Studio',
    ]);
    for (const preset of STARTER_PRESETS) {
      expect(preset.tagline.length).toBeGreaterThan(8);
      expect(preset.accentColour).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('builds a brand-new document on every call (never shared)', () => {
    for (const preset of STARTER_PRESETS) {
      const a = preset.createDocument();
      const b = preset.createDocument();
      expect(a).not.toBe(b);
      expect(a.parts).not.toBe(b.parts);
      expect(a.version).toBe(1);
    }
  });

  it('Blank Studio is a clean empty plate', () => {
    const doc = getStarterPreset('blankStudio')?.createDocument();
    expect(doc?.parts).toEqual([]);
    expect(doc?.groups).toEqual([]);
  });

  it.each(EXPECTED_IDS.filter((id) => id !== 'blankStudio'))(
    '%s has unique ids, valid groups, finite transforms and survives a round trip through migration',
    (id) => {
      const doc = getStarterPreset(id)?.createDocument();
      expect(doc).toBeDefined();
      if (!doc) return;
      expect(doc.parts.length).toBeGreaterThanOrEqual(4);
      expect(new Set(doc.parts.map((p) => p.id)).size).toBe(doc.parts.length);
      const groupIds = new Set(doc.groups.map((g) => g.id));
      for (const part of doc.parts) {
        if (part.groupId !== null) expect(groupIds.has(part.groupId)).toBe(true);
        for (const v of [...part.transform.position, ...part.transform.rotation, ...part.transform.scale]) {
          expect(Number.isFinite(v)).toBe(true);
        }
        for (const s of part.transform.scale) expect(s).toBeGreaterThan(0);
        expect(part.name.length).toBeGreaterThan(0);
      }
      // Print-friendly: a flat base, on the default 100 mm plate.
      expect(getPrintSettings(doc).flattenBase).toBe(true);
      const migrated = migrateDocument(doc);
      expect(migrated.parts).toHaveLength(doc.parts.length);
      expect(migrated.title).toBe(doc.title);
      expect(migrated.groups).toHaveLength(doc.groups.length);
    },
  );

  it.each(EXPECTED_IDS.filter((id) => id !== 'blankStudio'))(
    '%s meshes watertight, in one piece, grounded at Y = 0 and well inside the build plate',
    (id) => {
      const { mesh } = meshOf(id);
      expect(mesh.triangleCount).toBeGreaterThan(2000);

      const water = checkWatertight(mesh);
      expect(water.openEdgeCount).toBe(0);
      expect(water.nonManifoldEdgeCount).toBe(0);
      expect(water.ok).toBe(true);

      // One connected piece: nothing floats.
      expect(findFloatingIslands(mesh).floatingIslandCount).toBe(0);

      // Grounded and centred, and small enough for the default 100 mm plate.
      expect(mesh.bounds.min[1]).toBeCloseTo(0, 4);
      const size = [
        mesh.bounds.max[0] - mesh.bounds.min[0],
        mesh.bounds.max[1] - mesh.bounds.min[1],
        mesh.bounds.max[2] - mesh.bounds.min[2],
      ];
      for (const s of size) expect(s).toBeLessThan(96);
      expect(size[1]).toBeGreaterThan(30);
    },
  );

  it('Desk Charm has a real Cut Out loop hole', () => {
    const doc = getStarterPreset('deskCharm')?.createDocument();
    const hole = doc?.parts.find((p) => p.operation === 'subtract');
    expect(hole).toBeDefined();
    expect(hole?.name).toBe('Loop Hole');
    // The hole is applied after (above) everything it cuts.
    const index = doc?.parts.findIndex((p) => p.id === hole?.id) ?? -1;
    expect(index).toBe((doc?.parts.length ?? 0) - 1);
  });

  it('Cute Bear carries mirrored ears, arms and legs plus eyes and a carved smile', () => {
    const doc = getStarterPreset('cuteBear')?.createDocument();
    const byId = new Map(doc?.parts.map((p) => [p.id, p] as const));
    for (const id of ['bear-ears', 'bear-arms', 'bear-legs']) expect(byId.get(id)?.mirrorX).toBe(true);
    expect(byId.get('bear-eyes')?.shape).toBe('eyes');
    expect(byId.get('bear-smile')?.params.smileMode).toBe('crease');
    expect(documentToSceneParts(doc as NonNullable<typeof doc>).some((p) => p.operation === 'subtract')).toBe(true);
  });

  it('Rocket Ship and Friendly Monster mirror their fins and horns', () => {
    const rocket = getStarterPreset('rocketShip')?.createDocument();
    expect(rocket?.parts.find((p) => p.id === 'rocket-fins')?.mirrorX).toBe(true);
    const monster = getStarterPreset('friendlyMonster')?.createDocument();
    expect(monster?.parts.find((p) => p.id === 'monster-horns')?.mirrorX).toBe(true);
  });
});
