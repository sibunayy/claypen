import { useEffect, useRef, useState } from 'react';
import { getCutOutWireframeParts, documentToSceneParts } from '../core/document/toSceneParts';
import type { ScenePart } from '../core/sdf/types';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import { CameraPills } from '../ui/CameraPills';
import { measurePaneInsets, type PaneInsets } from '../ui/measureObstruction';
import { SculptQuickBar } from '../ui/SculptQuickBar';
import { TransformQuickBar } from '../ui/TransformQuickBar';
import { StudioController } from './StudioController';
import { registerStudioCommands } from './studioBus';
import styles from './StudioViewport3D.module.css';

/** Shallow identity comparison: the document compiler keeps ScenePart identity stable for untouched parts. */
function sameParts(a: readonly ScenePart[], b: readonly ScenePart[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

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
  const cameraProjection = useUIStore((s) => s.cameraProjection);

  // Mount imperative WebGL2 StudioController after first paint so the warm-up
  // silhouette appears immediately without waiting for WebGL2 context creation.
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    let controller: StudioController | null = null;
    let unregisterCommands: (() => void) | null = null;
    let cancelled = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      try {
        controller = new StudioController({
          canvas,
          container: root,
          initialFinish: useDocumentStore.getState().history.present.finish,
          onPickPart: (partId) => {
            useDocumentStore.getState().selectPart(partId);
          },
          onLongPressPart: (partId, x, y) => {
            useDocumentStore.getState().selectPart(partId);
            useUIStore.getState().openContextPill(partId, x, y);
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
        unregisterCommands = registerStudioCommands({
          frameAll: () => controller?.frameAll(),
          frameSelected: () => controller?.frameSelected(),
          setViewPreset: (preset) => controller?.setViewPreset(preset),
          setProjectionMode: (mode) => controller?.setProjectionMode(mode),
          toggleProjection: () => controller?.toggleProjection(),
          setGizmoMode: (mode) => controller?.setGizmoMode(mode),
          cancelTransform: () => controller?.cancelTransform(),
          getScheduler: () => controller?.getScheduler() ?? null,
          runPrintCheck: (plate) => controller?.runPrintCheck(plate) ?? Promise.resolve(null),
          runExport: (format, options) => controller?.runExport(format, options) ?? null,
          setPrintHighlights: (report) => controller?.setPrintHighlights(report),
          capturePreviewPng: (maxSize) => controller?.capturePreviewPng(maxSize) ?? '',
          importStlBuffer: (buffer, name) => controller?.importStlBuffer(buffer, name) ?? null,
        });
        controller.setProjectionMode(useUIStore.getState().cameraProjection);
        controller.setInsets(measurePaneInsets(root));
        const state = useDocumentStore.getState();
        controller.setParts(documentToSceneParts(state.history.present), true, {
          sculptField: state.history.present.sculptField,
          paintField: state.history.present.paintField,
        });
        controller.setPickedPartId(state.selectedPartId);
        controller.setCutOutGhost(
          getCutOutWireframeParts(state.history.present, state.selectedPartId),
        );
        controller.refreshGizmo();
      } catch {
        setBuildError("Couldn't start the 3D studio");
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      unregisterCommands?.();
      controller?.dispose();
      controllerRef.current = null;
    };
  }, []);

  // Live document -> 3D. Imperative subscription (no React re-render): only geometry-affecting
  // changes (a different compiled part list) remesh; selection / finish / tool changes never do.
  useEffect(() => {
    const initial = useDocumentStore.getState();
    let lastParts: readonly ScenePart[] = documentToSceneParts(initial.history.present);
    let lastSculpt = initial.history.present.sculptField;
    let lastPaint = initial.history.present.paintField;
    let lastPatchSeq = initial.meshPatchSeq;
    let lastGhost: readonly ScenePart[] = [];
    let lastSelected: string | null = null;
    let lastSelectedIds: readonly string[] = initial.selectedIds;
    let lastFinish = initial.history.present.finish;

    return useDocumentStore.subscribe((state) => {
      const controller = controllerRef.current;
      if (!controller) return;
      const doc = state.history.present;

      const parts = documentToSceneParts(doc);
      const fieldsChanged = doc.sculptField !== lastSculpt || doc.paintField !== lastPaint;
      const patchRequested = state.meshPatchSeq !== lastPatchSeq && state.lastDirtyBounds !== null;
      lastPatchSeq = state.meshPatchSeq;

      if (!sameParts(parts, lastParts)) {
        lastParts = parts;
        lastSculpt = doc.sculptField;
        lastPaint = doc.paintField;
        controller.setParts(parts, true, {
          reframe: false,
          sculptField: doc.sculptField,
          paintField: doc.paintField,
        });
      } else if (fieldsChanged) {
        lastSculpt = doc.sculptField;
        lastPaint = doc.paintField;
        if (patchRequested && state.lastDirtyBounds) {
          // Live stroke / rollback: remesh only the chunks under the dirty region.
          controller.patchClay(parts, state.lastDirtyBounds, doc.sculptField, doc.paintField);
        } else {
          // Undo / redo / clear: region unknown, so rebuild once.
          controller.setParts(parts, true, {
            reframe: false,
            sculptField: doc.sculptField,
            paintField: doc.paintField,
          });
        }
      }

      if (state.selectedPartId !== lastSelected) {
        lastSelected = state.selectedPartId;
        controller.setPickedPartId(lastSelected);
      }
      if (state.selectedIds !== lastSelectedIds) {
        lastSelectedIds = state.selectedIds;
        controller.refreshGizmo();
      }

      const ghost = getCutOutWireframeParts(doc, state.selectedPartId);
      if (!sameParts(ghost, lastGhost)) {
        lastGhost = ghost;
        controller.setCutOutGhost(ghost);
      }

      if (doc.finish !== lastFinish) {
        lastFinish = doc.finish;
        controller.setFinish(doc.finish);
      }
    });
  }, []);

  // Tool / gizmo / projection changes are imperative too: no canvas re-render.
  useEffect(() => {
    let lastTool = useUIStore.getState().activeTool3D;
    let lastMode = useUIStore.getState().gizmoMode;
    let lastProjection = useUIStore.getState().cameraProjection;
    return useUIStore.subscribe((state) => {
      const controller = controllerRef.current;
      if (!controller) return;
      if (state.activeTool3D !== lastTool || state.gizmoMode !== lastMode) {
        lastTool = state.activeTool3D;
        lastMode = state.gizmoMode;
        controller.refreshGizmo();
      }
      if (state.cameraProjection !== lastProjection) {
        lastProjection = state.cameraProjection;
        controller.setProjectionMode(state.cameraProjection);
      }
    });
  }, []);

  // The Inspector writes finish through the UI store (bridge mirrors it into the document);
  // apply it immediately too so the switch never waits on the bridge.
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

      <CameraPills />
      <TransformQuickBar paneRef={rootRef} />
      <SculptQuickBar paneRef={rootRef} />
      <div className={`${styles.viewCaption} tabular-nums`}>
        3D Studio · {cameraProjection === 'orthographic' ? 'Orthographic' : 'Perspective'}
      </div>
    </div>
  );
}
