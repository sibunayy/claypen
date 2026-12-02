import { describe, expect, it } from 'vitest';
import type { StoredMeshAsset } from '../assets/assetStore';
import { addPart, createEmptyDocument } from '../core/document/document';
import { createImportedMeshPart } from '../core/document/factories';
import { parseStl } from '../core/io/stlParser';
import { ball, docOf } from '../core/print/printTestScenes';
import { addOrUpdatePaintStroke } from '../core/sdf/paintField';
import { EMPTY_PAINT_FIELD } from '../core/sdf/paintField';
import { EMPTY_SCULPT_FIELD } from '../core/sdf/sculptTypes';
import { base64ToBytes, bytesToBase64 } from './base64';
import {
  ProjectFileError,
  parseProjectJson,
  projectToText,
  serializeProjectJson,
} from './projectJson';

/** A closed tetrahedron as binary STL bytes. */
function tetraStl(scale = 10): ArrayBuffer {
  const v = [
    [0, 0, 0],
    [scale, 0, 0],
    [0, scale, 0],
    [0, 0, scale],
  ] as const;
  const faces = [
    [0, 2, 1],
    [0, 1, 3],
    [1, 2, 3],
    [0, 3, 2],
  ] as const;
  const buf = new ArrayBuffer(84 + 50 * faces.length);
  const view = new DataView(buf);
  view.setUint32(80, faces.length, true);
  faces.forEach((f, i) => {
    let o = 84 + i * 50 + 12; // normals stay zero
    for (const idx of f) {
      const p = v[idx] ?? [0, 0, 0];
      view.setFloat32(o, p[0], true);
      view.setFloat32(o + 4, p[1], true);
      view.setFloat32(o + 8, p[2], true);
      o += 12;
    }
  });
  return buf;
}

function assetFromStl(name: string, scale?: number): StoredMeshAsset {
  const parsed = parseStl(tetraStl(scale), { zUpToYUp: true });
  return {
    assetId: parsed.assetId,
    name,
    positions: parsed.positions,
    indices: parsed.indices,
    bounds: parsed.bounds,
    triangleCount: parsed.triangleCount,
  };
}

function importedDoc(asset: StoredMeshAsset) {
  const part = createImportedMeshPart({
    id: 'imported-1',
    name: asset.name,
    assetId: asset.assetId,
    meshMin: asset.bounds.min,
    meshMax: asset.bounds.max,
    position: [4, 2, -3],
    scale: [2, 2, 2],
  });
  return addPart(createEmptyDocument('Rocket'), part);
}

describe('base64', () => {
  it('round-trips arbitrary bytes of every remainder length', () => {
    for (let n = 0; n < 12; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
      expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    }
    expect(bytesToBase64(new TextEncoder().encode('ClayPen'))).toBe('Q2xheVBlbg==');
  });

  it('rejects text outside the alphabet', () => {
    expect(() => base64ToBytes('not*base64')).toThrow();
  });
});

