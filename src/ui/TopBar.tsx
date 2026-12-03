import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { canRedo, canUndo, peekRedoLabel, peekUndoLabel } from '../core/history/history';
import { useDocumentStore } from '../store/documentStore';
import { useGalleryStore } from '../store/galleryStore';
import { useUIStore } from '../store/uiStore';
import type { ViewMode } from '../store/splitMath';
import {
  IconExport,
  IconGallery,
  IconPanelRight,
  IconPrintCheck,
  IconRedo,
  IconSettings,
  IconUndo,
} from './Icons';
import styles from './TopBar.module.css';

const PRINT_STATUS_LABEL = {
  unknown: '',
  ok: ', ready to print',
  attention: ', needs a look',
} as const;

export function TopBar() {
  const viewMode = useUIStore((s) => s.viewMode);
  const compact = useUIStore((s) => s.compact);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const projectTitle = useDocumentStore((s) => s.history.present.title);
  const undoable = useDocumentStore((s) => canUndo(s.history));
  const redoable = useDocumentStore((s) => canRedo(s.history));
  const undoLabel = useDocumentStore((s) => peekUndoLabel(s.history));
  const redoLabel = useDocumentStore((s) => peekRedoLabel(s.history));
  const undo = useDocumentStore((s) => s.undo);
  const redo = useDocumentStore((s) => s.redo);
  const setProjectTitle = useDocumentStore((s) => s.setTitle);
  const panelOpen = useUIStore((s) => s.panelOpen);
  const bottomSheetSnap = useUIStore((s) => s.bottomSheetSnap);

  const setViewMode = useUIStore((s) => s.setViewMode);
  const setCompactFocus = useUIStore((s) => s.setCompactFocus);
  const togglePanel = useUIStore((s) => s.togglePanel);
  const setBottomSheetSnap = useUIStore((s) => s.setBottomSheetSnap);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const printCheckOpen = useUIStore((s) => s.printCheckOpen);
  const exportOpen = useUIStore((s) => s.exportOpen);
  const galleryOpen = useUIStore((s) => s.galleryOpen);
  const printStatus = useUIStore((s) => s.printStatus);
  const setPrintCheckOpen = useUIStore((s) => s.setPrintCheckOpen);
  const setExportOpen = useUIStore((s) => s.setExportOpen);

  const activeProjectId = useGalleryStore((s) => s.activeProjectId);
  const renameProject = useGalleryStore((s) => s.renameProject);
  const refreshActiveThumbnail = useGalleryStore((s) => s.refreshActiveThumbnail);
  const setGalleryOpen = useUIStore((s) => s.setGalleryOpen);

  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(projectTitle);
  const titleInputRef = useRef<HTMLInputElement>(null);
  /** One inline edit finishes exactly once (Enter, Escape or blur, whichever comes first). */
  const titleFinishedRef = useRef(true);

  const beginTitleEdit = () => {
    titleFinishedRef.current = false;
    setDraftTitle(projectTitle);
    setEditingTitle(true);
  };

  useEffect(() => {
    if (editingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle]);

  const finishTitleEdit = (commit: boolean) => {
    if (titleFinishedRef.current) return;
    titleFinishedRef.current = true;
    setEditingTitle(false);
    const next = draftTitle.trim();
    // Escape or an empty name quietly keeps the old title; nothing is lost.
    if (!commit || next.length === 0 || next === projectTitle) return;
    if (activeProjectId !== null) void renameProject(activeProjectId, next);
    else setProjectTitle(next);
  };

  const handleTitleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finishTitleEdit(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finishTitleEdit(false);
    }
  };

  const openGallery = () => {
    // Refresh the open toy's card before the sheet appears (flush + same-task thumbnail).
    void refreshActiveThumbnail();
    setGalleryOpen(true);
  };

  const isPanelActive = compact ? bottomSheetSnap !== 'closed' : panelOpen;
  const handleTogglePanel = () => {
    if (compact) {
      setBottomSheetSnap(bottomSheetSnap === 'closed' ? 'half' : 'closed');
    } else {
      togglePanel();
    }
  };

  const modes: Array<{ id: ViewMode; label: string }> = [
    { id: '2d', label: '2D' },
    { id: 'split', label: 'Split' },
    { id: '3d', label: '3D' },
  ];

  return (
    <header className={styles.wrapper}>
      <div className={styles.bar} role="toolbar" aria-label="Studio Controls" data-top-bar="true">
        {/* Left cluster */}
        <div className={styles.cluster}>
          {!compact && (
            <button
              type="button"
              className={`${styles.pillButton} ${galleryOpen ? styles.iconButtonActive : ''}`}
              aria-haspopup="dialog"
              aria-expanded={galleryOpen}
              title="My Toys"
              aria-label="My Toys"
              data-testid="my-toys-button"
              onClick={(e) => {
                // Safari doesn't focus a button on tap: do it so the sheet can hand focus back.
                e.currentTarget.focus();
                openGallery();
              }}
            >
              <IconGallery />
              <span className={styles.buttonLabel}>My Toys</span>
            </button>
          )}

          {editingTitle ? (
            <input
              ref={titleInputRef}
              type="text"
              className={styles.titleInput}
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={() => finishTitleEdit(true)}
              onKeyDown={handleTitleKeyDown}
              aria-label="Project title"
              data-testid="project-title-input"
              maxLength={48}
            />
          ) : (
            <button
              type="button"
              className={styles.titleButton}
              onClick={beginTitleEdit}
              title="Rename toy"
              aria-label={`Project title: ${projectTitle}. Tap to rename.`}
              data-testid="project-title"
            >
              <span className={styles.titleText}>{projectTitle}</span>
            </button>
          )}

          {!compact && (
            <div className={styles.iconGroup}>
              <button
                type="button"
                className={`${styles.iconButton} ${undoable ? '' : styles.inactive}`}
                aria-disabled={!undoable}
                aria-label="Undo"
                tabIndex={undoable ? 0 : -1}
                title={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
                onClick={() => undoable && undo()}
                data-testid="undo-button"
              >
                <IconUndo />
              </button>
              <button
                type="button"
                className={`${styles.iconButton} ${redoable ? '' : styles.inactive}`}
                aria-disabled={!redoable}
                aria-label="Redo"
                tabIndex={redoable ? 0 : -1}
                title={redoLabel ? `Redo ${redoLabel}` : 'Redo'}
                onClick={() => redoable && redo()}
                data-testid="redo-button"
              >
                <IconRedo />
              </button>
            </div>
          )}
        </div>

        {/* Centre: 2D | Split | 3D segmented control (or 2D | 3D in compact mode) */}
        <div
          className={styles.segmented}
          role="radiogroup"
          aria-label="Viewport mode"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            if (compact) {
              setCompactFocus(compactFocus === '2d' ? '3d' : '2d');
              return;
            }
            const idx = modes.findIndex((m) => m.id === viewMode);
            const nextIdx =
              e.key === 'ArrowRight'
                ? (idx + 1) % modes.length
                : (idx - 1 + modes.length) % modes.length;
            const nextMode = modes[nextIdx];
            if (nextMode) setViewMode(nextMode.id);
          }}
        >
          {compact ? (
            <>
              <button
                type="button"
                role="radio"
                className={`${styles.segmentBtn} ${compactFocus === '2d' ? styles.segmentActive : ''}`}
                aria-checked={compactFocus === '2d'}
                tabIndex={compactFocus === '2d' ? 0 : -1}
                onClick={() => setCompactFocus('2d')}
              >
                2D
              </button>
              <button
                type="button"
                role="radio"
                className={`${styles.segmentBtn} ${compactFocus === '3d' ? styles.segmentActive : ''}`}
                aria-checked={compactFocus === '3d'}
                tabIndex={compactFocus === '3d' ? 0 : -1}
                onClick={() => setCompactFocus('3d')}
              >
                3D
              </button>
            </>
          ) : (
            modes.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                className={`${styles.segmentBtn} ${viewMode === m.id ? styles.segmentActive : ''}`}
                aria-checked={viewMode === m.id}
                tabIndex={viewMode === m.id ? 0 : -1}
                onClick={() => setViewMode(m.id)}
              >
                {m.label}
              </button>
            ))
          )}
        </div>

        {/* Right cluster */}
        <div className={styles.cluster}>
          {!compact && (
            <>
              <button
                type="button"
                className={`${styles.iconButton} ${printCheckOpen ? styles.iconButtonActive : ''}`}
                aria-label={`Print Check${PRINT_STATUS_LABEL[printStatus]}`}
                aria-haspopup="dialog"
                aria-expanded={printCheckOpen}
                title="Print Check"
                data-print-check-button="true"
                data-print-status={printStatus}
                onClick={(e) => {
                  // Safari doesn't focus a button on tap: do it so the sheet can hand focus back.
                  e.currentTarget.focus();
                  setPrintCheckOpen(true);
                }}
              >
                <IconPrintCheck />
                {printStatus !== 'unknown' && (
                  <span className={styles.statusDot} data-status={printStatus} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className={`${styles.iconButton} ${exportOpen ? styles.iconButtonActive : ''}`}
                aria-label="Export or AR"
                aria-haspopup="dialog"
                aria-expanded={exportOpen}
                title="Export, AR & Import"
                data-export-button="true"
                onClick={(e) => {
                  e.currentTarget.focus();
                  setExportOpen(true);
                }}
              >
                <IconExport />
              </button>
            </>
          )}

          <button
            type="button"
            className={`${styles.iconButton} ${isPanelActive ? styles.iconButtonActive : ''}`}
            aria-pressed={isPanelActive}
            aria-label={isPanelActive ? 'Hide Inspector' : 'Show Inspector'}
            onClick={handleTogglePanel}
            title="Inspector & Layers"
          >
            <IconPanelRight />
          </button>

          <button
            type="button"
            className={styles.iconButton}
            aria-label="Settings and Theme"
            onClick={() => setSettingsOpen(true)}
            title="Settings & Theme"
          >
            <IconSettings />
          </button>
        </div>
      </div>
    </header>
  );
}
