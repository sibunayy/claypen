import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import { BRUSH_LABELS, type BrushToolId } from '../../viewport3d/sculptInput';
import { ClaySlider } from '../ClaySlider';
import { IconMirrorX } from '../Icons';
import styles from './Inspector.module.css';

const BRUSH_HINTS: Readonly<Record<Exclude<BrushToolId, 'paint'>, string>> = {
  pull: 'Drag over the clay to build it outward.',
  push: 'Drag over the clay to press it inward.',
  smooth: 'Drag to relax bumps and soften sharp spots.',
  grab: 'Press on the clay and drag to move a soft lump of it.',
  groove: 'Draw a crease for fur lines, seams or a smile.',
};

export type SculptBrushId = Exclude<BrushToolId, 'paint'>;

const noop = (): void => undefined;

/** Brush controls while a sculpt brush (Pull, Push, Smooth, Grab) or Groove is the live 3D tool. */
export function SculptSection({ tool }: { tool: SculptBrushId }) {
  const brushRadius = useUIStore((s) => s.brushRadius);
  const brushStrength = useUIStore((s) => s.brushStrength);
  const grooveWidth = useUIStore((s) => s.grooveWidth);
  const grooveDepth = useUIStore((s) => s.grooveDepth);
  const grooveProfile = useUIStore((s) => s.grooveProfile);
  const sculptMirrorX = useUIStore((s) => s.sculptMirrorX);
  const setBrushRadius = useUIStore((s) => s.setBrushRadius);
  const setBrushStrength = useUIStore((s) => s.setBrushStrength);
  const setGrooveWidth = useUIStore((s) => s.setGrooveWidth);
  const setGrooveDepth = useUIStore((s) => s.setGrooveDepth);
  const setGrooveProfile = useUIStore((s) => s.setGrooveProfile);
  const setSculptMirrorX = useUIStore((s) => s.setSculptMirrorX);

  const hasSculpt = useDocumentStore((s) => {
    const f = s.history.present.sculptField;
    return f.bricks.size > 0 || f.grooves.length > 0;
  });
  const clearSculpt = useDocumentStore((s) => s.clearSculpt);

  return (
    <div className={styles.section} data-testid="sculpt-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id="brush-label">
          {BRUSH_LABELS[tool]}
        </span>
        <span className={styles.sectionValue}>{sculptMirrorX ? 'Mirror X on' : 'Mirror X off'}</span>
      </div>
      <p className={styles.hint}>{BRUSH_HINTS[tool]}</p>

      {tool === 'groove' ? (
        <div className={styles.sliderStack}>
          <ClaySlider
            label="Width"
            value={grooveWidth}
            min={1.5}
            max={12}
            step={0.5}
            unit="mm"
            onLiveChange={setGrooveWidth}
            onCommit={noop}
          />
          <ClaySlider
            label="Depth"
            value={grooveDepth}
            min={0.8}
            max={8}
            step={0.2}
            unit="mm"
            onLiveChange={setGrooveDepth}
            onCommit={noop}
          />
          <div className={styles.segmented} role="radiogroup" aria-label="Groove profile">
            {(
              [
                ['v', 'V Sharp'],
                ['u', 'U Soft'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={grooveProfile === id}
                className={`${styles.segBtn} ${grooveProfile === id ? styles.segBtnActive : ''}`}
                onClick={() => setGrooveProfile(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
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
            label="Strength"
            value={brushStrength * 100}
            min={10}
            max={100}
            step={5}
            decimals={0}
            formatValue={(v) => `${Math.round(v)}%`}
            onLiveChange={(v) => setBrushStrength(v / 100)}
            onCommit={noop}
          />
        </div>
      )}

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

      {hasSculpt && (
        <button
          type="button"
          className={`${styles.actionBtn} ${styles.fullBtn}`}
          data-testid="reset-sculpt"
          onClick={clearSculpt}
        >
          Reset Sculpt
        </button>
      )}
    </div>
  );
}
