import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { STARTER_PRESETS } from '../core/presets/starterPresets';
import { importFileViaStudio } from '../io/importFile';
import { useGalleryStore } from '../store/galleryStore';
import { useUIStore } from '../store/uiStore';
import type { ProjectSummary } from '../storage/projectStorage';
import { IconClose, IconDuplicate, IconImport, IconPencil, IconTrash } from './Icons';
import { PresetGlyph } from './PresetGlyphs';
import { formatToyDate } from './toyDate';
import { useDialogA11y } from './useDialogA11y';
import styles from './GalleryModal.module.css';

const MAX_TITLE_LENGTH = 48;

/** A calm clay-plate drawing for toys that have no thumbnail yet (or an empty plate). */
function PlateArt() {
  return (
    <svg className={styles.plateArt} viewBox="0 0 96 64" aria-hidden="true">
      <ellipse cx="48" cy="46" rx="30" ry="9" className={styles.plateShadow} />
      <rect x="22" y="14" width="52" height="30" rx="12" className={styles.plateBody} />
      <path d="M40 29h16M48 21v16" className={styles.platePlus} />
    </svg>
  );
}

/**
 * My Toys: start from a Starter Preset, reopen any saved toy, rename it right on its card,
 * duplicate it, or delete it with a two-step confirmation (never a browser `confirm()`).
 */
