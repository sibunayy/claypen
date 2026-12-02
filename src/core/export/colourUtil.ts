// Colour helpers for exporters. Zero imports from three, react, or DOM APIs.

/** sRGB 0..1 → linear 0..1 (glTF `COLOR_0` and USD `displayColor` are linear). */
export function srgbToLinear(v: number): number {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export interface QuantizedPalette {
  /** Distinct colours as 0..255 sRGB triples. */
  readonly palette: ReadonlyArray<readonly [number, number, number]>;
  /** Per-vertex palette index. */
  readonly vertexColour: Uint32Array;
}

/**
 * Quantises per-vertex sRGB colours to a palette of at most `maxColours` entries by dropping low
 * bits (8 → 3 bits per channel) until the distinct count fits. Deterministic, order of first use.
 */
export function quantizePalette(colors: Float32Array, maxColours: number = 2048): QuantizedPalette {
  const vertexCount = Math.floor(colors.length / 3);
  const to255 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  const r8 = new Uint8Array(vertexCount);
  const g8 = new Uint8Array(vertexCount);
  const b8 = new Uint8Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    r8[i] = to255(colors[i * 3] ?? 0);
    g8[i] = to255(colors[i * 3 + 1] ?? 0);
    b8[i] = to255(colors[i * 3 + 2] ?? 0);
  }

  for (let bits = 8; bits >= 1; bits--) {
    const shift = 8 - bits;
    const snap = (v: number): number => {
      if (shift === 0) return v;
      const step = 1 << shift;
      return Math.min(255, Math.round(v / step) * step);
    };
    const map = new Map<number, number>();
    const palette: Array<readonly [number, number, number]> = [];
    const vertexColour = new Uint32Array(vertexCount);
    let overflow = false;
    for (let i = 0; i < vertexCount; i++) {
      const r = snap(r8[i] ?? 0);
      const g = snap(g8[i] ?? 0);
      const b = snap(b8[i] ?? 0);
      const key = (r << 16) | (g << 8) | b;
      let idx = map.get(key);
      if (idx === undefined) {
        if (palette.length >= maxColours) {
          overflow = true;
          break;
        }
        idx = palette.length;
        map.set(key, idx);
        palette.push([r, g, b]);
      }
      vertexColour[i] = idx;
    }
    if (!overflow) {
      if (palette.length === 0) palette.push([200, 103, 56]);
      return { palette, vertexColour };
    }
  }
  return { palette: [[200, 103, 56]], vertexColour: new Uint32Array(vertexCount) };
}

export function hex2(v: number): string {
  return v.toString(16).padStart(2, '0').toUpperCase();
}
