// Theme tokens for the canvas renderer, read once per theme change (never per frame).

export interface SketchTheme {
  bg: string;
  dot: string;
  axis: string;
  hairline: string;
  hairlineRaised: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  text: string;
  textSecondary: string;
  cutout: string;
  cutoutSoft: string;
  /** Opaque ring behind handles so they read on any clay colour. */
  handleFill: string;
  dark: boolean;
}

function read(cs: CSSStyleDeclaration, name: string, fallback: string): string {
  const v = cs.getPropertyValue(name).trim();
  return v.length > 0 ? v : fallback;
}

export function readSketchTheme(): SketchTheme {
  const cs = getComputedStyle(document.documentElement);
  const bg = read(cs, '--bg-sketch', '#131417');
  return {
    bg,
    dot: read(cs, '--sketch-dot', 'rgba(255,255,255,0.12)'),
    axis: read(cs, '--sketch-axis', 'rgba(255,255,255,0.08)'),
    hairline: read(cs, '--hairline', 'rgba(255,255,255,0.14)'),
    hairlineRaised: read(cs, '--hairline-raised', 'rgba(255,255,255,0.22)'),
    accent: read(cs, '--accent', '#D2703F'),
    accentSoft: read(cs, '--accent-soft', 'rgba(210,112,63,0.2)'),
    accentText: read(cs, '--accent-text', '#12100E'),
    text: read(cs, '--text-primary', '#F3F3F5'),
    textSecondary: read(cs, '--text-secondary', '#A6A6AE'),
    cutout: read(cs, '--cutout', '#E05A47'),
    cutoutSoft: read(cs, '--cutout-soft', 'rgba(224,90,71,0.2)'),
    handleFill: read(cs, '--surface-opaque', '#1C1D21'),
    dark: bg.toLowerCase() !== '#ffffff',
  };
}

/** sRGB-normalised [r,g,b] → CSS colour. */
export function rgbCss(rgb: readonly [number, number, number], alpha: number = 1): string {
  const c = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return alpha >= 1
    ? `rgb(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])})`
    : `rgba(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])},${alpha})`;
}
