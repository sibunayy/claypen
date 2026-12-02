import { useState } from 'react';
import { compiledOperation } from '../../core/document/toSceneParts';
import type { DocumentPart } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { IconChevronDown, IconChevronRight, IconCutOut, IconDuplicate, IconMirrorX, IconTrash } from '../Icons';
import { transformComponentPatch, transformComponentValue, type TransformField } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

/** Quick actions: Cut Out, Mirror X, Duplicate, Delete. */
export function ActionsSection({ part }: { part: DocumentPart }) {
  const toggleCutOut = useDocumentStore((s) => s.toggleCutOut);
  const toggleMirror = useDocumentStore((s) => s.toggleMirror);
  const duplicatePart = useDocumentStore((s) => s.duplicatePart);
  const deleteSelectedPart = useDocumentStore((s) => s.deleteSelectedPart);
  const cut = compiledOperation(part) === 'subtract';

  return (
    <div className={styles.section}>
      <div className={styles.actionGrid}>
        <button
          type="button"
          aria-pressed={cut}
          disabled={part.locked}
          className={`${styles.actionBtn} ${cut ? styles.actionBtnCut : ''}`}
          onClick={() => toggleCutOut(part.id)}
        >
          <IconCutOut />
          Cut Out
        </button>
        <button
          type="button"
          aria-pressed={part.mirrorX}
          disabled={part.locked}
          className={`${styles.actionBtn} ${part.mirrorX ? styles.actionBtnOn : ''}`}
          onClick={() => toggleMirror(part.id)}
        >
          <IconMirrorX />
          Mirror X
        </button>
        <button type="button" className={styles.actionBtn} onClick={() => duplicatePart(part.id)}>
          <IconDuplicate />
          Duplicate
        </button>
        <button
          type="button"
          className={styles.actionBtn}
          disabled={part.locked}
          title={part.locked ? 'Unlock in Layers to delete' : 'Delete'}
          onClick={deleteSelectedPart}
        >
          <IconTrash />
          Delete
        </button>
      </div>
    </div>
  );
}

const FIELDS: ReadonlyArray<{ field: TransformField; title: string; unit: string; decimals: number }> = [
  { field: 'position', title: 'Position (mm)', unit: 'mm', decimals: 1 },
  { field: 'rotation', title: 'Rotation (degrees)', unit: '°', decimals: 1 },
  { field: 'scale', title: 'Scale', unit: '×', decimals: 2 },
];

function NumField({
  label,
  value,
  decimals,
  disabled,
  onApply,
}: {
  label: string;
  value: number;
  decimals: number;
  disabled: boolean;
  onApply: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value.toFixed(decimals);
  const apply = (): void => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft.replace(',', '.'));
    setDraft(null);
    if (Number.isFinite(parsed) && parsed !== value) onApply(parsed);
  };
  return (
    <label className={styles.numField}>
      <span className={styles.numFieldLabel}>{label}</span>
      <input
        className={`${styles.numFieldInput} tabular-nums`}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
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

/** Collapsible exact numbers: Position, Rotation, Scale. */
export function PrecisionSection({ part }: { part: DocumentPart }) {
  const [open, setOpen] = useState(false);
  const edit = useEdit(part.id);

  return (
    <div className={styles.section}>
      <button
        type="button"
        className={styles.disclosure}
        aria-expanded={open}
        aria-controls={`precision-${part.id}`}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <IconChevronDown width={16} height={16} /> : <IconChevronRight width={16} height={16} />}
        Precision
      </button>
      {open && (
        <div id={`precision-${part.id}`} className={styles.sliderStack}>
          {FIELDS.map(({ field, title, decimals }) => (
            <div key={field} className={styles.precisionGroup}>
              <span className={styles.precisionTitle}>{title}</span>
              <div className={styles.numGrid}>
                {(['X', 'Y', 'Z'] as const).map((axis, i) => {
                  const idx = i as 0 | 1 | 2;
                  return (
                    <NumField
                      key={axis}
                      label={axis}
                      value={transformComponentValue(part, field, idx)}
                      decimals={decimals}
                      disabled={part.locked}
                      onApply={(v) => {
                        edit.live(transformComponentPatch(part, field, idx, v));
                        edit.commit(`${field === 'position' ? 'Move' : field === 'rotation' ? 'Rotate' : 'Scale'} ${part.name}`);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
