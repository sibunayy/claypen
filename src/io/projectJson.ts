// `.claypen.json` project files: a versioned, human-inspectable save that bundles every imported
// mesh the document actually references (as base64) next to the lightweight document JSON.
//
// The document itself only ever carries an `assetId` per imported part, so a project with a
// 5 MB STL still has a tiny `document` block; the triangles live once under `assets`.

import type { StoredMeshAsset } from '../assets/assetStore';
import type { ClayDocument, DocumentPart, FinishId, PartGroup, PrintSettings } from '../core/document/types';
import { migrateDocument } from '../core/document/migrate';
import { DOCUMENT_VERSION } from '../core/document/types';
import type { StlBounds } from '../core/io/stlParser';
import { isMeshAssetShape } from '../core/sdf/importedMesh';
import type { PaintFieldData } from '../core/sdf/paintField';
import { EMPTY_PAINT_FIELD } from '../core/sdf/paintField';
import type { GrooveStroke, SculptFieldData } from '../core/sdf/sculptTypes';
import { DEFAULT_SCULPT_VOXEL_SIZE, EMPTY_SCULPT_FIELD } from '../core/sdf/sculptTypes';
import { base64ToFloat32, base64ToUint32, float32ToBase64, uint32ToBase64 } from './base64';

export const PROJECT_FORMAT = 'claypen' as const;
export const PROJECT_SCHEMA_VERSION = 1 as const;

/** Sculpt / paint fields flattened to plain JSON (bricks become base64). */
interface SerializedDocumentJson extends Omit<ClayDocument, 'sculptField' | 'paintField'> {
  readonly sculptField: {
    readonly voxelSize: number;
    readonly bricks: ReadonlyArray<{ readonly key: string; readonly dataB64: string }>;
    readonly grooves: readonly GrooveStroke[];
  };
  readonly paintField: PaintFieldData;
}

export interface ProjectAssetJson {
  readonly name: string;
  readonly positionsB64: string;
  readonly indicesB64: string;
  /** Per-vertex sRGB colours (3 floats per vertex). Present on painted sculpted meshes only. */
  readonly colorsB64?: string;
  readonly bounds: StlBounds;
  readonly triangleCount: number;
}

export interface ProjectJson {
  readonly format: typeof PROJECT_FORMAT;
  readonly schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  readonly savedAt: string;
  readonly document: SerializedDocumentJson;
  readonly assets: Record<string, ProjectAssetJson>;
}

export interface ParsedProject {
  readonly document: ClayDocument;
  /** Decoded meshes bundled in the file (only ones the document references). */
  readonly assets: StoredMeshAsset[];
  /** Imported parts whose mesh is neither bundled nor otherwise known (they fall back to a box). */
  readonly missingAssetIds: string[];
}

/** Thrown for any unreadable file; the message is already plain English for a toast. */
export class ProjectFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectFileError';
  }
}

const NOT_A_PROJECT = "That file isn't a ClayPen project";

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

function referencedAssetIds(doc: ClayDocument): Set<string> {
  const ids = new Set<string>();
  for (const part of doc.parts) {
    if (isMeshAssetShape(part.shape) && part.params.assetId !== undefined) ids.add(part.params.assetId);
  }
  return ids;
}

function serializeDocument(doc: ClayDocument): SerializedDocumentJson {
  const bricks: Array<{ key: string; dataB64: string }> = [];
  for (const [key, data] of doc.sculptField.bricks) bricks.push({ key, dataB64: float32ToBase64(data) });
  return {
    ...doc,
    sculptField: {
      voxelSize: doc.sculptField.voxelSize,
      bricks,
      grooves: doc.sculptField.grooves,
    },
    paintField: doc.paintField,
  };
}

/**
 * Builds the `.claypen.json` payload. Bundles ONLY the assets referenced by `doc.parts`, so
 * unused imports never bloat a save. `assets` may be the AssetStore's map or any list of assets.
 */
