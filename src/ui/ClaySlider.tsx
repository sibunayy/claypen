import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import styles from './ClaySlider.module.css';

export interface ClaySliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  disabled?: boolean;
  /** Fires continuously while dragging (live preview, no undo entry). */
  onLiveChange: (value: number) => void;
  /** Fires ONLY on release / key-up / blur / numeric entry — one undo step per gesture. */
  onCommit: () => void;
  /** Optional custom readout (e.g. percentages). */
  formatValue?: (value: number) => string;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Tactile 44 px slider. The value pill doubles as precision entry: tap it to type an exact
 * number. Undo is committed on release, never mid-drag.
 */
export function ClaySlider({
  label,
  value,
  min,
  max,
  step = 0.1,
  unit,
  decimals = 1,
  disabled = false,
  onLiveChange,
  onCommit,
  formatValue,
}: ClaySliderProps) {
  const id = useId();
  const dirty = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const safe = Number.isFinite(value) ? value : min;
  const pct = max > min ? ((clamp(safe, min, max) - min) / (max - min)) * 100 : 0;
  const readout = formatValue
    ? formatValue(safe)
    : `${safe.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;

  const commit = (): void => {
    if (!dirty.current) return;
    dirty.current = false;
    onCommit();
  };

  const startEditing = (): void => {
    if (disabled) return;
    setDraft(safe.toFixed(decimals));
    setEditing(true);
  };

  const finishEditing = (apply: boolean): void => {
    setEditing(false);
    if (!apply) return;
    const parsed = Number.parseFloat(draft.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    onLiveChange(clamp(parsed, min, max));
    dirty.current = true;
    commit();
  };

  const onNumberKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finishEditing(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finishEditing(false);
    }
  };

  return (
    <div className={`${styles.root} ${disabled ? styles.disabled : ''}`}>
      <div className={styles.head}>
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
        {editing ? (
          <input
            className={`${styles.numInput} tabular-nums`}
            type="text"
            inputMode="decimal"
            autoFocus
            value={draft}
            aria-label={`${label} exact value${unit ? ` in ${unit}` : ''}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onNumberKey}
            onBlur={() => finishEditing(true)}
            onFocus={(e) => e.currentTarget.select()}
          />
        ) : (
          <button
            type="button"
            className={`${styles.pill} tabular-nums`}
            onClick={startEditing}
            disabled={disabled}
            aria-label={`${label}: ${readout}. Tap to type an exact value.`}
          >
            {readout}
          </button>
        )}
      </div>
      <input
        id={id}
        className={styles.range}
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamp(safe, min, max)}
        disabled={disabled}
        aria-valuetext={readout}
        style={{ '--fill': `${pct}%` } as CSSProperties}
        onChange={(e) => {
          dirty.current = true;
          onLiveChange(Number(e.target.value));
        }}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </div>
  );
}
