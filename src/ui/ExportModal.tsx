import { useCallback, useEffect, useRef, useState, type ChangeEvent, type MouseEvent, type ReactElement } from 'react';
import { getMeshGeometryRegistry } from '../assets/assetStore';
import { getPrintSettings } from '../core/document/types';
import { downloadArrayBuffer, downloadText, slugifyFilename } from '../io/downloadFile';
import { base64ToBytes } from '../io/base64';
import { importFileViaStudio } from '../io/importFile';
import { projectToText, serializeProjectJson } from '../io/projectJson';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import { studioBus } from '../viewport3d/studioBus';
import type { ExportFormatId } from '../worker/protocol';
import { IconClose, IconCube, IconExport, IconImport, IconSave } from './Icons';
import { SwitchRow } from './SwitchRow';
import { useDialogA11y } from './useDialogA11y';
import styles from './ExportModal.module.css';

type RowId = ExportFormatId | 'ar';

interface ExportRow {
  readonly id: Exclude<RowId, 'ar'>;
  readonly title: string;
  readonly hint: string;
  readonly extension: string;
}

const FILE_ROWS: readonly ExportRow[] = [
  { id: 'stl', title: '3D Print (STL)', hint: 'Ready for any slicer, grounded and centred', extension: 'stl' },
  { id: '3mf', title: 'Colour 3D Print (3MF)', hint: 'Keeps colour for Bambu Studio, PrusaSlicer and OrcaSlicer', extension: '3mf' },
  { id: 'glb', title: '3D Model (GLB)', hint: 'Colour and finish for apps, games and the web', extension: 'glb' },
];

const USDZ_MIME = 'model/vnd.usdz+zip';
/** Quiet clay-coloured stand-in when the 3D view is hidden and a live preview can't be captured. */
const PLACEHOLDER_PREVIEW =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96' viewBox='0 0 96 96'%3E%3Crect width='96' height='96' rx='20' fill='%23C86738'/%3E%3C/svg%3E";

interface ArState {
  readonly phase: 'idle' | 'preparing' | 'ready' | 'error';
  readonly url: string | null;
  readonly previewPng: string;
  readonly filename: string;
}

const AR_IDLE: ArState = { phase: 'idle', url: null, previewPng: '', filename: '' };

function statusLine(status: 'unknown' | 'ok' | 'attention'): string {
  if (status === 'ok') return 'Print Check: ready to print';
  if (status === 'attention') return 'Print Check: a few things to look at';
  return 'Print Check not run yet';
}

/**
 * Export & Import sheet. Every export goes through the studio's single geometry worker at the
 * crisp 0.5 mm print resolution. "View on Desk (AR)" prepares a USDZ plus a live preview image and
 * then shows a real `<a rel="ar">` so one tap on iPad Safari opens Apple AR Quick Look.
 */
