import type { DocumentPart } from '../../core/document/types';
import type { ParametricShapeKind } from '../../core/sdf/types';
import { useDocumentStore } from '../../store/documentStore';
import { ClaySlider } from '../ClaySlider';
import { SHAPE_ICONS, SHAPE_PICKER_LABELS } from '../Icons';
import { paramsPatch, sizePatch } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

const KINDS: readonly ParametricShapeKind[] = [
  'circle',
  'roundedBox',
  'star',
  'heart',
  'egg',
  'capsule',
  'triangle',
  'drop',
  'moon',
];

/** 3×3 clay Shape picker. Picking sets the shape the next tap on the sketch will place. */
export function ShapePicker() {
  const shapeKind = useDocumentStore((s) => s.toolOptions.shapeKind);
  const setToolOption = useDocumentStore((s) => s.setToolOption);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id="shape-picker-label">
          Shape
        </span>
        <span className={styles.sectionValue}>{SHAPE_PICKER_LABELS[shapeKind]}</span>
      </div>
      <div className={styles.shapeGrid} role="radiogroup" aria-labelledby="shape-picker-label">
        {KINDS.map((kind) => {
          const Icon = SHAPE_ICONS[kind];
          const active = kind === shapeKind;
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={active}
              className={`${styles.shapeCell} ${active ? styles.shapeCellActive : ''}`}
              onClick={() => setToolOption('shapeKind', kind)}
            >
              <Icon />
              <span>{SHAPE_PICKER_LABELS[kind]}</span>
            </button>
          );
        })}
      </div>
      <p className={styles.hint}>Tap the sketch to place it, or drag to choose its size.</p>
    </div>
  );
}

/** Star placement options for the Shapes tool (before anything is selected). */
export function StarToolOptions() {
  const points = useDocumentStore((s) => s.toolOptions.starPoints);
  const inner = useDocumentStore((s) => s.toolOptions.starInnerRatio);
  const setToolOption = useDocumentStore((s) => s.setToolOption);
  return (
    <div className={styles.sliderStack}>
      <ClaySlider
        label="Points"
        value={points}
        min={3}
        max={12}
        step={1}
        decimals={0}
        onLiveChange={(v) => setToolOption('starPoints', Math.round(v))}
        onCommit={() => undefined}
      />
      <ClaySlider
        label="Inner Radius"
        value={inner * 100}
        min={20}
        max={90}
        step={1}
        decimals={0}
        unit="%"
        onLiveChange={(v) => setToolOption('starInnerRatio', v / 100)}
        onCommit={() => undefined}
      />
    </div>
  );
}

/** Size + shape-specific sliders for a selected parametric part. */
export function ParametricPartControls({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const p = part.params;
  const name = part.name;
  return (
    <div className={styles.sliderStack}>
      <ClaySlider
        label="Size"
        value={p.radius}
        min={2}
        max={60}
        step={0.5}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(sizePatch(part, v))}
        onCommit={() => edit.commit(`Resize ${name}`)}
      />
      {part.shape === 'star' && (
        <>
          <ClaySlider
            label="Points"
            value={p.points ?? 5}
            min={3}
            max={12}
            step={1}
            decimals={0}
            disabled={disabled}
            onLiveChange={(v) => edit.live(paramsPatch(part, { points: Math.round(v) }))}
            onCommit={() => edit.commit(`Points ${name}`)}
          />
          <ClaySlider
            label="Inner Radius"
            value={(p.innerRatio ?? 0.48) * 100}
            min={20}
            max={90}
            step={1}
            decimals={0}
            unit="%"
            disabled={disabled}
            onLiveChange={(v) => edit.live(paramsPatch(part, { innerRatio: v / 100 }))}
            onCommit={() => edit.commit(`Inner Radius ${name}`)}
          />
        </>
      )}
      {part.shape === 'moon' && (
        <ClaySlider
          label="Cut"
          value={p.cutOffset ?? p.radius * 0.55}
          min={0}
          max={Math.max(4, p.radius * 1.3)}
          step={0.5}
          unit="mm"
          disabled={disabled}
          onLiveChange={(v) => edit.live(paramsPatch(part, { cutOffset: v }))}
          onCommit={() => edit.commit(`Cut ${name}`)}
        />
      )}
    </div>
  );
}
