import { useEffect, useRef, useState } from 'react';
import { hexToRgb, hsbToRgb, rgbToHex, rgbToHsb, type Hsb, type Rgb } from '../../core/geometry/colour';
import { ClaySlider } from '../ClaySlider';
import styles from './Inspector.module.css';

interface ColourPickerProps {
  /** Current colour (sRGB 0..1). The picker never owns it: the caller does. */
  rgb: Rgb;
  disabled?: boolean;
  /** Fires continuously while a slider moves / on hex entry. */
  onLive: (rgb: Rgb) => void;
  /** Fires once per gesture (slider release, hex Enter / blur). */
  onCommit: () => void;
  /** Distinguishes the two pickers on screen for assistive tech. */
  label: string;
}

function sameColour(a: Rgb, b: Rgb): boolean {
  return Math.abs(a[0] - b[0]) < 0.003 && Math.abs(a[1] - b[1]) < 0.003 && Math.abs(a[2] - b[2]) < 0.003;
}

/**
 * Reusable custom colour picker: Hue / Saturation / Brightness sliders plus a Hex field. Shared by
 * the per-part Colour section and the 3D Paint brush so both satisfy "palette + full HSB/Hex".
 * Hue is remembered locally so dragging Brightness or Saturation through grey never loses it.
 */
export function ColourPicker({ rgb, disabled = false, onLive, onCommit, label }: ColourPickerProps) {
  const [hsb, setHsb] = useState<Hsb>(() => rgbToHsb(rgb));
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const lastEmitted = useRef<Rgb>(rgb);

  // Follow outside changes (a swatch tap, undo) without fighting our own slider drags.
  useEffect(() => {
    if (sameColour(rgb, lastEmitted.current)) return;
    lastEmitted.current = rgb;
    setHsb((prev) => {
      const next = rgbToHsb(rgb);
      return next.s < 0.01 || next.b < 0.01 ? { h: prev.h, s: next.s, b: next.b } : next;
    });
  }, [rgb]);

  const emit = (next: Hsb): void => {
    setHsb(next);
    const out = hsbToRgb(next);
    lastEmitted.current = out;
    onLive(out);
  };

  const hex = rgbToHex(rgb).toUpperCase();

  const applyHex = (): void => {
    if (hexDraft === null) return;
    const parsed = hexToRgb(hexDraft);
    setHexDraft(null);
    if (!parsed || sameColour(parsed, rgb)) return;
    lastEmitted.current = parsed;
    setHsb(rgbToHsb(parsed));
    onLive(parsed);
    onCommit();
  };

  return (
    <div className={styles.pickerStack} role="group" aria-label={label}>
      <div className={styles.hexRow}>
        <span className={styles.hexPreview} style={{ backgroundColor: hex }} aria-hidden="true" />
        <label className={styles.hexLabel}>
          <span className={styles.numFieldLabel}>Hex</span>
          <input
            className={`${styles.numFieldInput} tabular-nums`}
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={7}
            disabled={disabled}
            aria-label={`${label} hex code`}
            value={hexDraft ?? hex}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setHexDraft(e.target.value)}
            onBlur={applyHex}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                setHexDraft(null);
                e.currentTarget.blur();
              }
            }}
          />
        </label>
      </div>
      <ClaySlider
        label="Hue"
        value={hsb.h}
        min={0}
        max={360}
        step={1}
        decimals={0}
        unit="°"
        disabled={disabled}
        onLiveChange={(h) => emit({ ...hsb, h })}
        onCommit={onCommit}
      />
      <ClaySlider
        label="Saturation"
        value={hsb.s * 100}
        min={0}
        max={100}
        step={1}
        decimals={0}
        disabled={disabled}
        formatValue={(v) => `${Math.round(v)}%`}
        onLiveChange={(v) => emit({ ...hsb, s: v / 100 })}
        onCommit={onCommit}
      />
      <ClaySlider
        label="Brightness"
        value={hsb.b * 100}
        min={0}
        max={100}
        step={1}
        decimals={0}
        disabled={disabled}
        formatValue={(v) => `${Math.round(v)}%`}
        onLiveChange={(v) => emit({ ...hsb, b: v / 100 })}
        onCommit={onCommit}
      />
    </div>
  );
}
