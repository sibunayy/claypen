import { isParametricKind } from '../../core/document/document';
import type { DocumentPart } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import { ActionsSection } from './ActionsSection';
import { PrecisionSection } from './PrecisionSection';
import { ClaySection } from './ClaySection';
import { ColourSection } from './ColourSection';
import { KindSection } from './KindSection';
import { ParametricPartControls, ShapePicker, StarToolOptions } from './ShapeSection';
import styles from './Inspector.module.css';

/** Everything the Inspector shows for the selected part, top to bottom. */
export function PartInspector({ part }: { part: DocumentPart }) {
  const view = useDocumentStore((s) => s.activeView2d);
  const tool = useUIStore((s) => s.activeTool2d);
  const parametric = isParametricKind(part.shape);
  const disabled = part.locked;

  return (
    <>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionLabel}>Picked part</span>
          <p className={styles.pickedPill} title={part.name}>
            {part.name}
          </p>
        </div>
        {part.locked && (
          <p className={styles.lockedNote}>Locked. Unlock it in Layers to change it.</p>
        )}
      </div>

      {tool === 'shape' && <ShapePicker />}
      {parametric && (
        <div className={styles.section}>
          <ParametricPartControls part={part} disabled={disabled} />
        </div>
      )}
      <ColourSection part={part} disabled={disabled} />
      <ClaySection part={part} view={view} disabled={disabled} />
      <KindSection part={part} disabled={disabled} />
      <ActionsSection part={part} />
      <PrecisionSection target={{ kind: 'part', part }} />
    </>
  );
}

/** Shown when nothing is selected. With the Shapes tool active the picker leads. */
export function NothingSelected() {
  const tool = useUIStore((s) => s.activeTool2d);
  const shapeKind = useDocumentStore((s) => s.toolOptions.shapeKind);
  return (
    <>
      {tool === 'shape' && (
        <>
          <ShapePicker />
          {shapeKind === 'star' && (
            <div className={styles.section}>
              <StarToolOptions />
            </div>
          )}
        </>
      )}
      <div className={styles.emptyInspector}>
        <p className={styles.emptyTitle}>Nothing selected</p>
        <p className={styles.emptyHint}>Tap a shape to see its Roundness, Thickness and colour</p>
      </div>
    </>
  );
}
