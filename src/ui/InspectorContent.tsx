import { useRef } from 'react';
import { getGroup } from '../core/document/hierarchy';
import { selectSelectedPart, useDocumentStore } from '../store/documentStore';
import { is3DContext, isBrushTool3D, useUIStore } from '../store/uiStore';
import type { BrushToolId } from '../viewport3d/sculptInput';
import { FinishSection } from './inspector/FinishSection';
import { GroupInspector } from './inspector/GroupInspector';
import { LayersPanel } from './inspector/LayersPanel';
import { NothingSelected, PartInspector } from './inspector/PartInspector';
import { PaintSection } from './inspector/PaintSection';
import { PipeSection } from './inspector/PipeSection';
import { RemeshSection } from './inspector/RemeshSection';
import { SculptSection } from './inspector/SculptSection';
import { SliceSection } from './inspector/SliceSection';
import styles from './InspectorContent.module.css';

/**
 * The ONE Inspector. Rendered unchanged by the desktop RightPanel and the compact BottomSheet.
 * Inspector tab: contextual sections for the selected part, then the always-available Finish.
 * Layers tab: the real part list.
 */
export function InspectorContent() {
  const inspectorTab = useUIStore((s) => s.inspectorTab);
  const setInspectorTab = useUIStore((s) => s.setInspectorTab);
  const part = useDocumentStore(selectSelectedPart);
  const group = useDocumentStore((s) => {
    const only = s.selectedIds.length === 1 ? s.selectedIds[0] : undefined;
    return only === undefined ? undefined : getGroup(s.history.present, only);
  });
  // Brush controls lead while a 3D brush is the live tool; Select / 2D context shows the part.
  const brushTool = useUIStore((s) =>
    is3DContext(s) && isBrushTool3D(s.activeTool3D) ? (s.activeTool3D as BrushToolId) : null,
  );

  // Whole-model tools (Slice, Pipe, Voxel Remesh) lead with their own section while they are live.
  const modelTool = useUIStore((s) =>
    is3DContext(s) && (s.activeTool3D === 'slice' || s.activeTool3D === 'pipe' || s.activeTool3D === 'remesh')
      ? s.activeTool3D
      : null,
  );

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
            {modelTool === 'slice' ? (
              <SliceSection />
            ) : modelTool === 'pipe' ? (
              <PipeSection />
            ) : modelTool === 'remesh' ? (
              <RemeshSection />
            ) : brushTool === 'paint' ? (
              <PaintSection />
            ) : brushTool ? (
              <SculptSection tool={brushTool} />
            ) : part ? (
              <PartInspector part={part} />
            ) : group ? (
              <GroupInspector group={group} />
            ) : (
              <NothingSelected />
            )}
            <FinishSection />
          </div>
        ) : (
          <LayersPanel />
        )}
      </div>
    </div>
  );
}
