// Pure colour helpers shared by part colours, the 3D paint brush and the HSB / Hex picker.
// All RGB values are sRGB-normalised 0..1, exactly like `ScenePart.colour`.
// Zero imports from three, react, or DOM APIs.

export type Rgb = readonly [number, number, number];

/** Hue 0..360, saturation 0..1, brightness 0..1. */
export interface Hsb {
  readonly h: number;
  readonly s: number;
  readonly b: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function rgbToHex(rgb: Rgb): string {
  return `#${rgb
    .map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** `#RRGGBB` (the `#` is optional, case-insensitive) → RGB, or `null` when malformed. */
export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHsb(rgb: Rgb): Hsb {
  const r = clamp01(rgb[0]);
  const g = clamp01(rgb[1]);
  const b = clamp01(rgb[2]);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-9) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max <= 1e-9 ? 0 : d / max, b: max };
}

export function hsbToRgb(hsb: Hsb): Rgb {
  const h = ((hsb.h % 360) + 360) % 360;
  const s = clamp01(hsb.s);
  const v = clamp01(hsb.b);
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}
