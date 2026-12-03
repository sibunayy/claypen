// Document schema versioning + forward migration. Pure and headless: zero imports from three,
// react, react-dom or DOM APIs, so it runs identically in Vitest, the worker and the app.
//
// `migrateDocument` accepts anything that was ever persisted (an IndexedDB record, a
// `.claypen.json` document block, an older build's save) and returns a valid CURRENT
// `ClayDocument`. It never throws for merely incomplete data - missing optional fields are filled
// with friendly defaults and unusable records are dropped - and only refuses input that is not a
// document at all, or that was saved by a newer schema than this build understands.

import { EMPTY_PAINT_FIELD, type PaintFieldData } from '../sdf/paintField';
import {
  DEFAULT_SCULPT_VOXEL_SIZE,
  EMPTY_SCULPT_FIELD,
  type GrooveStroke,
  type SculptFieldData,
} from '../sdf/sculptTypes';
import type { PartOperation, PartTransform, ShapeKind, ShapeParams } from '../sdf/types';
import { DEFAULT_CLAY_COLOUR, IDENTITY_TRANSFORM, SHAPE_LABELS } from './factories';
import type {
  ClayDocument,
  DocumentPart,
  FinishId,
  PartGroup,
  PrintSettings,
} from './types';

/** The document schema this build writes and reads natively. */
export const SCHEMA_VERSION = 1 as const;

export const DEFAULT_DOCUMENT_TITLE = 'Untitled Toy';

/** Thrown when the input cannot be a ClayPen document (message is plain English). */
export class DocumentMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentMigrationError';
  }
}

const FINISHES: readonly FinishId[] = ['matte', 'glossy', 'pastel', 'ceramic', 'sculptClay'];
const SHAPE_KINDS: ReadonlySet<string> = new Set<ShapeKind>(Object.keys(SHAPE_LABELS) as ShapeKind[]);

type Vec3Tuple = [number, number, number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function asVec3(value: unknown): Vec3Tuple | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [a, b, c] = value as unknown[];
  return isFiniteNumber(a) && isFiniteNumber(b) && isFiniteNumber(c) ? [a, b, c] : null;
}

function numberOr(value: unknown, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

function normaliseTransform(raw: unknown): PartTransform {
  if (!isRecord(raw)) return IDENTITY_TRANSFORM;
  const position = asVec3(raw.position) ?? [0, 0, 0];
  const rotation = asVec3(raw.rotation) ?? [0, 0, 0];
  const scaleRaw = asVec3(raw.scale) ?? [1, 1, 1];
  const scale: Vec3Tuple = [
    scaleRaw[0] > 0 ? scaleRaw[0] : 1,
    scaleRaw[1] > 0 ? scaleRaw[1] : 1,
    scaleRaw[2] > 0 ? scaleRaw[2] : 1,
  ];
  return { position, rotation, scale };
}

function normaliseParams(raw: unknown): ShapeParams | null {
  if (!isRecord(raw)) return null;
  // The three base numbers drive every shape; the rest of the (optional) params pass through.
  return {
    ...(raw as unknown as ShapeParams),
    radius: numberOr(raw.radius, 10),
    roundness: numberOr(raw.roundness, 0),
    halfThickness: numberOr(raw.halfThickness, 5),
  };
}

function normalisePart(raw: unknown): DocumentPart | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.shape !== 'string' || !SHAPE_KINDS.has(raw.shape)) return null;
  const shape = raw.shape as ShapeKind;
  const params = normaliseParams(raw.params);
  if (!params) return null;

  const sourceKind =
    typeof raw.sourceKind === 'string' && SHAPE_KINDS.has(raw.sourceKind)
      ? (raw.sourceKind as ShapeKind)
      : shape;
  const operation: PartOperation = raw.operation === 'subtract' ? 'subtract' : 'add';
  const colour = asVec3(raw.colour) ?? DEFAULT_CLAY_COLOUR;
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name : SHAPE_LABELS[shape];

  const part: DocumentPart = {
    id: raw.id,
    name,
    visible: raw.visible !== false,
    locked: raw.locked === true,
    groupId: typeof raw.groupId === 'string' ? raw.groupId : null,
    sourceKind,
    shape,
    params,
    transform: normaliseTransform(raw.transform),
    meltRadius: Math.max(0, numberOr(raw.meltRadius, 4)),
    colour,
    operation,
    mirrorX: raw.mirrorX === true,
  };
  const withOrder = isFiniteNumber(raw.order) ? { ...part, order: raw.order } : part;
  return isFiniteNumber(raw.flattenBaseY) ? { ...withOrder, flattenBaseY: raw.flattenBaseY } : withOrder;
}

function normaliseGroup(raw: unknown, index: number): PartGroup | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name : `Group ${index + 1}`,
    visible: raw.visible !== false,
    locked: raw.locked === true,
    collapsed: raw.collapsed === true,
    mirrorX: raw.mirrorX === true,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    order: numberOr(raw.order, index),
    transform: normaliseTransform(raw.transform),
  };
}

