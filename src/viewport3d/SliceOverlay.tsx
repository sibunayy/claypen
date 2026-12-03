import { useRef } from 'react';
import { useUIStore } from '../store/uiStore';
import { removedSidePolygon, useSliceDraft } from './sliceInput';
import styles from './SliceOverlay.module.css';

/**
 * Live screen-space preview of the Slice line: a crisp dashed cut line with anchor dots, and a
 * translucent coral wash over the side that will be removed (or a neutral wash on both sides in
 * Split mode, which keeps everything). Pure SVG, `pointer-events: none`, so the canvas keeps every
 * touch; it re-renders only while the line moves.
 */
export function SliceOverlay() {
  const draft = useSliceDraft((s) => s.draft);
  const active = useUIStore((s) => s.activeTool3D === 'slice');
  const mode = useUIStore((s) => s.sliceMode);
  const flip = useUIStore((s) => s.sliceFlip);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!active) return null;
  // The <svg> stays mounted while the tool is live so its box can be measured before a drag starts.
  if (!draft) {
    return <svg ref={svgRef} className={styles.overlay} data-testid="slice-overlay" aria-hidden="true" />;
  }

  const rect = svgRef.current?.getBoundingClientRect();
  const left = rect?.left ?? 0;
  const top = rect?.top ?? 0;
  const width = rect?.width ?? 1200;
  const height = rect?.height ?? 900;
  const local = {
    ax: draft.ax - left,
    ay: draft.ay - top,
    bx: draft.bx - left,
    by: draft.by - top,
  };
  const trimSide = removedSidePolygon(local, flip, { width, height });
  const otherSide = removedSidePolygon(local, !flip, { width, height });
  const toPoints = (poly: ReadonlyArray<readonly [number, number]>): string =>
    poly.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  return (
    <svg
      ref={svgRef}
      className={styles.overlay}
      data-testid="slice-overlay"
      data-slice-mode={mode}
      aria-hidden="true"
    >
      {mode === 'trim' ? (
        <polygon className={styles.removed} points={toPoints(trimSide)} />
      ) : (
        <>
          <polygon className={styles.sideA} points={toPoints(trimSide)} />
          <polygon className={styles.sideB} points={toPoints(otherSide)} />
        </>
      )}
      <line className={styles.lineHalo} x1={local.ax} y1={local.ay} x2={local.bx} y2={local.by} />
      <line className={styles.line} x1={local.ax} y1={local.ay} x2={local.bx} y2={local.by} />
      <circle className={styles.dot} cx={local.ax} cy={local.ay} r={6} />
      <circle className={styles.dot} cx={local.bx} cy={local.by} r={6} />
    </svg>
  );
}
