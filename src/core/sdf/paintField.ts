// Module seam for Milestone 4: non-destructive volumetric 3D paint strokes.
// Zero imports from three, react, or DOM APIs.

export interface PaintStroke {
  readonly id: string;
  readonly colour: readonly [number, number, number];
  readonly radius: number;
  readonly softness: number;
  readonly mirrorX: boolean;
  readonly points: Float32Array;
}

export interface PaintField {
  readonly strokes: readonly PaintStroke[];
  sampleColour(
    wx: number,
    wy: number,
    wz: number,
    baseR: number,
    baseG: number,
    baseB: number,
  ): readonly [number, number, number];
}
