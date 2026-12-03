import type { RefObject } from 'react';
import { useDocumentStore } from '../store/documentStore';
import { bakePartToSculpt } from '../store/meshUndo';
import { is3DContext, useUIStore } from '../store/uiStore';
import { IconMirrorX, IconPipe } from './Icons';
import { useSelectedPipe } from './inspector/PipeSection';
import { useSheetInset } from './useSheetInset';
import styles from './ToolQuickBar.module.css';

/**
 * Thumb-reach controls while the Pipe tool is live: Mirror X, and "Bake for Sculpting" once a pipe is
 * picked (its glowing dots are the knot handles), plus a one-line hint.
 */
export function PipeQuickBar({ paneRef }: { paneRef: RefObject<HTMLElement | null> }) {
  const visible = useUIStore((s) => is3DContext(s) && s.activeTool3D === 'pipe');
  const railInPane = useUIStore((s) => (s.compact ? s.compactFocus === '3d' : s.viewMode === '3d'));
  const sculptMirrorX = useUIStore((s) => s.sculptMirrorX);
  const setSculptMirrorX = useUIStore((s) => s.setSculptMirrorX);
  const toggleMirror = useDocumentStore((s) => s.toggleMirror);
  const showToast = useDocumentStore((s) => s.showToast);
  const pipe = useSelectedPipe();
  const inset = useSheetInset(paneRef);

  if (!visible) return null;
  const mirror = pipe ? pipe.mirrorX : sculptMirrorX;

  return (
    <div
      className={styles.wrap}
      data-testid="pipe-quick-bar"
      data-rail-in-pane={railInPane ? 'true' : 'false'}
      style={{ marginBottom: inset }}
    >
      <p className={styles.hint}>
        {pipe ? 'Drag a dot to reshape the pipe' : 'Drag across the clay to draw a pipe'}
      </p>
      <div className={styles.bar} role="toolbar" aria-label="Pipe options">
        <button
          type="button"
          className={`${styles.btn} ${mirror ? styles.btnOn : ''}`}
          aria-pressed={mirror}
          aria-label="Quick mirror X"
          data-testid="pipe-quick-mirror"
          onClick={() => {
            const next = !mirror;
            setSculptMirrorX(next);
            if (pipe && pipe.mirrorX !== next) toggleMirror(pipe.id);
          }}
        >
          <IconMirrorX />
          Mirror X
          <span className={`${styles.state} ${mirror ? styles.stateOn : ''}`} aria-hidden="true">
            {mirror ? 'On' : 'Off'}
          </span>
        </button>
        <button
          type="button"
          className={styles.btn}
          disabled={!pipe || pipe.locked}
          data-testid="pipe-quick-bake"
          title="Turn this pipe into clay you can sculpt"
          onClick={() => {
            if (pipe && bakePartToSculpt(pipe.id, `Bake ${pipe.name}`)) showToast('Pipe baked: ready to sculpt');
          }}
        >
          <IconPipe />
          Bake for Sculpting
        </button>
      </div>
    </div>
  );
}
