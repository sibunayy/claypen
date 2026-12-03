import { FINISH_PRESETS } from '../../store/finishes';
import { useUIStore, type ClayFinishId } from '../../store/uiStore';
import styles from '../InspectorContent.module.css';

const FINISH_LIST: readonly ClayFinishId[] = ['matte', 'glossy', 'pastel', 'ceramic', 'sculptClay'];

/** Studio Finish: always the last section of the Inspector tab. */
export function FinishSection() {
  const clayFinish = useUIStore((s) => s.clayFinish);
  const setClayFinish = useUIStore((s) => s.setClayFinish);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id="finish-label">
          Finish
        </span>
        <span className={styles.sectionValue}>{FINISH_PRESETS[clayFinish].label}</span>
      </div>
      <div className={styles.finishGrid} role="radiogroup" aria-labelledby="finish-label">
        {FINISH_LIST.map((id) => {
          const preset = FINISH_PRESETS[id];
          const selected = clayFinish === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`${styles.finishChip} ${selected ? styles.finishChipActive : ''}`}
              onClick={() => setClayFinish(id)}
            >
              <span
                className={styles.swatch}
                style={{ backgroundColor: preset.swatchHex }}
                aria-hidden="true"
              />
              <span className={styles.finishLabel}>{preset.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