/** Drops duplicate ids (first wins), unknown parents and parent cycles. */
function repairGroups(groups: readonly PartGroup[]): PartGroup[] {
  const seen = new Set<string>();
  const unique: PartGroup[] = [];
  for (const g of groups) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    unique.push(g);
  }
  const ids = new Set(unique.map((g) => g.id));
  const byId = new Map(unique.map((g) => [g.id, g] as const));
  return unique.map((g) => {
    if (g.parentId === null) return g;
    if (g.parentId === g.id || !ids.has(g.parentId)) return { ...g, parentId: null };
    // Walk up; a chain longer than the group count means a cycle.
    let cursor: string | null = g.parentId;
    let steps = 0;
    while (cursor !== null && steps <= unique.length) {
      cursor = byId.get(cursor)?.parentId ?? null;
      steps++;
    }
    return cursor !== null ? { ...g, parentId: null } : g;
  });
}

function normaliseSculptField(raw: unknown): SculptFieldData {
  if (!isRecord(raw)) return EMPTY_SCULPT_FIELD;
  const bricks = new Map<string, Float32Array>();
  if (raw.bricks instanceof Map) {
    for (const [key, data] of raw.bricks as Map<unknown, unknown>) {
      if (typeof key === 'string' && data instanceof Float32Array) bricks.set(key, data);
    }
  } else if (Array.isArray(raw.bricks)) {
    for (const b of raw.bricks as unknown[]) {
      if (isRecord(b) && typeof b.key === 'string' && b.data instanceof Float32Array) {
        bricks.set(b.key, b.data);
      }
    }
  }
  const grooves = Array.isArray(raw.grooves) ? (raw.grooves as GrooveStroke[]) : [];
  if (bricks.size === 0 && grooves.length === 0) return EMPTY_SCULPT_FIELD;
  const voxelSize =
    isFiniteNumber(raw.voxelSize) && raw.voxelSize > 0 ? raw.voxelSize : DEFAULT_SCULPT_VOXEL_SIZE;
  return { voxelSize, bricks, grooves };
}

function normalisePaintField(raw: unknown): PaintFieldData {
  if (!isRecord(raw) || !Array.isArray(raw.strokes) || raw.strokes.length === 0) return EMPTY_PAINT_FIELD;
  return { strokes: raw.strokes as PaintFieldData['strokes'] };
}

function normalisePrintSettings(raw: unknown): PrintSettings | undefined {
  if (!isRecord(raw)) return undefined;
  const plate = asVec3(raw.plateSizeMm);
  if (typeof raw.flattenBase !== 'boolean' || !plate) return undefined;
  return { flattenBase: raw.flattenBase, plateSizeMm: plate };
}

/**
 * Forward-migrates a persisted document of any known vintage to the current schema.
 * Schema 1 is the only version so far, so today this is a defensive normaliser; a future schema
 * adds its upgrade step above the normalisation below.
 */
export function migrateDocument(raw: unknown): ClayDocument {
  if (!isRecord(raw)) throw new DocumentMigrationError("That isn't a ClayPen toy");

  const version = raw.version ?? raw.schemaVersion;
  if (version !== undefined) {
    if (!isFiniteNumber(version) || !Number.isInteger(version)) {
      throw new DocumentMigrationError("That isn't a ClayPen toy");
    }
    if (version > SCHEMA_VERSION) {
      throw new DocumentMigrationError('This toy was saved by a newer version of ClayPen');
    }
  }

  const finish = FINISHES.includes(raw.finish as FinishId) ? (raw.finish as FinishId) : 'matte';
  const title =
    typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title.trim() : DEFAULT_DOCUMENT_TITLE;

  const groups = repairGroups(
    (Array.isArray(raw.groups) ? raw.groups : [])
      .map((g, i) => normaliseGroup(g, i))
      .filter((g): g is PartGroup => g !== null),
  );
  const groupIds = new Set(groups.map((g) => g.id));

  const seenParts = new Set<string>();
  const parts: DocumentPart[] = [];
  for (const rawPart of Array.isArray(raw.parts) ? raw.parts : []) {
    const part = normalisePart(rawPart);
    if (!part || seenParts.has(part.id)) continue;
    seenParts.add(part.id);
    parts.push(part.groupId !== null && !groupIds.has(part.groupId) ? { ...part, groupId: null } : part);
  }

  const printSettings = normalisePrintSettings(raw.printSettings);
  return {
    version: SCHEMA_VERSION,
    title,
    finish,
    parts,
    groups,
    sculptField: normaliseSculptField(raw.sculptField ?? raw.sculpt),
    paintField: normalisePaintField(raw.paintField ?? raw.paint),
    ...(printSettings ? { printSettings } : {}),
  };
}
