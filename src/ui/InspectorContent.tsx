import { useRef } from 'react';
import { FINISH_PRESETS } from '../store/finishes';
import { useUIStore, type ClayFinishId } from '../store/uiStore';
import { IconPlus } from './Icons';
import styles from './InspectorContent.module.css';

const FINISH_LIST: readonly ClayFinishId[] = ['matte', 'glossy', 'pastel', 'ceramic'];

export function InspectorContent() {
  const inspectorTab = useUIStore((s) => s.inspectorTab);
  const setInspectorTab = useUIStore((s) => s.setInspectorTab);
  const clayFinish = useUIStore((s) => s.clayFinish);
  const setClayFinish = useUIStore((s) => s.setClayFinish);
  const pickedPartId = useUIStore((s) => s.pickedPartId);

  const inspectorTabRef = useRef<HTMLButtonElement>(null);
  const layersTabRef = useRef<HTMLButtonElement>(null);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = inspectorTab === 'inspector' ? 'layers' : 'inspector';
      setInspectorTab(next);
      (next === 'inspector' ? inspectorTabRef : layersTabRef).current?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setInspectorTab('inspector');
      inspectorTabRef.current?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      setInspectorTab('layers');
      layersTabRef.current?.focus();
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div
          className={styles.segmented}
          role="tablist"
          aria-label="Panel view"
          onKeyDown={handleTabKeyDown}
        >
          <button
            ref={inspectorTabRef}
            type="button"
            role="tab"
            id="tab-inspector"
            aria-controls="panel-inspector-body"
            aria-selected={inspectorTab === 'inspector'}
            tabIndex={inspectorTab === 'inspector' ? 0 : -1}
            className={`${styles.tabBtn} ${inspectorTab === 'inspector' ? styles.tabActive : ''}`}
            onClick={() => setInspectorTab('inspector')}
          >
            Inspector
          </button>
          <button
            ref={layersTabRef}
            type="button"
            role="tab"
            id="tab-layers"
            aria-controls="panel-inspector-body"
            aria-selected={inspectorTab === 'layers'}
            tabIndex={inspectorTab === 'layers' ? 0 : -1}
            className={`${styles.tabBtn} ${inspectorTab === 'layers' ? styles.tabActive : ''}`}
            onClick={() => setInspectorTab('layers')}
          >
            Layers
          </button>
        </div>
      </div>

      <div
        id="panel-inspector-body"
        className={styles.body}
        role="tabpanel"
        aria-labelledby={inspectorTab === 'inspector' ? 'tab-inspector' : 'tab-layers'}
      >
        {inspectorTab === 'inspector' ? (
          <div className={styles.inspectorSections}>
            <div className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionLabel} id="finish-label">
                  Finish
                </span>
                <span className={styles.sectionValue}>
                  {FINISH_PRESETS[clayFinish].label}
                </span>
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

            <div className={styles.emptyInspector}>
              {pickedPartId ? (
                <>
                  <p className={styles.emptyTitle}>Picked part</p>
                  <p className={styles.pickedPill}>{pickedPartId}</p>
                </>
              ) : (
                <>
                  <p className={styles.emptyTitle}>Nothing selected</p>
                  <p className={styles.emptyHint}>
                    Select a shape to see its roundness, thickness and colour
                  </p>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className={styles.layersTree}>
            <div className={styles.layersHeader}>
              <span className={styles.layersTitle}>Scene</span>
              <button
                type="button"
                className={styles.addBtn}
                aria-disabled="true"
                tabIndex={-1}
                title="Add layer (coming in Milestone 3)"
              >
                <IconPlus width={16} height={16} />
                <span>Add</span>
              </button>
            </div>
            <div className={styles.layersEmpty}>
              <p className={styles.emptyHint}>No shapes yet</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
