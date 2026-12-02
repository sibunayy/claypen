import { nextPartId, nextPartName } from '../../core/document/document';
import { createShapePart, SHAPE_LABELS } from '../../core/document/factories';
import { compiledOperation } from '../../core/document/toSceneParts';
import { useDocumentStore } from '../../store/documentStore';
import {
  IconCutOut,
  IconEye,
  IconEyeOff,
  IconLock,
  IconMirrorX,
  IconPlus,
  IconTrash,
  IconUnlock,
} from '../Icons';
import { rgbToHex } from './partPatches';
import styles from './Inspector.module.css';

/** The real part list: top of the stack first. */
export function LayersPanel() {
  const parts = useDocumentStore((s) => s.history.present.parts);
  const selectedId = useDocumentStore((s) => s.selectedPartId);
  const selectPart = useDocumentStore((s) => s.selectPart);
  const toggleVisible = useDocumentStore((s) => s.toggleVisible);
  const toggleLocked = useDocumentStore((s) => s.toggleLocked);
  const deleteSelectedPart = useDocumentStore((s) => s.deleteSelectedPart);
  const addPart = useDocumentStore((s) => s.addPart);

  const addShape = (): void => {
    const state = useDocumentStore.getState();
    const doc = state.history.present;
    const kind = state.toolOptions.shapeKind;
    addPart(
      createShapePart(
        kind,
        {
          id: nextPartId(doc, kind),
          name: nextPartName(doc, SHAPE_LABELS[kind]),
          position: [0, 22, 0],
          colour: state.toolOptions.activeColour,
        },
        { size: 14, starPoints: state.toolOptions.starPoints, starInnerRatio: state.toolOptions.starInnerRatio },
      ),
    );
  };

  const ordered = parts.slice().reverse();

  return (
    <div className={styles.layersTree}>
      <div className={styles.layersHeader}>
        <span className={styles.layersTitle}>Scene</span>
        <button type="button" className={styles.addBtn} onClick={addShape}>
          <IconPlus width={16} height={16} />
          <span>Add Shape</span>
        </button>
      </div>
      {ordered.length === 0 ? (
        <div className={styles.layersEmpty}>
          <p className={styles.emptyHint}>No shapes yet. Tap Add Shape to start.</p>
        </div>
      ) : (
        <ul className={styles.layerList} data-testid="layers-list" aria-label="Shapes in this toy">
          {ordered.map((part) => {
            const selected = part.id === selectedId;
            const cut = compiledOperation(part) === 'subtract';
            return (
              <li
                key={part.id}
                data-testid="layer-row"
                className={`${styles.layerRow} ${selected ? styles.layerRowSelected : ''} ${
                  part.visible ? '' : styles.layerHidden
                }`}
              >
                <button
                  type="button"
                  className={styles.layerMain}
                  aria-current={selected}
                  onClick={() => selectPart(part.id)}
                >
                  <span
                    className={styles.layerDot}
                    style={{ backgroundColor: rgbToHex(part.colour) }}
                    aria-hidden="true"
                  />
                  <span className={styles.layerName}>{part.name}</span>
                  {cut && (
                    <span className={`${styles.layerTag} ${styles.layerTagCut}`} title="Cut Out">
                      <IconCutOut width={14} height={14} />
                      <span className={styles.srOnly}>Cut Out</span>
                    </span>
                  )}
                  {part.mirrorX && (
                    <span className={styles.layerTag} title="Mirror">
                      <IconMirrorX width={14} height={14} />
                      <span className={styles.srOnly}>Mirror</span>
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={`${styles.layerBtn} ${part.visible ? '' : styles.layerBtnOn}`}
                  aria-pressed={!part.visible}
                  aria-label={part.visible ? `Hide ${part.name}` : `Show ${part.name}`}
                  onClick={() => toggleVisible(part.id)}
                >
                  {part.visible ? <IconEye /> : <IconEyeOff />}
                </button>
                <button
                  type="button"
                  className={`${styles.layerBtn} ${part.locked ? styles.layerBtnOn : ''}`}
                  aria-pressed={part.locked}
                  aria-label={part.locked ? `Unlock ${part.name}` : `Lock ${part.name}`}
                  onClick={() => toggleLocked(part.id)}
                >
                  {part.locked ? <IconLock /> : <IconUnlock />}
                </button>
                {selected && (
                  <button
                    type="button"
                    className={styles.layerBtn}
                    aria-label={`Delete ${part.name}`}
                    disabled={part.locked}
                    onClick={deleteSelectedPart}
                  >
                    <IconTrash />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
