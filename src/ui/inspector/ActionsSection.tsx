import { compiledOperation } from '../../core/document/toSceneParts';
import type { DocumentPart } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import { IconCutOut, IconDuplicate, IconMirrorX, IconRemesh, IconTrash } from '../Icons';
import styles from './Inspector.module.css';

/** Quick actions: Cut Out, Mirror X, Duplicate, Delete, Voxel Remesh. */
export function ActionsSection({ part }: { part: DocumentPart }) {
  const toggleCutOut = useDocumentStore((s) => s.toggleCutOut);
  const toggleMirror = useDocumentStore((s) => s.toggleMirror);
  const duplicatePart = useDocumentStore((s) => s.duplicatePart);
  const deleteSelectedPart = useDocumentStore((s) => s.deleteSelectedPart);
  const openTool3D = useUIStore((s) => s.openTool3D);
  const setRemeshScope = useUIStore((s) => s.setRemeshScope);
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
      <button
        type="button"
        className={`${styles.actionBtn} ${styles.fullBtn}`}
        disabled={part.locked}
        data-testid="inspector-voxel-remesh"
        title="Fuse this part into one smooth, sculptable piece"
        onClick={() => {
          setRemeshScope('selected');
          openTool3D('remesh');
        }}
      >
        <IconRemesh />
        Voxel Remesh
      </button>
    </div>
  );
}