describe('.claypen.json project files', () => {
  it('round-trips a document with a bundled imported mesh', () => {
    const asset = assetFromStl('Tetra');
    const doc = importedDoc(asset);
    const project = serializeProjectJson(doc, new Map([[asset.assetId, asset]]));

    expect(project.format).toBe('claypen');
    expect(project.schemaVersion).toBe(1);
    expect(Object.keys(project.assets)).toEqual([asset.assetId]);

    const parsed = parseProjectJson(projectToText(project));
    expect(parsed.missingAssetIds).toEqual([]);
    expect(parsed.document.title).toBe('Rocket');
    expect(parsed.document.parts).toHaveLength(1);
    expect(parsed.document.parts[0]?.params.assetId).toBe(asset.assetId);
    expect(parsed.document.parts[0]?.transform.scale).toEqual([2, 2, 2]);

    expect(parsed.assets).toHaveLength(1);
    const back = parsed.assets[0];
    expect(back?.assetId).toBe(asset.assetId);
    expect(back?.name).toBe('Tetra');
    expect(Array.from(back?.positions ?? [])).toEqual(Array.from(asset.positions));
    expect(Array.from(back?.indices ?? [])).toEqual(Array.from(asset.indices));
    expect(back?.triangleCount).toBe(asset.triangleCount);
    expect(back?.bounds).toEqual(asset.bounds);
  });

  it('keeps triangles OUT of the document JSON (referenced strictly by assetId)', () => {
    const asset = assetFromStl('Tetra');
    const project = serializeProjectJson(importedDoc(asset), [asset]);
    const docText = JSON.stringify(project.document);
    expect(docText).toContain(asset.assetId);
    expect(docText.length).toBeLessThan(2500);
    expect(docText).not.toContain(project.assets[asset.assetId]?.positionsB64 ?? 'x');
  });

  it('bundles only the assets the document references', () => {
    const used = assetFromStl('Used', 10);
    const unused = assetFromStl('Unused', 25);
    expect(used.assetId).not.toBe(unused.assetId);
    const project = serializeProjectJson(importedDoc(used), [used, unused]);
    expect(Object.keys(project.assets)).toEqual([used.assetId]);

    // A document with no imported parts bundles nothing at all.
    const plain = serializeProjectJson(docOf([ball('b', 0, 10, 0, 8)]), [used, unused]);
    expect(plain.assets).toEqual({});
  });

  it('reports referenced meshes that are missing from the file', () => {
    const asset = assetFromStl('Tetra');
    const project = serializeProjectJson(importedDoc(asset), []); // nothing to bundle
    const parsed = parseProjectJson(JSON.stringify(project));
    expect(parsed.assets).toEqual([]);
    expect(parsed.missingAssetIds).toEqual([asset.assetId]);
  });

  it('round-trips plain parts, print settings, paint strokes and sculpt data', () => {
    let doc = docOf([ball('b', 0, 10, 0, 8)]);
    doc = {
      ...doc,
      finish: 'glossy',
      printSettings: { flattenBase: true, plateSizeMm: [120, 90, 80] },
      paintField: addOrUpdatePaintStroke(EMPTY_PAINT_FIELD, {
        id: 's1',
        points: [[0, 5, 8]],
        radius: 3,
        softness: 0.5,
        colour: [0.2, 0.4, 0.8],
        opacity: 1,
        mirrorX: false,
        bounds: { min: [0, 0, 0], max: [0, 0, 0] },
      }).field,
      sculptField: {
        voxelSize: 2,
        bricks: new Map([['0,0,0', Float32Array.from({ length: 512 }, (_, i) => i / 512)]]),
        grooves: [],
      },
    };
    const parsed = parseProjectJson(projectToText(serializeProjectJson(doc, [])));
    expect(parsed.document.finish).toBe('glossy');
    expect(parsed.document.printSettings).toEqual({ flattenBase: true, plateSizeMm: [120, 90, 80] });
    expect(parsed.document.paintField.strokes).toHaveLength(1);
    const brick = parsed.document.sculptField.bricks.get('0,0,0');
    expect(brick).toBeInstanceOf(Float32Array);
    expect(brick?.[256]).toBeCloseTo(0.5, 6);
    expect(parsed.document.parts[0]?.id).toBe('b');
  });

  it('opens an empty sculpt / paint as the shared empty fields', () => {
    const parsed = parseProjectJson(projectToText(serializeProjectJson(docOf([ball('b', 0, 10, 0, 8)]), [])));
    expect(parsed.document.sculptField).toBe(EMPTY_SCULPT_FIELD);
    expect(parsed.document.paintField).toBe(EMPTY_PAINT_FIELD);
  });

  describe('friendly errors', () => {
    const message = (text: string): string => {
      try {
        parseProjectJson(text);
      } catch (err) {
        expect(err).toBeInstanceOf(ProjectFileError);
        return (err as Error).message;
      }
      throw new Error('expected parseProjectJson to throw');
    };

    it('explains files that are not ClayPen projects', () => {
      expect(message('not json at all')).toBe("That file isn't a ClayPen project");
      expect(message('[1,2,3]')).toBe("That file isn't a ClayPen project");
      expect(message(JSON.stringify({ format: 'other', schemaVersion: 1 }))).toBe(
        "That file isn't a ClayPen project",
      );
      expect(message(JSON.stringify({ format: 'claypen' }))).toBe("That file isn't a ClayPen project");
    });

    it('explains projects from a newer ClayPen', () => {
      expect(message(JSON.stringify({ format: 'claypen', schemaVersion: 99, document: {} }))).toMatch(
        /newer version of ClayPen/,
      );
    });

    it('explains damaged shapes and models', () => {
      expect(message(JSON.stringify({ format: 'claypen', schemaVersion: 1, document: {} }))).toMatch(
        /no clay/,
      );
      expect(
        message(
          JSON.stringify({ format: 'claypen', schemaVersion: 1, document: { parts: [{ id: 'x' }] } }),
        ),
      ).toMatch(/shapes in this project are damaged/);

      const asset = assetFromStl('Tetra');
      const project = JSON.parse(projectToText(serializeProjectJson(importedDoc(asset), [asset]))) as {
        assets: Record<string, { positionsB64: string }>;
      };
      const entry = project.assets[asset.assetId];
      if (entry) entry.positionsB64 = '***';
      expect(message(JSON.stringify(project))).toMatch(/imported models in this project is damaged/);
    });
  });
});
