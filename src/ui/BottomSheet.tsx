import { useRef, useState, type PointerEvent } from 'react';
import { useUIStore } from '../store/uiStore';
import type { BottomSheetSnap } from '../store/splitMath';
import { InspectorContent } from './InspectorContent';
import styles from './BottomSheet.module.css';

const SNAP_FRACTIONS: Record<BottomSheetSnap, number> = {
  closed: 0,
  half: 0.46,
  full: 0.84,
};

export function BottomSheet() {
  const compact = useUIStore((s) => s.compact);
  const snap = useUIStore((s) => s.bottomSheetSnap);
  const setSnap = useUIStore((s) => s.setBottomSheetSnap);

  const [dragFraction, setDragFraction] = useState<number | null>(null);
  const dragStartRef = useRef<{ y: number; startFraction: number; moved: boolean } | null>(null);

  if (!compact || snap === 'closed') {
    return null;
  }

  const currentFraction = dragFraction ?? SNAP_FRACTIONS[snap];

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      y: e.clientY,
      startFraction: SNAP_FRACTIONS[snap],
      moved: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dy = start.y - e.clientY;
    if (Math.abs(dy) > 4) {
      start.moved = true;
    }
    const viewportH = window.innerHeight || 800;
    const next = Math.max(0, Math.min(0.9, start.startFraction + dy / viewportH));
    setDragFraction(next);
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStartRef.current = null;

    if (!start.moved) {
      setDragFraction(null);
      setSnap(snap === 'half' ? 'full' : 'half');
      return;
    }

    const finalFrac = dragFraction ?? SNAP_FRACTIONS[snap];
    setDragFraction(null);

    if (finalFrac < 0.22) {
      setSnap('closed');
    } else if (finalFrac < 0.65) {
      setSnap('half');
    } else {
      setSnap('full');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSnap('full');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSnap(snap === 'full' ? 'half' : 'closed');
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSnap('closed');
    } else if (e.key === 'End') {
      e.preventDefault();
      setSnap('full');
    }
  };

  return (
    <section
      className={`${styles.sheet} ${dragFraction !== null ? styles.dragging : ''}`}
      style={{ height: `${Math.round(currentFraction * 100)}%` }}
      aria-label="Inspector and Layers"
      data-bottom-sheet="true"
    >
      <div
        className={styles.handleZone}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleKeyDown}
        role="slider"
        aria-label="Resize Inspector sheet"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(currentFraction * 100)}
        tabIndex={0}
      >
        <div className={styles.handlePill} />
      </div>
      <div className={styles.content}>
        <InspectorContent />
      </div>
    </section>
  );
}
