import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { initAssetStore } from '../assets/assetStore';
import { useDocumentStore } from '../store/documentStore';
import { initDocumentSync } from '../store/documentSync';
import { is3DContext, useUIStore } from '../store/uiStore';
import {
  applyMagneticDetent,
  clampSplitRatio,
  settleSplitRatio,
  SPLIT_DETENTS,
} from '../store/splitMath';
import { tryDeleteSelectedVertex } from '../viewport2d/sketchBus';
import { SketchViewport2D } from '../viewport2d/SketchViewport2D';
import { StudioViewport3D } from '../viewport3d/StudioViewport3D';
import { studioBus } from '../viewport3d/studioBus';
import { TopBar } from './TopBar';
import { ToolRail } from './ToolRail';
import { RightPanel } from './RightPanel';
import { BottomSheet } from './BottomSheet';
import { ContextPill } from './ContextPill';
import { SettingsModal } from './SettingsModal';
import { ShortcutsModal } from './ShortcutsModal';
import { PrintCheckPopover } from './PrintCheckPopover';
import { ExportModal } from './ExportModal';
import { GalleryModal } from './GalleryModal';
import { OnboardingModal } from './OnboardingModal';
import { DropOverlay } from './DropOverlay';
import { ToastPill } from './ToastPill';
import styles from './LiveSplitView.module.css';

