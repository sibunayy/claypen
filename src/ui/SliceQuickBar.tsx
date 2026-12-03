import type { RefObject } from 'react';
import { is3DContext, useUIStore } from '../store/uiStore';
import { IconSlice } from './Icons';
import { useSheetInset } from './useSheetInset';
import styles from './ToolQuickBar.module.css';

/**
 * Thumb-reach controls while the Slice tool is live: Trim | Split, Flip Side, and a one-line hint.
 * Trim cuts away the shaded side; Split keeps both pieces as separate clay.
 */
export function SliceQuickBar({ paneRef }: { paneRef: RefObject<HTMLElement | null> }) {
  const visible = useUIStore((s) => is3DContext(s) && s.activeTool3D === 'slice');
  const railInPane = useUIStore((s) => (s.compact ? s.compactFocus === '3d' : s.viewMode === '3d'));
  const mode = useUIStore((s) => s.sliceMode);
  const flip = useUIStore((s) => s.sliceFlip);
  const setMode = useUIStore((s) => s.setSliceMode);
  const toggleFlip = useUIStore((s) => s.toggleSliceFlip);
  const inset = useSheetInset(paneRef);

  if (!visible) return null;

  return (
    <div
      className={styles.wrap}
      data-testid="slice-quick-bar"
      data-rail-in-pane={railInPane ? 'true' : 'false'}
      style={{ marginBottom: inset }}
    >
      <p className={styles.hint}>Drag a line across the clay to slice</p>
      <div className={styles.bar} role="toolbar" aria-label="Slice options">
        <div className={styles.segment} role="radiogroup" aria-label="Slice mode">
          {(
            [
              ['trim', 'Trim'],
              ['split', 'Split'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              className={`${styles.btn} ${mode === id ? styles.btnOn : ''}`}
              data-testid={`slice-mode-${id}`}
              title={id === 'trim' ? 'Cut away the shaded side' : 'Keep both sides as separate pieces'}
              onClick={() => setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`${styles.btn} ${flip ? styles.btnOn : ''}`}
          aria-pressed={flip}
          data-testid="slice-flip"
          title="Swap which side is cut away"
          onClick={toggleFlip}
        >
          <IconSlice />
          Flip Side
        </button>
      </div>
    </div>
  );
}
