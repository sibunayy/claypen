import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SCENE } from '../core/sdf/types';
import { useUIStore } from '../store/uiStore';
import { measurePaneInsets } from '../ui/measureObstruction';
import { StudioController } from './StudioController';
import styles from './StudioViewport3D.module.css';

export function StudioViewport3D() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<StudioController | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);

  const panelOpen = useUIStore((s) => s.panelOpen);
  const compact = useUIStore((s) => s.compact);
  const viewMode = useUIStore((s) => s.viewMode);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const orientation = useUIStore((s) => s.orientation);
  const splitRatio = useUIStore((s) => s.splitRatio);
  const clayFinish = useUIStore((s) => s.clayFinish);
  const setPickedPartId = useUIStore((s) => s.setPickedPartId);

  // Mount imperative WebGL2 StudioController once; never unmount on mode switch
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    let controller: StudioController | null = null;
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
      });
      controllerRef.current = controller;
      controller.setParts(DEFAULT_SCENE, true);
    } catch {
      setBuildError("Couldn't start the 3D studio");
    }

    return () => {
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
      const insets = measurePaneInsets(root);
      controllerRef.current?.setInsets(insets);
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
    <div ref={rootRef} className={styles.root} data-testid="studio-pane">
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        aria-label="3D Studio Viewport — interactive clay model"
      />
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