export function LiveSplitView() {
  const viewMode = useUIStore((s) => s.viewMode);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const splitRatio = useUIStore((s) => s.splitRatio);
  const orientation = useUIStore((s) => s.orientation);
  const compact = useUIStore((s) => s.compact);
  const theme = useUIStore((s) => s.theme);
  const reduceTransparency = useUIStore((s) => s.reduceTransparency);
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const shortcutsOpen = useUIStore((s) => s.shortcutsOpen);
  const printCheckOpen = useUIStore((s) => s.printCheckOpen);
  const exportOpen = useUIStore((s) => s.exportOpen);
  const galleryOpen = useUIStore((s) => s.galleryOpen);
  const onboardingOpen = useUIStore((s) => s.onboardingOpen);

  const setViewMode = useUIStore((s) => s.setViewMode);
  const setCompactFocus = useUIStore((s) => s.setCompactFocus);
  const setSplitRatio = useUIStore((s) => s.setSplitRatio);
  const resetSplitRatio = useUIStore((s) => s.resetSplitRatio);
  const updateContainerSize = useUIStore((s) => s.updateContainerSize);
  const setSystemReduceTransparency = useUIStore((s) => s.setSystemReduceTransparency);

  const shellRef = useRef<HTMLDivElement>(null);
  const splitAreaRef = useRef<HTMLDivElement>(null);
  const [containerExtent, setContainerExtent] = useState<{ w: number; h: number }>({
    w: 1024,
    h: 768,
  });
  const [dragging, setDragging] = useState(false);
  const [activeDetent, setActiveDetent] = useState<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const resetTimerRef = useRef<number | null>(null);

  // Sync theme & reduce-transparency attributes on <html>
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.reduceTransparency = reduceTransparency ? 'true' : 'false';
  }, [theme, reduceTransparency]);

  // Listen for OS prefers-reduced-transparency changes
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    try {
      const mq = window.matchMedia('(prefers-reduced-transparency: reduce)');
      setSystemReduceTransparency(mq.matches);
      const onChange = (e: MediaQueryListEvent) => setSystemReduceTransparency(e.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    } catch {
      return undefined;
    }
  }, [setSystemReduceTransparency]);

  // ResizeObserver on the app container (never window.innerWidth) for Stage Manager & Split View
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;

    const handleSize = (width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      setContainerExtent({ w: width, h: height });
      updateContainerSize(width, height);
    };

    const rect = el.getBoundingClientRect();
    handleSize(rect.width, rect.height);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        handleSize(width, height);
      }
    });
    observer.observe(el);

    return () => observer.disconnect();
  }, [updateContainerSize]);

  // One-time bridge: document store ⇄ UI store (finish, selection, title).
  useEffect(() => initDocumentSync(), []);

  // Hydrate imported meshes saved in IndexedDB (memory-only when storage is unavailable).
  useEffect(() => {
    void initAssetStore();
  }, []);

  // Keyboard shortcuts: 1 / 2 / 3 view modes, Cmd/Ctrl+Z undo, +Shift+Z / Ctrl+Y redo,
  // Delete / Backspace remove, Escape deselect.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || shortcutsOpen || printCheckOpen || exportOpen || galleryOpen || onboardingOpen) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey) {
        const key = e.key.toLowerCase();
        const doc = useDocumentStore.getState();
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) doc.redo();
          else doc.undo();
        } else if (key === 'y' && e.ctrlKey) {
          e.preventDefault();
          doc.redo();
        } else if (key === 'd') {
          e.preventDefault();
          doc.duplicateSelection();
          doc.showToast('Duplicated selection');
        } else if (key === 'g') {
          e.preventDefault();
          if (e.shiftKey) {
            doc.ungroupSelection();
            doc.showToast('Ungrouped');
          } else {
            doc.groupSelection();
            doc.showToast('Grouped');
          }
        }
        return;
      }
      if (e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        useUIStore.getState().toggleShortcutsOpen();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (!tryDeleteSelectedVertex()) useDocumentStore.getState().deleteSelectedPart();
        return;
      }
      if (e.key === 'Escape') {
        studioBus.cancelTransform();
        const ui = useUIStore.getState();
        if (ui.contextPill) ui.closeContextPill();
        else useDocumentStore.getState().selectPart(null);
        return;
      }

      // O toggles orthographic ↔ perspective; S or G toggles magnetic snapping.
      if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        const nextProjection =
          useUIStore.getState().cameraProjection === 'perspective' ? 'orthographic' : 'perspective';
        studioBus.setProjectionMode(nextProjection);
        useUIStore.getState().setCameraProjection(nextProjection);
        useDocumentStore
          .getState()
          .showToast(nextProjection === 'orthographic' ? 'Orthographic view' : 'Perspective view');
        return;
      }
      if (e.key === 's' || e.key === 'S' || e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        useUIStore.getState().toggleSnapEnabled();
        const on = useUIStore.getState().snapEnabled;
        useDocumentStore.getState().showToast(on ? 'Snapping on' : 'Snapping off');
        return;
      }

      // Arrow keys nudge 1 mm (Shift = 5 mm). In the Side view the horizontal axis is Z.
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const step = e.shiftKey ? 5 : 1;
        const side = useDocumentStore.getState().activeView2d === 'side';
        let dx = 0;
        let dy = 0;
        let dz = 0;
        if (e.key === 'ArrowLeft') {
          if (side) dz = -step;
          else dx = -step;
        } else if (e.key === 'ArrowRight') {
          if (side) dz = step;
          else dx = step;
        } else if (e.key === 'ArrowUp') {
          dy = step;
        } else {
          dy = -step;
        }
        e.preventDefault();
        useDocumentStore.getState().nudgeSelection(dx, dy, dz);
        return;
      }

      // [ / ] shrink / grow the sculpt or paint brush (only while 3D tools are the live ones).
      if (e.key === '[' || e.key === ']') {
        const ui = useUIStore.getState();
        if (!is3DContext(ui)) return;
        e.preventDefault();
        ui.adjustBrushRadius(e.key === ']' ? 2 : -2);
        const mm = useUIStore.getState().brushRadius;
        useDocumentStore.getState().showToast(`Brush size ${Number.isInteger(mm) ? mm : mm.toFixed(1)} mm`);
        return;
      }

      if (e.key === '1') {
        if (compact) {
          setCompactFocus('2d');
        } else {
          setViewMode('2d');
        }
      } else if (e.key === '2' && !compact) {
        setViewMode('split');
      } else if (e.key === '3') {
        if (compact) {
          setCompactFocus('3d');
        } else {
          setViewMode('3d');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    compact,
    settingsOpen,
    shortcutsOpen,
    printCheckOpen,
    exportOpen,
    galleryOpen,
    onboardingOpen,
    setCompactFocus,
    setViewMode,
  ]);

  const isPortrait = orientation === 'portrait';
  const axisSize = isPortrait ? containerExtent.h : containerExtent.w;
  const clampedRatio = clampSplitRatio(splitRatio, axisSize);

  const effectiveMode: '2d' | 'split' | '3d' = compact ? compactFocus : viewMode;
  const showDivider = effectiveMode === 'split';

  const getPane2dPercent = (): number => {
    if (effectiveMode === '2d') return 100;
    if (effectiveMode === '3d') return 0;
    return clampedRatio * 100;
  };

  const getPane3dPercent = (): number => {
    if (effectiveMode === '3d') return 100;
    if (effectiveMode === '2d') return 0;
    return (1 - clampedRatio) * 100;
  };

  const computeRawRatioFromPointer = (clientX: number, clientY: number): number => {
    const area = splitAreaRef.current;
    if (!area) return clampedRatio;
    const rect = area.getBoundingClientRect();
    if (isPortrait) {
      if (rect.height <= 0) return clampedRatio;
      return (clientY - rect.top) / rect.height;
    }
    if (rect.width <= 0) return clampedRatio;
    return (clientX - rect.left) / rect.width;
  };

  const triggerReset = () => {
    resetSplitRatio();
    setDragging(false);
    setActiveDetent(0.5);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setActiveDetent(null);
      resetTimerRef.current = null;
    }, 280);
  };

  const handleDividerPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      lastTapRef.current = 0;
      triggerReset();
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const handleDividerPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const raw = computeRawRatioFromPointer(e.clientX, e.clientY);
    const result = applyMagneticDetent(raw, axisSize);
    setSplitRatio(result.ratio, false);
    setActiveDetent(result.activeDetent);
  };

  const handleDividerPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const raw = computeRawRatioFromPointer(e.clientX, e.clientY);
    const settled = settleSplitRatio(raw, axisSize);
    setSplitRatio(settled, true);
    setDragging(false);
    setActiveDetent(null);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 0.05;
    if (
      (isPortrait && e.key === 'ArrowUp') ||
      (!isPortrait && e.key === 'ArrowLeft')
    ) {
      e.preventDefault();
      setSplitRatio(clampSplitRatio(clampedRatio - step, axisSize), true);
    } else if (
      (isPortrait && e.key === 'ArrowDown') ||
      (!isPortrait && e.key === 'ArrowRight')
    ) {
      e.preventDefault();
      setSplitRatio(clampSplitRatio(clampedRatio + step, axisSize), true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      resetSplitRatio();
    }
  };

  const pane2dPct = getPane2dPercent();
  const pane3dPct = getPane3dPercent();

  return (
    <div
      ref={shellRef}
      className={styles.shell}
      data-orientation={orientation}
      data-compact={compact ? 'true' : 'false'}
      data-mode={effectiveMode}
    >
      <TopBar />
      <RightPanel />
      <BottomSheet />
      <SettingsModal />
      <ShortcutsModal />
      <PrintCheckPopover />
      <ExportModal />
      <GalleryModal />
      <OnboardingModal />
      <DropOverlay />
      <ToastPill />
      <ContextPill />

      <main
        ref={splitAreaRef}
        className={`${styles.splitArea} ${isPortrait ? styles.portrait : styles.landscape} ${
          dragging ? styles.isDragging : ''
        }`}
      >
        <section
          className={`${styles.pane} ${effectiveMode === '3d' ? styles.paneHidden : ''}`}
          style={{
            flexBasis: `${pane2dPct}%`,
            opacity: effectiveMode === '3d' ? 0 : 1,
          }}
          aria-hidden={effectiveMode === '3d'}
        >
          <SketchViewport2D />
          {effectiveMode !== '3d' && <ToolRail />}
        </section>

        {showDivider && (
          <div
            role="separator"
            aria-label="Resize 2D and 3D split"
            aria-orientation={isPortrait ? 'horizontal' : 'vertical'}
            aria-valuemin={Math.round((220 / Math.max(axisSize, 440)) * 100)}
            aria-valuemax={Math.round((1 - 220 / Math.max(axisSize, 440)) * 100)}
            aria-valuenow={Math.round(clampedRatio * 100)}
            tabIndex={0}
            className={`${styles.divider} ${isPortrait ? styles.dividerHorizontal : styles.dividerVertical} ${
              dragging ? styles.dividerDragging : ''
            } ${activeDetent !== null ? styles.dividerSnapped : ''}`}
            style={
              isPortrait
                ? { top: `${pane2dPct}%` }
                : { left: `${pane2dPct}%` }
            }
            onPointerDown={handleDividerPointerDown}
            onPointerMove={handleDividerPointerMove}
            onPointerUp={handleDividerPointerUp}
            onPointerCancel={handleDividerPointerUp}
            onDoubleClick={triggerReset}
            onKeyDown={handleDividerKeyDown}
            data-testid="split-divider"
          >
            <div className={styles.dividerLine} />
            <div className={styles.dividerGrip} aria-hidden="true">
              <span className={styles.gripBar} />
            </div>
            {dragging && (
              <div className={styles.detentTicks} aria-hidden="true">
                {SPLIT_DETENTS.map((d) => (
                  <span
                    key={d}
                    className={`${styles.detentDot} ${
                      activeDetent === d ? styles.detentDotActive : ''
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <section
          className={`${styles.pane} ${effectiveMode === '2d' ? styles.paneHidden : ''}`}
          style={{
            flexBasis: `${pane3dPct}%`,
            opacity: effectiveMode === '2d' ? 0 : 1,
          }}
          aria-hidden={effectiveMode === '2d'}
        >
          <StudioViewport3D />
          {effectiveMode === '3d' && <ToolRail />}
        </section>
      </main>
    </div>
  );
}
