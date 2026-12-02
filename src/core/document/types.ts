// Immutable document schema. Zero imports from three, react, or DOM APIs.

import type { PaintFieldData } from '../sdf/paintField';
import type { SculptFieldData } from '../sdf/sculptTypes';
import type { PartTransform, ScenePart, ShapeKind, ShapeParams } from '../sdf/types';

export type FinishId = 'matte' | 'glossy' | 'pastel' | 'ceramic';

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
}

export interface PartGroup {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly collapsed: boolean;
  readonly mirrorX: boolean;
}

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
}

/** Fields of a part that edits may change (never `id`). */
export type PartPatch = Partial<Omit<DocumentPart, 'id'>>;

export const DOCUMENT_VERSION = 1 as const;
