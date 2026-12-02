import { useState } from 'react';
import type { DocumentPart } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { ColourPicker } from './ColourPicker';
import { CLAY_SWATCHES, colourPatch, rgbEqual, rgbToHex, type Rgb } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

/** Curated clay swatches + the shared HSB / Hex custom picker. */
export function ColourSection({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const setToolOption = useDocumentStore((s) => s.setToolOption);
  const [customOpen, setCustomOpen] = useState(false);
  const name = part.name;

  const matched = CLAY_SWATCHES.find((s) => rgbEqual(s.rgb, part.colour));

  const pick = (rgb: Rgb): void => {
    edit.live(colourPatch(rgb));
    edit.commit(`Colour ${name}`);
    setToolOption('activeColour', rgb);
  };

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id="colour-label">
          Colour
        </span>
        <span className={styles.sectionValue}>{matched ? matched.label : rgbToHex(part.colour)}</span>
      </div>
      <div className={styles.swatchGrid} role="radiogroup" aria-labelledby="colour-label">
        {CLAY_SWATCHES.map((sw) => {
          const active = matched?.id === sw.id;
          return (
            <button
              key={sw.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={sw.label}
              title={sw.label}
              disabled={disabled}
              className={`${styles.swatchBtn} ${active ? styles.swatchBtnActive : ''}`}
              onClick={() => pick(sw.rgb)}
            >
              <span
                className={styles.swatchDot}
                style={{ backgroundColor: rgbToHex(sw.rgb) }}
                aria-hidden="true"
              />
            </button>
          );
        })}
        <button
          type="button"
          aria-label="Custom colour"
          aria-expanded={customOpen}
          title="Custom colour"
          disabled={disabled}
          className={`${styles.swatchBtn} ${!matched || customOpen ? styles.swatchBtnActive : ''}`}
          onClick={() => setCustomOpen((o) => !o)}
        >
          <span className={styles.customDot} aria-hidden="true">
            <span className={styles.customCore} style={{ backgroundColor: rgbToHex(part.colour) }} />
          </span>
        </button>
      </div>
      {customOpen && (
        <ColourPicker
          label="Part colour"
          rgb={part.colour}
          disabled={disabled}
          onLive={(rgb) => edit.live(colourPatch(rgb))}
          onCommit={() => {
            edit.commit(`Colour ${name}`);
            setToolOption('activeColour', part.colour);
          }}
        />
      )}
    </div>
  );
}