export function serializeProjectJson(
  doc: ClayDocument,
  assets: ReadonlyMap<string, StoredMeshAsset> | readonly StoredMeshAsset[],
): ProjectJson {
  const byId = new Map<string, StoredMeshAsset>();
  if (assets instanceof Map) {
    for (const [id, asset] of assets) byId.set(id, asset);
  } else {
    for (const asset of assets as readonly StoredMeshAsset[]) byId.set(asset.assetId, asset);
  }

  const bundled: Record<string, ProjectAssetJson> = {};
  for (const id of referencedAssetIds(doc)) {
    const asset = byId.get(id);
    if (!asset) continue;
    bundled[id] = {
      name: asset.name,
      positionsB64: float32ToBase64(asset.positions),
      indicesB64: uint32ToBase64(asset.indices),
      ...(asset.colors ? { colorsB64: float32ToBase64(asset.colors) } : {}),
      bounds: asset.bounds,
      triangleCount: asset.triangleCount,
    };
  }

  return {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    document: serializeDocument(doc),
    assets: bundled,
  };
}

export function projectToText(project: ProjectJson): string {
  return JSON.stringify(project);
}

// ---------------------------------------------------------------------------
// Open
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function isPart(value: unknown): value is DocumentPart {
  if (!isRecord(value)) return false;
  const t = value.transform;
  return (
    typeof value.id === 'string' &&
    typeof value.shape === 'string' &&
    isRecord(value.params) &&
    isRecord(t) &&
    isVec3(t.position) &&
    isVec3(t.rotation) &&
    isVec3(t.scale)
  );
}

function isGroup(value: unknown): value is PartGroup {
  return isRecord(value) && typeof value.id === 'string' && isRecord(value.transform);
}

const FINISHES: readonly FinishId[] = ['matte', 'glossy', 'pastel', 'ceramic', 'sculptClay'];

function parseSculptField(raw: unknown): SculptFieldData {
  if (!isRecord(raw) || !Array.isArray(raw.bricks)) return EMPTY_SCULPT_FIELD;
  const bricks = new Map<string, Float32Array>();
  for (const b of raw.bricks as unknown[]) {
    if (!isRecord(b) || typeof b.key !== 'string' || typeof b.dataB64 !== 'string') continue;
    bricks.set(b.key, base64ToFloat32(b.dataB64));
  }
  const grooves = Array.isArray(raw.grooves) ? (raw.grooves as GrooveStroke[]) : [];
  if (bricks.size === 0 && grooves.length === 0) return EMPTY_SCULPT_FIELD;
  const voxelSize =
    typeof raw.voxelSize === 'number' && raw.voxelSize > 0 ? raw.voxelSize : DEFAULT_SCULPT_VOXEL_SIZE;
  return { voxelSize, bricks, grooves };
}

function parsePaintField(raw: unknown): PaintFieldData {
  if (!isRecord(raw) || !Array.isArray(raw.strokes) || raw.strokes.length === 0) return EMPTY_PAINT_FIELD;
  return { strokes: raw.strokes as PaintFieldData['strokes'] };
}

function parsePrintSettings(raw: unknown): PrintSettings | undefined {
  if (!isRecord(raw)) return undefined;
  const plate = raw.plateSizeMm;
  if (typeof raw.flattenBase !== 'boolean' || !isVec3(plate)) return undefined;
  return { flattenBase: raw.flattenBase, plateSizeMm: plate };
}

