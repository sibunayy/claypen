import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SCENE } from '../core/sdf/types';
import { useUIStore } from '../store/uiStore';
import { measurePaneInsets, type PaneInsets } from '../ui/measureObstruction';
import { StudioController } from './StudioController';
import styles from './StudioViewport3D.module.css';

export function StudioViewport3D() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<StudioController | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [clayReady, setClayReady] = useState(false);
  const [warmupDismissed, setWarmupDismissed] = useState(false);
  const [insets, setInsets] = useState<PaneInsets>({ top: 0, right: 0, left: 0 });

  const panelOpen = useUIStore((s) => s.panelOpen);
  const compact = useUIStore((s) => s.compact);
  const viewMode = useUIStore((s) => s.viewMode);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const orientation = useUIStore((s) => s.orientation);
  const splitRatio = useUIStore((s) => s.splitRatio);
  const clayFinish = useUIStore((s) => s.clayFinish);
  const setPickedPartId = useUIStore((s) => s.setPickedPartId);

  // Mount imperative WebGL2 StudioController after first paint so the warm-up
  // silhouette appears immediately without waiting for WebGL2 context creation.
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    let controller: StudioController | null = null;
    let cancelled = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      try {
        controller = new StudioController({
          canvas,
          container: root,
          initialFinish: useUIStore.getState().clayFinish,
          onPickPart: (partId) => {
            useUIStore.getState().setPickedPartId(partId);
          },
          onError: (msg) => {
            setBuildError(msg);
          },
          onFirstClay: () => {
            setClayReady(true);
            try {
              if (
                typeof window.matchMedia === 'function' &&
                window.matchMedia('(prefers-reduced-motion: reduce)').matches
              ) {
                setWarmupDismissed(true);
              }
            } catch {
              // Ignore
            }
          },
        });
        controllerRef.current = controller;
        controller.setInsets(measurePaneInsets(root));
        controller.setParts(DEFAULT_SCENE, true);
      } catch {
        setBuildError("Couldn't start the 3D studio");
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      controller?.dispose();
      controllerRef.current = null;
    };
  }, [setPickedPartId]);

  // Sync finish changes imperatively without re-meshing
  useEffect(() => {
    controllerRef.current?.setFinish(clayFinish);
  }, [clayFinish]);

  // Sync unobstructed pane insets to camera view offset & clear-area fit
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const updateInsets = () => {
      const next = measurePaneInsets(root);
      controllerRef.current?.setInsets(next);
      setInsets((prev) =>
        prev.top === next.top && prev.right === next.right && prev.left === next.left ? prev : next,
      );
    };

    const id = requestAnimationFrame(updateInsets);
    const observer = new ResizeObserver(updateInsets);
    observer.observe(root);

    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
    };
  }, [panelOpen, compact, viewMode, compactFocus, orientation, splitRatio]);

  return (
    <div
      ref={rootRef}
      className={styles.root}
      data-testid="studio-pane"
      data-clay-ready={clayReady ? 'true' : 'false'}
    >
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        aria-label="3D Studio Viewport — interactive clay model"
      />

      {!warmupDismissed && (
        <div
          className={`${styles.warmupOverlay} ${clayReady ? styles.warmupHidden : ''}`}
          data-testid="warmup-silhouette"
          style={{
            paddingTop: `calc(var(--safe-top) + ${insets.top}px)`,
            paddingRight: `calc(var(--safe-right) + ${insets.right}px)`,
            paddingLeft: `calc(var(--safe-left) + ${insets.left}px)`,
          }}
          onTransitionEnd={() => {
            if (clayReady) {
              setWarmupDismissed(true);
            }
          }}
          aria-hidden="true"
        >
          <div className={styles.warmupStage}>
            <div className={styles.warmupShadow} />
            <svg
              className={styles.warmupSvg}
              viewBox="0 0 160 136"
              width="148"
              height="126"
            >
              <defs>
                <radialGradient id="warmupClayDiffuse" cx="38%" cy="32%" r="68%" fx="34%" fy="28%">
                  <stop offset="0%" stopColor="var(--clay-highlight)" />
                  <stop offset="56%" stopColor="var(--clay-mid)" />
                  <stop offset="100%" stopColor="var(--clay-shadow)" />
                </radialGradient>
              </defs>
              <path
                d="M82 14 C118 13, 144 36, 146 68 C148 98, 126 121, 84 122 C41 123, 15 103, 14 72 C13 40, 44 15, 82 14 Z"
                fill="url(#warmupClayDiffuse)"
              />
            </svg>
          </div>
        </div>
      )}

      {buildError && (
        <div className={styles.errorBanner} role="status">
          <span className={styles.errorText}>Couldn&apos;t build the clay</span>
          <button
            type="button"
            className={styles.retryBtn}
            onClick={() => {
              setBuildError(null);
              controllerRef.current?.retry();
            }}
          >
            Try again
          </button>
        </div>
      )}
      <div className={`${styles.viewCaption} tabular-nums`}>3D Studio · Perspective</div>
    </div>
  );
}
