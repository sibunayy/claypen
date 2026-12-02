import { useEffect, useState, type RefObject } from 'react';
import { is3DContext, isBrushTool3D, useUIStore } from '../store/uiStore';
import { IconMirrorX, IconSmooth } from './Icons';
import { measureBottomInset } from './measureObstruction';
import styles from './SculptQuickBar.module.css';

/**
 * Thumb-reach pill floating at the bottom-left of the 3D pane while a 3D brush is live:
 *  - Mirror X: one-tap symmetry for every brush and groove.
 *  - Quick Smooth: flips the current brush <-> Smooth (the Apple Pencil double-tap / squeeze
 *    companion for hands that can't reach the rail).
 */
export function SculptQuickBar({ paneRef }: { paneRef: RefObject<HTMLElement | null> }) {
  const visible = useUIStore((s) => is3DContext(s) && isBrushTool3D(s.activeTool3D));
  // The rail lives inside this pane only when the 3D pane is the focused / only pane.
  const railInPane = useUIStore((s) => (s.compact ? s.compactFocus === '3d' : s.viewMode === '3d'));
  const compact = useUIStore((s) => s.compact);
  const sheetSnap = useUIStore((s) => s.bottomSheetSnap);
  const mirror = useUIStore((s) => s.sculptMirrorX);
  const tool = useUIStore((s) => s.activeTool3D);
  const setMirror = useUIStore((s) => s.setSculptMirrorX);
  const toggleSecondary = useUIStore((s) => s.toggleSecondaryTool3D);

  // Lift above the compact bottom sheet so the pill is never hidden under it.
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

  const smoothing = tool === 'smooth';

  return (
    <div
      className={styles.bar}
      role="toolbar"
      aria-label="Brush quick toggles"
      data-testid="sculpt-quick-bar"
      data-rail-in-pane={railInPane ? 'true' : 'false'}
      style={{ marginBottom: sheetInset }}
    >
      <button
        type="button"
        className={`${styles.btn} ${mirror ? styles.btnOn : ''}`}
        aria-pressed={mirror}
        aria-label="Quick mirror X"
        data-testid="quick-mirror"
        onClick={() => setMirror(!mirror)}
      >
        <IconMirrorX />
        <span className={styles.label}>Mirror X</span>
        <span className={`${styles.state} ${mirror ? styles.stateOn : ''}`} aria-hidden="true">
          {mirror ? 'On' : 'Off'}
        </span>
      </button>
      <button
        type="button"
        className={`${styles.btn} ${smoothing ? styles.btnOn : ''}`}
        aria-pressed={smoothing}
        aria-label="Quick smooth"
        title="Switch to Smooth and back"
        data-testid="quick-smooth"
        onClick={toggleSecondary}
      >
        <IconSmooth />
        <span className={styles.label}>Quick Smooth</span>
      </button>
    </div>
  );
}
