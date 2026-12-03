import { useState } from 'react';
import { hexToRgb, rgbToHex } from '../../core/geometry/colour';
import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import { ClaySlider } from '../ClaySlider';
import { IconMirrorX } from '../Icons';
import { ColourPicker } from './ColourPicker';
import { PAINT_PALETTE } from './palette';
import styles from './Inspector.module.css';

const noop = (): void => undefined;
const FALLBACK_RGB = [0.239, 0.42, 0.51] as const;

/** 3D Paint brush: size, softness, Mirror X, the curated palette and the shared HSB / Hex picker. */
export function PaintSection() {
  const brushRadius = useUIStore((s) => s.brushRadius);
  const brushSoftness = useUIStore((s) => s.brushSoftness);
  const sculptMirrorX = useUIStore((s) => s.sculptMirrorX);
  const paintColour = useUIStore((s) => s.paintColour);
  const paintOpacity = useUIStore((s) => s.paintOpacity);
  const setPaintOpacity = useUIStore((s) => s.setPaintOpacity);
  const setBrushRadius = useUIStore((s) => s.setBrushRadius);
  const setBrushSoftness = useUIStore((s) => s.setBrushSoftness);
  const setSculptMirrorX = useUIStore((s) => s.setSculptMirrorX);
  const setPaintColour = useUIStore((s) => s.setPaintColour);
  const [customOpen, setCustomOpen] = useState(false);

  const hasPaint = useDocumentStore((s) => s.history.present.paintField.strokes.length > 0);
  const clearPaint = useDocumentStore((s) => s.clearPaint);

  const current = hexToRgb(paintColour) ?? FALLBACK_RGB;
  const matched = PAINT_PALETTE.find((sw) => sw.hex.toLowerCase() === paintColour.toLowerCase());

  return (
    <div className={styles.section} data-testid="paint-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id="paint-label">
          Paint
        </span>
        <span className={styles.sectionValue}>{matched ? matched.label : paintColour}</span>
      </div>
      <p className={styles.hint}>Drag to paint soft colour straight onto the clay. Press harder with the Pencil for deeper colour.</p>

      <div className={styles.sliderStack}>
        <ClaySlider
          label="Size"
          value={brushRadius}
          min={2}
          max={28}
          step={0.5}
          unit="mm"
          onLiveChange={setBrushRadius}
          onCommit={noop}
        />
        <ClaySlider
          label="Opacity"
          value={paintOpacity * 100}
          min={2}
          max={100}
          step={1}
          decimals={0}
          formatValue={(v) => `${Math.round(v)}%`}
          onLiveChange={(v) => setPaintOpacity(v / 100)}
          onCommit={noop}
        />
        <ClaySlider
          label="Softness"
          value={brushSoftness * 100}
          min={0}
          max={100}
          step={5}
          decimals={0}
          formatValue={(v) => `${Math.round(v)}%`}
          onLiveChange={(v) => setBrushSoftness(v / 100)}
          onCommit={noop}
        />
      </div>

      <button
        type="button"
        aria-pressed={sculptMirrorX}
        className={`${styles.actionBtn} ${styles.fullBtn} ${sculptMirrorX ? styles.actionBtnOn : ''}`}
        data-testid="inspector-mirror-x"
        onClick={() => setSculptMirrorX(!sculptMirrorX)}
      >
        <IconMirrorX />
        Mirror X
      </button>

      <div className={styles.swatchGrid} role="radiogroup" aria-label="Paint colour">
        {PAINT_PALETTE.map((sw) => {
          const active = matched?.id === sw.id;
          return (
            <button
              key={sw.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`Paint ${sw.label}`}
              title={sw.label}
              data-testid={`paint-swatch-${sw.id}`}
              className={`${styles.swatchBtn} ${active ? styles.swatchBtnActive : ''}`}
              onClick={() => setPaintColour(sw.hex)}
            >
              <span className={styles.swatchDot} style={{ backgroundColor: sw.hex }} aria-hidden="true" />
            </button>
          );
        })}
        <button
          type="button"
          aria-label="Custom paint colour"
          aria-expanded={customOpen}
          title="Custom colour"
          className={`${styles.swatchBtn} ${!matched || customOpen ? styles.swatchBtnActive : ''}`}
          onClick={() => setCustomOpen((o) => !o)}
        >
          <span className={styles.customDot} aria-hidden="true">
            <span className={styles.customCore} style={{ backgroundColor: rgbToHex(current) }} />
          </span>
        </button>
      </div>
      {customOpen && (
        <ColourPicker
          label="Paint colour"
          rgb={current}
          onLive={(rgb) => setPaintColour(rgbToHex(rgb))}
          onCommit={noop}
        />
      )}

      {hasPaint && (
        <button
          type="button"
          className={`${styles.actionBtn} ${styles.fullBtn}`}
          data-testid="clear-paint"
          onClick={clearPaint}
        >
          Clear Paint
        </button>
      )}
    </div>
  );
}
