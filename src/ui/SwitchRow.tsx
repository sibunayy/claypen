import styles from './SwitchRow.module.css';

interface SwitchRowProps {
  readonly label: string;
  readonly hint?: string;
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly disabled?: boolean;
  readonly testId?: string;
}

/**
 * A labelled switch whose WHOLE row is the button (≥ 44 px tall), so the 52 × 32 track is never
 * the only thing you can hit. Same switch look as Settings.
 */
export function SwitchRow({ label, hint, checked, onChange, disabled = false, testId }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={styles.row}
      data-testid={testId}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.text}>
        <span className={styles.label}>{label}</span>
        {hint && <span className={styles.hint}>{hint}</span>}
      </span>
      <span className={`${styles.track} ${checked ? styles.trackOn : ''}`} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
    </button>
  );
}