export function ExportModal() {
  const open = useUIStore((s) => s.exportOpen);
  const setOpen = useUIStore((s) => s.setExportOpen);
  const printStatus = useUIStore((s) => s.printStatus);
  const setPrintCheckOpen = useUIStore((s) => s.setPrintCheckOpen);

  const doc = useDocumentStore((s) => s.history.present);
  const setFlattenBase = useDocumentStore((s) => s.setFlattenBase);

  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jobRef = useRef<{ jobId: number } | null>(null);
  const urlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const [busy, setBusy] = useState<RowId | 'project' | null>(null);
  const [ar, setAr] = useState<ArState>(AR_IDLE);

  const close = useCallback(() => setOpen(false), [setOpen]);
  useDialogA11y(open, dialogRef, close);

  const toast = (message: string): void => useDocumentStore.getState().showToast(message);
  const slug = slugifyFilename(doc.title);

  const revokeAr = useCallback((): void => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  const cancelRunningJob = useCallback((): void => {
    const job = jobRef.current;
    jobRef.current = null;
    if (job) studioBus.getScheduler()?.cancelJob(job.jobId);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeAr();
    };
  }, [revokeAr]);

  // Closing (or reopening) throws away any half-finished export and the old AR blob URL.
  useEffect(() => {
    if (open) return;
    cancelRunningJob();
    revokeAr();
    setAr(AR_IDLE);
    setBusy(null);
  }, [open, cancelRunningJob, revokeAr]);

  // The prepared AR file describes the clay at the moment it was made: edits make it stale.
  useEffect(() => {
    if (ar.phase !== 'ready') return;
    revokeAr();
    setAr(AR_IDLE);
  }, [doc.parts, doc.sculptField, doc.paintField, doc.finish, doc.printSettings]);

  if (!open) return null;

  const handleBackdrop = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) close();
  };

  const runFileExport = async (row: ExportRow): Promise<void> => {
    if (busy) return;
    const job = studioBus.runExport(row.id);
    if (!job) {
      toast('The 3D studio is still starting — try again in a moment');
      return;
    }
    jobRef.current = { jobId: job.jobId };
    setBusy(row.id);
    try {
      const res = await job.promise;
      if (!res || !mountedRef.current) return; // cancelled by closing the sheet
      const filename = `${slug}.${row.extension}`;
      downloadArrayBuffer(res.buffer, filename, res.mime);
      toast(`Saved ${filename}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't prepare that file");
    } finally {
      jobRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  };

  const prepareAr = async (): Promise<void> => {
    if (busy) return;
    // Capture FIRST and synchronously: the buffer is read in the same task as the render.
    const previewPng = studioBus.capturePreviewPng(512) || '';
    let previewBytes: ArrayBuffer | undefined;
    if (previewPng.startsWith('data:image/png;base64,')) {
      const bytes = base64ToBytes(previewPng.slice('data:image/png;base64,'.length));
      previewBytes = bytes.slice().buffer as ArrayBuffer;
    }
    const job = studioBus.runExport('usdz', previewBytes ? { previewPng: previewBytes } : {});
    if (!job) {
      toast('The 3D studio is still starting — try again in a moment');
      return;
    }
    jobRef.current = { jobId: job.jobId };
    setBusy('ar');
    setAr({ phase: 'preparing', url: null, previewPng, filename: '' });
    try {
      const res = await job.promise;
      if (!res || !mountedRef.current) return;
      revokeAr();
      const url = URL.createObjectURL(new Blob([res.buffer], { type: USDZ_MIME }));
      urlRef.current = url;
      setAr({ phase: 'ready', url, previewPng, filename: `${slug}.usdz` });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't prepare the AR model");
      if (mountedRef.current) setAr({ ...AR_IDLE, phase: 'error' });
    } finally {
      jobRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  };

  const saveProject = (): void => {
    if (busy) return;
    const project = serializeProjectJson(doc, getMeshGeometryRegistry());
    const filename = `${slug}.claypen.json`;
    downloadText(projectToText(project), filename, 'application/json');
    toast(`Saved ${filename}`);
  };

  const onPickFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy('project');
    try {
      const outcome = await importFileViaStudio(file);
      if (outcome.kind === 'stl' || outcome.kind === 'project') close();
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const rowIcon = (id: RowId): ReactElement => (id === 'ar' ? <IconCube /> : <IconExport />);

  return (
    <div className={styles.backdrop} onClick={handleBackdrop} data-testid="export-backdrop">
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        data-testid="export-modal"
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id="export-modal-title" className={styles.title}>
              Export &amp; Import
            </h2>
            <p className={styles.subtitle}>
              <span className={styles.projectName}>{doc.title}</span>
            </p>
            <button
              type="button"
              className={styles.statusLink}
              data-status={printStatus}
              onClick={() => {
                setOpen(false);
                setPrintCheckOpen(true);
              }}
            >
              <span className={styles.statusDot} aria-hidden="true" />
              {statusLine(printStatus)}
            </button>
          </div>
          <button type="button" className={styles.closeBtn} aria-label="Close export" onClick={close}>
            <IconClose />
          </button>
        </div>

        <SwitchRow
          label="Flatten Base"
          hint="A flat bottom so the toy sits firmly on the print bed"
          checked={getPrintSettings(doc).flattenBase}
          onChange={(on) => {
            setFlattenBase(on);
            toast(on ? 'Base flattened' : 'Base rounded again');
          }}
          testId="export-flatten-base"
        />

        <ul className={styles.rows} aria-label="Export formats">
          {FILE_ROWS.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={styles.row}
                disabled={busy !== null && busy !== row.id}
                aria-busy={busy === row.id}
                onClick={() => void runFileExport(row)}
                data-testid={`export-${row.id}`}
              >
                <span className={styles.rowIcon}>{rowIcon(row.id)}</span>
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>{row.title}</span>
                  <span className={styles.rowHint}>{row.hint}</span>
                </span>
                <span className={styles.rowAction}>{busy === row.id ? 'Preparing…' : 'Save'}</span>
              </button>
            </li>
          ))}

          <li>
            {ar.phase === 'ready' && ar.url ? (
              <a
                className={`${styles.row} ${styles.arLink}`}
                rel="ar"
                href={ar.url}
                download={ar.filename}
                data-testid="export-ar-link"
              >
                <img
                  className={styles.arPreview}
                  src={ar.previewPng || PLACEHOLDER_PREVIEW}
                  alt={`Preview of ${doc.title} for AR`}
                />
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>View on Desk (AR)</span>
                  <span className={styles.rowHint}>Tap to see it life-size on your table</span>
                </span>
                <span className={styles.rowAction}>Open</span>
              </a>
            ) : (
              <button
                type="button"
                className={styles.row}
                disabled={busy !== null && busy !== 'ar'}
                aria-busy={ar.phase === 'preparing'}
                onClick={() => void prepareAr()}
                data-testid="export-ar"
              >
                <span className={styles.rowIcon}>{rowIcon('ar')}</span>
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>View on Desk (AR)</span>
                  <span className={styles.rowHint}>Prepares a life-size model for Apple AR Quick Look</span>
                </span>
                <span className={styles.rowAction}>{ar.phase === 'preparing' ? 'Preparing…' : 'Prepare AR'}</span>
              </button>
            )}
          </li>
        </ul>

        <div className={styles.projectBlock}>
          <span className={styles.blockTitle}>Project &amp; Import</span>
          <div className={styles.projectRow}>
            <button
              type="button"
              className={styles.pillBtn}
              onClick={saveProject}
              disabled={busy !== null}
              data-testid="save-project"
            >
              <IconSave />
              <span>Save .claypen.json</span>
            </button>
            <button
              type="button"
              className={styles.pillBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={busy !== null}
              data-testid="import-file"
            >
              <IconImport />
              <span>Import .stl or .claypen.json</span>
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".stl,.claypen.json"
            className={styles.fileInput}
            tabIndex={-1}
            aria-hidden="true"
            data-testid="import-file-input"
            onChange={(e) => void onPickFile(e)}
          />
        </div>
      </div>
    </div>
  );
}
