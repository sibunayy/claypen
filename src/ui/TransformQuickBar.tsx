import { useEffect, useState, type RefObject } from 'react';
import { is3DContext, useUIStore, type GizmoMode, type SnapGridMm } from '../store/uiStore';
import { IconMagnet } from './Icons';
import { measureBottomInset } from './measureObstruction';
import styles from './TransformQuickBar.module.css';

const MODES: ReadonlyArray<{ id: GizmoMode; label: string }> = [
  { id: 'move', label: 'Move' },
  { id: 'rotate', label: 'Rotate' },
  { id: 'scale', label: 'Scale' },
  { id: 'scaleNonUniform', label: 'Axis Scale' },
];

const GRIDS: ReadonlyArray<SnapGridMm> = [1, 5, 10];

/**
 * Thumb-reach pill floating at the bottom-left of the 3D pane while the Transform tool is live:
 * gizmo mode (Move / Rotate / Scale / Axis Scale), magnetic Snap, and the grid step it snaps to.
 * Mirrors `SculptQuickBar` so the two never share the pane at once.
 */
export function TransformQuickBar({ paneRef }: { paneRef: RefObject<HTMLElement | null> }) {
  const visible = useUIStore((s) => is3DContext(s) && s.activeTool3D === 'transform');
  const railInPane = useUIStore((s) => (s.compact ? s.compactFocus === '3d' : s.viewMode === '3d'));
  const compact = useUIStore((s) => s.compact);
  const sheetSnap = useUIStore((s) => s.bottomSheetSnap);
  const mode = useUIStore((s) => s.gizmoMode);
  const snapEnabled = useUIStore((s) => s.snapEnabled);
  const gridMm = useUIStore((s) => s.snapGridMm);
  const setMode = useUIStore((s) => s.setGizmoMode);
  const setSnapEnabled = useUIStore((s) => s.setSnapEnabled);
  const setGridMm = useUIStore((s) => s.setSnapGridMm);

  const [sheetInset, setSheetInset] = useState(0);
  useEffect(() => {
    if (!compact) {
      setSheetInset(0);
      return;
    }
    const id = requestAnimationFrame(() => setSheetInset(measureBottomInset(paneRef.current)));
    return () => cancelAnimationFrame(id);
  }, [compact, sheetSnap, paneRef]);

  if (!visible) return null;

  return (
    <div
      className={styles.bar}
      role="toolbar"
      aria-label="Transform quick bar"
      data-testid="transform-quick-bar"
      data-rail-in-pane={railInPane ? 'true' : 'false'}
      style={{ marginBottom: sheetInset }}
    >
      <div className={styles.modeGroup} role="radiogroup" aria-label="Transform mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`${styles.modeBtn} ${mode === m.id ? styles.modeBtnOn : ''}`}
            aria-pressed={mode === m.id}
            aria-label={`${m.label} transform`}
            data-testid={`transform-mode-${m.id}`}
            onClick={() => setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={`${styles.btn} ${snapEnabled ? styles.btnOn : ''}`}
        aria-pressed={snapEnabled}
        aria-label="Toggle snapping"
        data-testid="snap-toggle"
        onClick={() => setSnapEnabled(!snapEnabled)}
      >
        <IconMagnet />
        <span className={styles.label}>Snap</span>
        <span className={`${styles.state} ${snapEnabled ? styles.stateOn : ''}`} aria-hidden="true">
          {snapEnabled ? 'On' : 'Off'}
        </span>
      </button>

      <div className={styles.gridGroup} role="radiogroup" aria-label="Snap grid step">
        {GRIDS.map((g) => (
          <button
            key={g}
            type="button"
            className={`${styles.gridBtn} ${gridMm === g ? styles.gridBtnOn : ''}`}
            aria-pressed={gridMm === g}
            aria-label={`${g} millimetre grid`}
            data-testid={`grid-step-${g}`}
            onClick={() => setGridMm(g)}
          >
            {g}
            <span className={styles.gridUnit}>mm</span>
          </button>
        ))}
      </div>
    </div>
  );
}
