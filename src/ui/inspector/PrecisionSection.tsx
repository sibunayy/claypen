import { useState } from 'react';
import { isEffectivelyLocked } from '../../core/document/hierarchy';
import type { DocumentPart, PartGroup } from '../../core/document/types';
import type { PartTransform } from '../../core/sdf/types';
import { useDocumentStore } from '../../store/documentStore';
import { IconChevronDown, IconChevronRight } from '../Icons';
import { transformValue, withTransformComponent, type TransformField } from './partPatches';
import styles from './Inspector.module.css';

const FIELDS: ReadonlyArray<{ field: TransformField; title: string; verb: string; decimals: number }> = [
  { field: 'position', title: 'Position (mm)', verb: 'Move', decimals: 1 },
  { field: 'rotation', title: 'Rotation (°)', verb: 'Rotate', decimals: 1 },
  { field: 'scale', title: 'Scale (×)', verb: 'Scale', decimals: 2 },
];

function NumField({
  label,
  unit,
  value,
  decimals,
  disabled,
  testId,
  onApply,
}: {
  label: string;
  unit: string;
  value: number;
  decimals: number;
  disabled: boolean;
  testId: string;
  onApply: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value.toFixed(decimals);
  const apply = (): void => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft.replace(',', '.'));
    setDraft(null);
    if (Number.isFinite(parsed) && Math.abs(parsed - value) > 1e-9) onApply(parsed);
  };
  return (
    <label className={styles.numField}>
      <span className={styles.numFieldLabel}>
        {label}
        <span className={styles.numFieldUnit}> {unit}</span>
      </span>
      <input
        className={`${styles.numFieldInput} tabular-nums`}
        type="text"
        inputMode="decimal"
        aria-label={`${testId.replace('-', ' ')} (${unit})`}
        data-testid={testId}
        disabled={disabled}
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

type PrecisionTarget =
  | { readonly kind: 'part'; readonly part: DocumentPart }
  | { readonly kind: 'group'; readonly group: PartGroup };

/**
 * Collapsible exact numbers for a selected Part or Group: Position, Rotation, Scale.
 * Collapsed by default. Each field commits ONE undo step on Enter / blur; scale is clamped to
 * 0.15–5; locked items (or items inside a locked folder) are read-only.
 */
export function PrecisionSection({ target }: { target: PrecisionTarget }) {
  const [open, setOpen] = useState(false);
  const node = target.kind === 'part' ? target.part : target.group;
  const locked = useDocumentStore((s) => isEffectivelyLocked(s.history.present, node.id));
  const updatePartLive = useDocumentStore((s) => s.updatePartLive);
  const updateGroupLive = useDocumentStore((s) => s.updateGroupLive);
  const commit = useDocumentStore((s) => s.commitPartChange);
  const nested = target.kind === 'part' ? target.part.groupId !== null : target.group.parentId !== null;
  const transform: PartTransform = node.transform;

  const apply = (field: TransformField, verb: string, index: 0 | 1 | 2, value: number): void => {
    const next = withTransformComponent(transform, field, index, value);
    if (target.kind === 'part') updatePartLive(target.part.id, { transform: next });
    else updateGroupLive(target.group.id, { transform: next });
    commit(`${verb} ${node.name}`);
  };

  return (
    <div className={styles.section} data-testid="precision-section">
      <button
        type="button"
        className={styles.disclosure}
        aria-expanded={open}
        aria-controls={`precision-${node.id}`}
        data-testid="precision-toggle"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <IconChevronDown width={16} height={16} /> : <IconChevronRight width={16} height={16} />}
        Precision
      </button>
      {open && (
        <div id={`precision-${node.id}`} className={styles.sliderStack}>
          {nested && <p className={styles.hint}>Measured inside its folder.</p>}
          {FIELDS.map(({ field, title, verb, decimals }) => (
            <div key={field} className={styles.precisionGroup}>
              <span className={styles.precisionTitle}>{title}</span>
              <div className={styles.numGrid}>
                {(['X', 'Y', 'Z'] as const).map((axis, i) => {
                  const idx = i as 0 | 1 | 2;
                  return (
                    <NumField
                      key={axis}
                      label={axis}
                      unit={field === 'position' ? 'mm' : field === 'rotation' ? '°' : '×'}
                      value={transformValue(transform, field, idx)}
                      decimals={decimals}
                      disabled={locked}
                      testId={`${field}-${axis.toLowerCase()}`}
                      onApply={(v) => apply(field, verb, idx, v)}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          {locked && <p className={styles.hint}>Locked. Unlock it in Layers to change it.</p>}
        </div>
      )}
    </div>
  );
}
