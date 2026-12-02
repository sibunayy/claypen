import { useEffect, useRef, useState } from 'react';
import { useDocumentStore, type View2D } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import { IconFrontView, IconSideView } from '../ui/Icons';
import { measureBottomInset, measurePaneInsets, type PaneInsets } from '../ui/measureObstruction';
import { SketchController } from './SketchController';
import styles from './SketchViewport2D.module.css';

const VIEWS: ReadonlyArray<{ id: View2D; label: string; axes: string }> = [
  { id: 'front', label: 'Front', axes: 'XY' },
  { id: 'side', label: 'Side', axes: 'ZY' },
];

/**
 * Thin React shell around the imperative `SketchController`. React renders the view switcher
 * only; the canvas, gestures and drawing never go through React state.
 */
export function SketchViewport2D() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<SketchController | null>(null);

  const panelOpen = useUIStore((s) => s.panelOpen);
  const compact = useUIStore((s) => s.compact);
  const viewMode = useUIStore((s) => s.viewMode);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const orientation = useUIStore((s) => s.orientation);
  const splitRatio = useUIStore((s) => s.splitRatio);
  const bottomSheetSnap = useUIStore((s) => s.bottomSheetSnap);
  const activeView = useDocumentStore((s) => s.activeView2d);
  const setActiveView = useDocumentStore((s) => s.setActiveView2d);

  const [insets, setInsets] = useState<PaneInsets>({ top: 0, right: 0, left: 0 });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const controller = new SketchController({ canvas, container });
    controllerRef.current = controller;
    controller.setInsets({ ...measurePaneInsets(container), bottom: measureBottomInset(container) });
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  // Keep the camera centred in the unobstructed area as chrome moves.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const next = measurePaneInsets(el);
      controllerRef.current?.setInsets({ ...next, bottom: measureBottomInset(el) });
      setInsets((prev) =>
        prev.top === next.top && prev.right === next.right && prev.left === next.left ? prev : next,
      );
    };

    const id = requestAnimationFrame(update);
    // The sheet animates its height; measure again once it has settled.
    const settle = window.setTimeout(update, 320);
    const observer = new ResizeObserver(update);
    observer.observe(el);

    return () => {
      cancelAnimationFrame(id);
      window.clearTimeout(settle);
      observer.disconnect();
    };
  }, [panelOpen, compact, viewMode, compactFocus, orientation, splitRatio, bottomSheetSnap]);

  const axes = activeView === 'front' ? 'XY' : 'ZY';
  const switcherTop = insets.top > 0 ? insets.top : 16;

  return (
    <div ref={containerRef} className={styles.root} data-testid="sketch-pane">
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        data-testid="sketch-canvas"
        role="img"
        aria-label={`2D sketch canvas, ${activeView} view`}
      />

      <div
        className={styles.switcherRow}
        style={{
          top: `calc(var(--safe-top) + ${switcherTop}px)`,
          paddingLeft: `calc(var(--safe-left) + ${insets.left}px)`,
          paddingRight: `calc(var(--safe-right) + ${insets.right}px)`,
        }}
      >
        <div className={styles.switcher} role="radiogroup" aria-label="2D view">
          {VIEWS.map((v) => {
            const active = activeView === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                className={`${styles.viewBtn} ${active ? styles.viewBtnActive : ''}`}
                onClick={() => setActiveView(v.id)}
                title={`${v.label} view (${v.axes})`}
              >
                {v.id === 'front' ? <IconFrontView /> : <IconSideView />}
                <span>{v.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className={styles.fitBtn}
          onClick={() => controllerRef.current?.fit()}
          aria-label="Fit sketch to view"
          title="Fit to view"
        >
          Fit
        </button>
      </div>

      <div className={`${styles.viewCaption} tabular-nums`}>2D Sketch · {axes} · 100 mm</div>
    </div>
  );
}
