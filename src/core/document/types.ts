// Immutable document schema. Zero imports from three, react, or DOM APIs.

import type { PaintFieldData } from '../sdf/paintField';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { PartTransform, ScenePart, ShapeKind, ShapeParams } from '../sdf/types';

export type FinishId = 'matte' | 'glossy' | 'pastel' | 'ceramic' | 'sculptClay';

/**
 * An editable part: a `ScenePart` (what the SDF/worker consumes) plus editor metadata.
 * `shape` is the CURRENT evaluated kind; `sourceKind` remembers the kind the part was
 * originally authored as (e.g. a Star that was later converted to an editable `freehand`).
 * Parts are immutable records: edits create a new part object and leave siblings untouched,
 * which is what makes structural-sharing undo/redo cheap.
 */
export interface DocumentPart extends ScenePart {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly groupId: string | null;
  readonly sourceKind: ShapeKind;
  readonly params: ShapeParams;
  readonly transform: PartTransform;
  readonly meltRadius: number;
  readonly colour: readonly [number, number, number];
  readonly mirrorX: boolean;
  /**
   * Explicit sibling position among the children of `groupId` (parts and groups interleaved).
   * Absent until the first structural / reorder edit; then the array index is the fallback.
   * Array order of `ClayDocument.parts` stays the SDF stacking order (cut-outs apply to what is above).
   */
  readonly order?: number;
}

/**
 * A folder node. Groups nest via `parentId`; `transform` is LOCAL to the parent group (or the
 * world when `parentId` is null) and moves / rotates / scales every descendant with it.
 */
export interface PartGroup {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly collapsed: boolean;
  readonly mirrorX: boolean;
  readonly parentId: string | null;
  /** Sibling position among the children of `parentId` (lower = earlier in the Layer Shelf). */
  readonly order: number;
  readonly transform: PartTransform;
}

/** Per-document 3D-print preferences (Print Check popover / exports). */
export interface PrintSettings {
  /** Clip a flat bottom at Y = 0 so the toy sits firmly on the print bed. */
  readonly flattenBase: boolean;
  /** Build plate size in mm [X, Y (height), Z]. */
  readonly plateSizeMm: readonly [number, number, number];
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  flattenBase: false,
  plateSizeMm: [100, 100, 100],
};

export interface ClayDocument {
  readonly version: 1;
  readonly title: string;
  readonly finish: FinishId;
  readonly parts: readonly DocumentPart[];
  readonly groups: readonly PartGroup[];
  /** Sparse volumetric sculpt displacement + groove carves (copy-on-write, shared across undo). */
  readonly sculptField: SculptFieldData;
  /** Non-destructive volumetric colour strokes, sampled at meshing time. */
  readonly paintField: PaintFieldData;
  /** Optional print preferences; absent = `DEFAULT_PRINT_SETTINGS` (old documents stay valid). */
  readonly printSettings?: PrintSettings;
}

/** Print settings with defaults applied. */
export function getPrintSettings(doc: ClayDocument): PrintSettings {
  return doc.printSettings ?? DEFAULT_PRINT_SETTINGS;
}

/** Fields of a part that edits may change (never `id`). */
export type PartPatch = Partial<Omit<DocumentPart, 'id'>>;

export const DOCUMENT_VERSION = 1 as const;
