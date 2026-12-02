// Brush-id dispatcher over the four stamp functions, so stores / controllers can drive any
// brush through one pure call. Zero imports from three, react, or DOM APIs.

import type { Vec3 } from '../geometry/transforms';
import {
  applyGrabStamp,
  applyPullStamp,
  applyPushStamp,
  applySmoothStamp,
} from './sculptStamps';
import type { SculptEditResult, SculptFieldData } from './sculptTypes';

export type SculptBrushId = 'pull' | 'push' | 'smooth' | 'grab';

export interface SculptStampParams {
  /** Brush centre (for `grab`: the point the clay is dragged FROM). */
  readonly center: Vec3;
  /** `grab` only: the point the clay is dragged TOWARD. */
  readonly to?: Vec3;
  readonly radius: number;
  readonly strength: number;
  readonly mirrorX: boolean;
}

export function applySculptStamp(
  field: SculptFieldData,
  tool: SculptBrushId,
  params: SculptStampParams,
): SculptEditResult {
  const { center, radius, strength, mirrorX } = params;
  switch (tool) {
    case 'pull':
      return applyPullStamp(field, center, radius, strength, mirrorX);
    case 'push':
      return applyPushStamp(field, center, radius, strength, mirrorX);
    case 'smooth':
      return applySmoothStamp(field, center, radius, strength, mirrorX);
    case 'grab':
      return applyGrabStamp(field, center, params.to ?? center, radius, strength, mirrorX);
  }
}
