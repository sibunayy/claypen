import { useEffect, useRef } from 'react';
import type { DocumentPart } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { CLAY_SWATCHES, colourPatch, hexToRgb, rgbEqual, rgbToHex, type Rgb } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

/** Curated clay swatches + a native colour input for any custom hex. */
export function ColourSection({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const setToolOption = useDocumentStore((s) => s.setToolOption);
  const inputRef = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const name = part.name;

  const matched = CLAY_SWATCHES.find((s) => rgbEqual(s.rgb, part.colour));

  const pick = (rgb: Rgb): void => {
    edit.live(colourPatch(rgb));
    edit.commit(`Colour ${name}`);
    setToolOption('activeColour', rgb);
  };

  // The native `change` event fires when the system colour picker closes.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onChange = (): void => {
      if (!dirty.current) return;
      dirty.current = false;
      edit.commit(`Colour ${name}`);
      const rgb = hexToRgb(el.value);
      if (rgb) setToolOption('activeColour', rgb);
    };
    el.addEventListener('change', onChange);
    return () => el.removeEventListener('change', onChange);
  }, [edit, name, setToolOption]);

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
        <label
          className={`${styles.swatchBtn} ${!matched ? styles.swatchBtnActive : ''}`}
          title="Custom colour"
        >
          <span className={styles.customDot} aria-hidden="true">
            <span className={styles.customCore} style={{ backgroundColor: rgbToHex(part.colour) }} />
          </span>
          <input
            ref={inputRef}
            type="color"
            className={styles.colourInput}
            aria-label="Custom colour"
            disabled={disabled}
            value={rgbToHex(part.colour)}
            onChange={(e) => {
              const rgb = hexToRgb(e.target.value);
              if (!rgb) return;
              dirty.current = true;
              edit.live(colourPatch(rgb));
            }}
          />
        </label>
      </div>
    </div>
  );
}