function parseAsset(id: string, raw: unknown): StoredMeshAsset {
  if (
    !isRecord(raw) ||
    typeof raw.positionsB64 !== 'string' ||
    typeof raw.indicesB64 !== 'string'
  ) {
    throw new ProjectFileError('One of the imported models in this project is damaged');
  }
  let positions: Float32Array;
  let indices: Uint32Array;
  try {
    positions = base64ToFloat32(raw.positionsB64);
    indices = base64ToUint32(raw.indicesB64);
  } catch {
    throw new ProjectFileError('One of the imported models in this project is damaged');
  }
  const vertexCount = positions.length / 3;
  if (positions.length === 0 || indices.length === 0 || indices.length % 3 !== 0) {
    throw new ProjectFileError('One of the imported models in this project is empty');
  }
  for (let i = 0; i < indices.length; i++) {
    if ((indices[i] ?? 0) >= vertexCount) {
      throw new ProjectFileError('One of the imported models in this project is damaged');
    }
  }
  const bounds = isRecord(raw.bounds) && isVec3(raw.bounds.min) && isVec3(raw.bounds.max)
    ? { min: raw.bounds.min, max: raw.bounds.max }
    : boundsOfPositions(positions);
  let colors: Float32Array | undefined;
  if (typeof raw.colorsB64 === 'string') {
    try {
      const decoded = base64ToFloat32(raw.colorsB64);
      // A colour array that does not match the vertex count is ignored (never fatal).
      if (decoded.length === positions.length) colors = decoded;
    } catch {
      colors = undefined;
    }
  }
  return {
    assetId: id,
    name: typeof raw.name === 'string' && raw.name.length > 0 ? raw.name : 'Imported Model',
    positions,
    indices,
    ...(colors ? { colors } : {}),
    bounds,
    triangleCount: indices.length / 3,
  };
}

function boundsOfPositions(positions: Float32Array): StlBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k] ?? 0;
      if (v < (min[k] ?? Infinity)) min[k] = v;
      if (v > (max[k] ?? -Infinity)) max[k] = v;
    }
  }
  return { min, max };
}

/**
 * Forward-migrates an older project to the current schema. Schema 1 is the only version so far,
 * so this only rejects files from the future; new versions add their upgrade steps here.
 */
function migrateProject(raw: Record<string, unknown>): Record<string, unknown> {
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ProjectFileError(NOT_A_PROJECT);
  }
  if (version > PROJECT_SCHEMA_VERSION) {
    throw new ProjectFileError('This project was saved by a newer version of ClayPen');
  }
  return raw;
}

/** Parses `.claypen.json` text. Throws `ProjectFileError` with a friendly message on any problem. */
export function parseProjectJson(rawText: string): ParsedProject {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new ProjectFileError(NOT_A_PROJECT);
  }
  if (!isRecord(raw) || raw.format !== PROJECT_FORMAT) throw new ProjectFileError(NOT_A_PROJECT);
  const project = migrateProject(raw);

  const docRaw = project.document;
  if (!isRecord(docRaw) || !Array.isArray(docRaw.parts)) {
    throw new ProjectFileError('This project has no clay in it');
  }
  const partsRaw: unknown[] = docRaw.parts;
  if (!partsRaw.every(isPart)) throw new ProjectFileError('Some shapes in this project are damaged');
  const groupsRaw: unknown[] = Array.isArray(docRaw.groups) ? docRaw.groups : [];
  if (!groupsRaw.every(isGroup)) throw new ProjectFileError('Some folders in this project are damaged');

  const finish: FinishId = FINISHES.includes(docRaw.finish as FinishId) ? (docRaw.finish as FinishId) : 'matte';
  const printSettings = parsePrintSettings(docRaw.printSettings);
  const decoded: ClayDocument = {
    version: DOCUMENT_VERSION,
    title: typeof docRaw.title === 'string' && docRaw.title.trim().length > 0 ? docRaw.title : 'Untitled Toy',
    finish,
    parts: partsRaw as DocumentPart[],
    groups: groupsRaw as PartGroup[],
    sculptField: parseSculptField(docRaw.sculptField),
    paintField: parsePaintField(docRaw.paintField),
    ...(printSettings ? { printSettings } : {}),
  };
  // The same forward-migration every saved toy goes through, so an old or hand-edited file
  // always opens as a complete, valid document.
  let document: ClayDocument;
  try {
    document = migrateDocument(decoded);
  } catch (err) {
    throw new ProjectFileError(err instanceof Error ? err.message : NOT_A_PROJECT);
  }

  const assets: StoredMeshAsset[] = [];
  const bundled = isRecord(project.assets) ? project.assets : {};
  for (const [id, value] of Object.entries(bundled)) assets.push(parseAsset(id, value));

  const have = new Set(assets.map((a) => a.assetId));
  const missingAssetIds = [...referencedAssetIds(document)].filter((id) => !have.has(id));
  return { document, assets, missingAssetIds };
}