export function GalleryModal() {
  const open = useUIStore((s) => s.galleryOpen);
  const setOpen = useUIStore((s) => s.setGalleryOpen);

  const projects = useGalleryStore((s) => s.projects);
  const activeProjectId = useGalleryStore((s) => s.activeProjectId);
  const openProject = useGalleryStore((s) => s.openProject);
  const createFromPreset = useGalleryStore((s) => s.createFromPreset);
  const renameProject = useGalleryStore((s) => s.renameProject);
  const duplicateProject = useGalleryStore((s) => s.duplicateProject);
  const deleteProject = useGalleryStore((s) => s.deleteProject);
  const refreshProjects = useGalleryStore((s) => s.refreshProjects);

  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameFinishedRef = useRef(false);
  const mountedRef = useRef(true);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Fresh list every time the gallery opens; inline edits never carry over between visits.
  useEffect(() => {
    if (!open) return;
    void refreshProjects();
    setRenamingId(null);
    setConfirmDeleteId(null);
    setBusy(false);
  }, [open, refreshProjects]);

  const close = useCallback(() => setOpen(false), [setOpen]);

  // Escape peels back an inline rename / delete confirmation before it closes the whole sheet.
  const handleEscape = useCallback(() => {
    if (renamingId !== null) {
      renameFinishedRef.current = true;
      setRenamingId(null);
    } else if (confirmDeleteId !== null) {
      setConfirmDeleteId(null);
    } else {
      close();
    }
  }, [renamingId, confirmDeleteId, close]);
  useDialogA11y(open, dialogRef, handleEscape);

  useEffect(() => {
    if (renamingId === null) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  if (!open) return null;

  const handleBackdrop = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) close();
  };

  const run = async (task: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const startFromPreset = (presetId: string): void => {
    void run(async () => {
      const id = await createFromPreset(presetId);
      if (id !== null) close();
    });
  };

  const openToy = (project: ProjectSummary): void => {
    if (renamingId !== null || confirmDeleteId !== null) return;
    void run(async () => {
      const ok = await openProject(project.id);
      if (ok) close();
    });
  };

  const beginRename = (project: ProjectSummary): void => {
    setConfirmDeleteId(null);
    renameFinishedRef.current = false;
    setRenameDraft(project.title);
    setRenamingId(project.id);
  };

  const finishRename = (project: ProjectSummary, commit: boolean): void => {
    if (renameFinishedRef.current) return;
    renameFinishedRef.current = true;
    setRenamingId(null);
    const next = renameDraft.trim();
    // An empty name quietly keeps the old one.
    if (commit && next.length > 0 && next !== project.title) void renameProject(project.id, next);
  };

  const onRenameKey = (e: KeyboardEvent<HTMLInputElement>, project: ProjectSummary): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finishRename(project, true);
    }
  };

  const onPickFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await run(async () => {
      const outcome = await importFileViaStudio(file);
      if (outcome.kind === 'stl' || outcome.kind === 'project') close();
    });
  };

  return (
    <div className={styles.backdrop} onClick={handleBackdrop} data-testid="gallery-backdrop">
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gallery-modal-title"
        data-testid="gallery-modal"
        aria-busy={busy}
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id="gallery-modal-title" className={styles.title}>
              My Toys
            </h2>
            <p className={styles.subtitle}>Saved on this device · no account needed</p>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.pillBtn}
              onClick={() => fileInputRef.current?.click()}
              data-testid="gallery-open-file"
            >
              <IconImport />
              <span>Open File</span>
            </button>
            <button type="button" className={styles.closeBtn} aria-label="Close My Toys" onClick={close}>
              <IconClose />
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".stl,.claypen.json,.json"
            className={styles.fileInput}
            tabIndex={-1}
            aria-hidden="true"
            data-testid="gallery-file-input"
            onChange={(e) => void onPickFile(e)}
          />
        </div>

        <div className={styles.body}>
          <section aria-labelledby="gallery-start-title" className={styles.section}>
            <h3 id="gallery-start-title" className={styles.sectionTitle}>
              Start a New Toy
            </h3>
            <ul className={styles.presetStrip}>
              {STARTER_PRESETS.map((preset) => (
                <li key={preset.id} className={styles.presetItem}>
                  <button
                    type="button"
                    className={styles.presetCard}
                    style={
                      {
                        '--tile-accent': preset.accentColour,
                        '--tile-tint': `${preset.accentColour}26`,
                      } as CSSProperties
                    }
                    onClick={() => startFromPreset(preset.id)}
                    aria-label={`Start ${preset.name}`}
                    data-testid={`preset-${preset.id}`}
                  >
                    <span className={styles.presetGlyph}>
                      <PresetGlyph id={preset.id} colour={preset.accentColour} />
                    </span>
                    <span className={styles.presetName}>{preset.name}</span>
                    <span className={styles.presetTagline}>{preset.tagline}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="gallery-toys-title" className={styles.section}>
            <h3 id="gallery-toys-title" className={styles.sectionTitle}>
              Your Toys
            </h3>
            {projects.length === 0 ? (
              <p className={styles.empty}>Pick a starter above and your toy will appear here.</p>
            ) : (
              <ul className={styles.toyGrid} data-testid="toy-grid">
                {projects.map((project) => {
                  const isActive = project.id === activeProjectId;
                  const isRenaming = renamingId === project.id;
                  const isConfirming = confirmDeleteId === project.id;
                  return (
                    <li
                      key={project.id}
                      className={`${styles.toyCard} ${isActive ? styles.toyCardActive : ''}`}
                      data-testid="toy-card"
                      data-project-id={project.id}
                      data-active={isActive ? 'true' : 'false'}
                    >
                      <button
                        type="button"
                        className={styles.thumbButton}
                        onClick={() => openToy(project)}
                        aria-label={isActive ? `${project.title} (open now)` : `Open ${project.title}`}
                        aria-current={isActive ? 'true' : undefined}
                        data-testid="toy-open"
                      >
                        {project.thumbnailDataUrl && project.partCount > 0 ? (
                          <img
                            className={styles.thumbImg}
                            src={project.thumbnailDataUrl}
                            alt=""
                            decoding="async"
                            draggable={false}
                          />
                        ) : (
                          <PlateArt />
                        )}
                        {isActive && (
                          <span className={styles.openPill} data-testid="toy-open-pill">
                            Open
                          </span>
                        )}
                      </button>

                      <div className={styles.meta}>
                        {isRenaming ? (
                          <input
                            ref={renameInputRef}
                            className={styles.renameInput}
                            type="text"
                            value={renameDraft}
                            maxLength={MAX_TITLE_LENGTH}
                            aria-label={`Rename ${project.title}`}
                            data-testid="toy-rename-input"
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => onRenameKey(e, project)}
                            onBlur={() => finishRename(project, true)}
                          />
                        ) : (
                          // Tapping the name opens the toy too; the thumbnail button is the
                          // keyboard / screen-reader way in.
                          <div
                            className={styles.titleBlock}
                            onClick={() => openToy(project)}
                            data-testid="toy-title-block"
                          >
                            <span className={styles.toyTitle} data-testid="toy-title">
                              {project.title}
                            </span>
                            <span className={styles.toyDate}>{formatToyDate(project.updatedAt)}</span>
                          </div>
                        )}
                      </div>

                      {isConfirming ? (
                        <div
                          className={styles.confirmRow}
                          role="group"
                          aria-label={`Delete ${project.title}?`}
                          data-testid="toy-delete-confirm"
                        >
                          <span className={styles.confirmText}>Delete?</span>
                          <button
                            type="button"
                            className={`${styles.confirmBtn} ${styles.confirmDanger}`}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void run(() => deleteProject(project.id));
                            }}
                            data-testid="toy-delete-yes"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            className={styles.confirmBtn}
                            onClick={() => setConfirmDeleteId(null)}
                            data-testid="toy-delete-no"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => beginRename(project)}
                            aria-label={`Rename ${project.title}`}
                            data-testid="toy-rename"
                          >
                            <IconPencil />
                            <span>Rename</span>
                          </button>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() =>
                              void run(async () => {
                                await duplicateProject(project.id);
                              })
                            }
                            aria-label={`Duplicate ${project.title}`}
                            data-testid="toy-duplicate"
                          >
                            <IconDuplicate />
                            <span>Duplicate</span>
                          </button>
                          <button
                            type="button"
                            className={`${styles.actionBtn} ${styles.actionDelete}`}
                            onClick={() => {
                              setRenamingId(null);
                              setConfirmDeleteId(project.id);
                            }}
                            aria-label={`Delete ${project.title}`}
                            data-testid="toy-delete"
                          >
                            <IconTrash />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
