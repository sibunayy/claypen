import { useUIStore } from '../../store/uiStore';
import { IconSlice } from '../Icons';
import styles from './Inspector.module.css';

/** Inspector controls while the Slice tool is the live 3D tool: Trim | Split, Flip Side, a hint. */
export function SliceSection() {
  const mode = useUIStore((s) => s.sliceMode);
  const flip = useUIStore((s) => s.sliceFlip);
  const setMode = useUIStore((s) => s.setSliceMode);
  const toggleFlip = useUIStore((s) => s.toggleSliceFlip);

  return (
    <div className={styles.section} data-testid="slice-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>Slice</span>
        <span className={styles.sectionValue}>{mode === 'trim' ? 'Trim' : 'Split'}</span>
      </div>
      <p className={styles.hint}>Drag a line across the clay to slice</p>
      <div className={styles.segmented} role="radiogroup" aria-label="Slice mode">
        {(
          [
            ['trim', 'Trim'],
            ['split', 'Split'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mode === id}
            className={`${styles.segBtn} ${mode === id ? styles.segBtnActive : ''}`}
            data-testid={`inspector-slice-${id}`}
            onClick={() => setMode(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className={styles.hint}>
        {mode === 'trim'
          ? 'Trim cuts away the shaded side and caps the cut flat.'
          : 'Split keeps both sides as two separate pieces of clay.'}
      </p>
      <button
        type="button"
        aria-pressed={flip}
        className={`${styles.actionBtn} ${styles.fullBtn} ${flip ? styles.actionBtnOn : ''}`}
        data-testid="inspector-slice-flip"
        onClick={toggleFlip}
      >
        <IconSlice />
        Flip Side
      </button>
    </div>
  );
}
