import { getChildIds, isEffectivelyLocked } from '../../core/document/hierarchy';
import type { PartGroup } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { IconDuplicate, IconMirrorX, IconTrash, IconUngroup } from '../Icons';
import { PrecisionSection } from './PrecisionSection';
import styles from './Inspector.module.css';

/** What the Inspector shows when a single folder (Group) is selected. */
export function GroupInspector({ group }: { group: PartGroup }) {
  const locked = useDocumentStore((s) => isEffectivelyLocked(s.history.present, group.id));
  const count = useDocumentStore((s) => getChildIds(s.history.present, group.id).length);
  const toggleMirror = useDocumentStore((s) => s.toggleMirror);
  const duplicateSelection = useDocumentStore((s) => s.duplicateSelection);
  const ungroupSelection = useDocumentStore((s) => s.ungroupSelection);
  const deleteSelectedPart = useDocumentStore((s) => s.deleteSelectedPart);

  return (
    <>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionLabel}>Picked folder</span>
          <p className={styles.pickedPill} title={group.name} data-testid="picked-group">
            {group.name}
          </p>
        </div>
        <p className={styles.hint}>
          <span className="tabular-nums">{count}</span> {count === 1 ? 'item' : 'items'} inside. Moving the
          folder moves everything in it.
        </p>
        {locked && <p className={styles.lockedNote}>Locked. Unlock it in Layers to change it.</p>}
      </div>

      <div className={styles.section}>
        <div className={styles.actionGrid}>
          <button
            type="button"
            aria-pressed={group.mirrorX}
            disabled={locked}
            className={`${styles.actionBtn} ${group.mirrorX ? styles.actionBtnOn : ''}`}
            onClick={() => toggleMirror(group.id)}
          >
            <IconMirrorX />
            Mirror X
          </button>
          <button type="button" className={styles.actionBtn} onClick={ungroupSelection}>
            <IconUngroup />
            Ungroup
          </button>
          <button type="button" className={styles.actionBtn} onClick={duplicateSelection}>
            <IconDuplicate />
            Duplicate
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={locked}
            title={locked ? 'Unlock in Layers to delete' : 'Delete'}
            onClick={deleteSelectedPart}
          >
            <IconTrash />
            Delete
          </button>
        </div>
      </div>

      <PrecisionSection target={{ kind: 'group', group }} />
    </>
  );
}
