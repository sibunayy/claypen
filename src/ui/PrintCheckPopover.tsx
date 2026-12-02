import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { getPrintSettings } from '../core/document/types';
import { hasWorldAnchoredFields } from '../core/print/autoFixes';
import type { PrintReport } from '../core/print/printChecker';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import { studioBus } from '../viewport3d/studioBus';
import {
  buildCheckRows,
  countIssues,
  formatMm,
  reportWorldBounds,
  scaleToFitTarget,
} from './printCheckView';
import { IconAlertCircle, IconCheckCircle, IconChevronDown, IconChevronRight, IconClose } from './Icons';
import { SwitchRow } from './SwitchRow';
import { useDialogA11y } from './useDialogA11y';
import styles from './PrintCheckPopover.module.css';

type Phase = 'checking' | 'rechecking' | 'done' | 'error';

const POPOVER_WIDTH = 380;
const VIEWPORT_MARGIN = 16;
const PLATE_AXES = ['X (width)', 'Y (height)', 'Z (depth)'] as const;

/** Where the popover sits: centred under the Print Check button, or `null` for a centred sheet. */
function anchorPosition(): { left: number; top: number; width: number } | null {
  const button = document.querySelector<HTMLElement>('[data-print-check-button]');
  if (!button) return null;
  const rect = button.getBoundingClientRect();
  if (rect.width === 0) return null;
  const width = Math.min(POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
  const centred = rect.left + rect.width / 2 - width / 2;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(centred, window.innerWidth - width - VIEWPORT_MARGIN));
  return { left, top: rect.bottom + 10, width };
}

/**
 * Print Check popover: runs the worker check on open, lists the four checks in plain English,
 * offers one-tap undoable fixes, and lights up thin walls (amber) and floating pieces (coral) on
 * the 3D model while it is open.
 */
export function PrintCheckPopover() {
  const open = useUIStore((s) => s.printCheckOpen);
  const compact = useUIStore((s) => s.compact);
  const setOpen = useUIStore((s) => s.setPrintCheckOpen);
  const setPrintStatus = useUIStore((s) => s.setPrintStatus);

  const doc = useDocumentStore((s) => s.history.present);
  const setFlattenBase = useDocumentStore((s) => s.setFlattenBase);
  const setPlateSize = useDocumentStore((s) => s.setPlateSize);

  const settings = getPrintSettings(doc);
  const plate = settings.plateSizeMm;

  const dialogRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  const [phase, setPhase] = useState<Phase>('checking');
  const [report, setReport] = useState<PrintReport | null>(null);
  const [highlightsOn, setHighlightsOn] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busyFix, setBusyFix] = useState<'melt' | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width: number } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [plateDraft, setPlateDraft] = useState<string[]>(() => plate.map(String));

  const close = useCallback(() => setOpen(false), [setOpen]);
  useDialogA11y(open, dialogRef, close);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      studioBus.setPrintHighlights(null);
    };
  }, []);

  // Fresh state every time the popover opens.
  useEffect(() => {
    if (!open) return;
    setReport(null);
    setPhase('checking');
    setHighlightsOn(true);
    setAdvancedOpen(false);
  }, [open]);

  // Anchor below the button (or a centred sheet when compact).
  useLayoutEffect(() => {
    if (!open) return;
    const place = (): void => setPosition(compact ? null : anchorPosition());
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, compact]);

  // Run the check on open and again after anything that changes the clay (auto re-check).
  const plateKey = plate.join(',');
  useEffect(() => {
    if (!open) return;
    const seq = ++seqRef.current;
    setPhase((p) => (p === 'done' ? 'rechecking' : p === 'error' ? 'checking' : p));
    const timer = window.setTimeout(() => {
      studioBus
        .runPrintCheck([plate[0], plate[1], plate[2]])
        .then((res) => {
          if (!mountedRef.current || seq !== seqRef.current) return;
          if (!res) {
            setPhase('error');
            return;
          }
          setReport(res.report);
          setPhase('done');
          setPrintStatus(res.report.isEmpty ? 'unknown' : res.report.ok ? 'ok' : 'attention');
        })
        .catch(() => {
          if (mountedRef.current && seq === seqRef.current) setPhase('error');
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      seqRef.current += 1;
    };
    // `plate` is covered by `plateKey`; the document slices are the things that change the clay.
  }, [open, doc.parts, doc.groups, doc.sculptField, doc.paintField, settings.flattenBase, plateKey, retryTick, setPrintStatus]);

  // Highlights live only while the popover is open, a fresh report is showing and the switch is on.
  useEffect(() => {
    const show = open && highlightsOn && phase === 'done' && report !== null;
    studioBus.setPrintHighlights(show ? report : null);
  }, [open, highlightsOn, phase, report]);

  // Keep the Advanced fields in step with the document (undo, auto-fixes).
  useEffect(() => {
    setPlateDraft(plate.map((n) => String(n)));
  }, [plateKey]);

  if (!open) return null;

  const rows = report ? buildCheckRows(report) : [];
  const issues = countIssues(rows);
  const checking = phase === 'checking' || phase === 'rechecking';
  const floatingCount = report?.islands.floatingIslandCount ?? 0;
  const anchored = !compact && position !== null;

  let statusText: string;
  if (phase === 'error') statusText = "Couldn't check the model";
  else if (!report || phase === 'checking') statusText = 'Checking model…';
  else if (phase === 'rechecking') statusText = 'Checking model…';
  else if (report.isEmpty) statusText = 'Add some clay to check it';
  else if (issues === 0) statusText = 'Ready to print';
  else statusText = issues === 1 ? '1 thing to look at' : `${issues} things to look at`;

  const toast = (message: string): void => useDocumentStore.getState().showToast(message);

  const handleScaleToFit = (): void => {
    if (!report) return;
    const store = useDocumentStore.getState();
    const before = store.history.present;
    store.applyScaleToFit(scaleToFitTarget(plate), reportWorldBounds(report));
    toast(
      useDocumentStore.getState().history.present === before
        ? 'Already fits the build plate'
        : 'Scaled to fit the build plate',
    );
  };

  const handleMelt = (): void => {
    if (busyFix) return;
    setBusyFix('melt');
    // Let the "Melting…" label paint first: the fix measures the clay on this thread.
    window.setTimeout(() => {
      const store = useDocumentStore.getState();
      const before = store.history.present;
      store.applyMeltFloatingPieces();
      toast(
        useDocumentStore.getState().history.present === before
          ? 'No floating pieces to melt'
          : 'Melted floating pieces',
      );
      if (mountedRef.current) setBusyFix(null);
    }, 30);
  };

  const commitPlate = (): void => {
    const next = plateDraft.map((s) => Number.parseFloat(s));
    if (next.some((n) => !Number.isFinite(n) || n <= 0)) {
      setPlateDraft(plate.map((n) => String(n)));
      return;
    }
    if (next.every((n, i) => n === plate[i])) return;
    setPlateSize([next[0] ?? plate[0], next[1] ?? plate[1], next[2] ?? plate[2]]);
  };

  const handleBackdrop = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) close();
  };

  const dialogStyle = anchored && position
    ? { left: position.left, top: position.top, width: position.width, maxHeight: `calc(100dvh - ${position.top}px - ${VIEWPORT_MARGIN}px)` }
    : undefined;

  return (
    <div
      className={`${styles.backdrop} ${anchored ? styles.backdropClear : ''}`}
      onClick={handleBackdrop}
      data-testid="print-check-backdrop"
    >
      <div
        ref={dialogRef}
        className={`${styles.dialog} ${anchored ? styles.anchored : styles.sheet}`}
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-check-title"
        data-testid="print-check-popover"
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id="print-check-title" className={styles.title}>
              Print Check
            </h2>
            <p
              className={`${styles.status} ${phase === 'done' && report && !report.isEmpty ? (issues === 0 ? styles.statusOk : styles.statusWarn) : ''}`}
              role="status"
              data-testid="print-check-status"
            >
              {statusText}
            </p>
          </div>
          <button type="button" className={styles.closeBtn} aria-label="Close Print Check" onClick={close}>
            <IconClose />
          </button>
        </div>

        {phase === 'error' && (
          <button type="button" className={styles.actionBtn} onClick={() => setRetryTick((n) => n + 1)}>
            <span className={styles.actionLabel}>Try again</span>
          </button>
        )}

        {report && !report.isEmpty && (
          <ul className={`${styles.checks} ${checking ? styles.checksBusy : ''}`} aria-label="Print checks">
            {rows.map((row) => (
              <li
                key={row.id}
                className={styles.check}
                data-check={row.id}
                data-ok={row.ok ? 'true' : 'false'}
              >
                <span className={row.ok ? styles.iconOk : styles.iconWarn}>
                  {row.ok ? <IconCheckCircle /> : <IconAlertCircle />}
                </span>
                <span className={styles.checkText}>
                  <span className={styles.checkTitle}>{row.title}</span>
                  <span className={styles.checkDetail}>
                    {row.lead && <span className="tabular-nums">{row.lead} </span>}
                    {row.values && <span className="tabular-nums">{row.values}</span>}
                    {row.values ? ' · ' : ''}
                    {row.detail}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}

        <section className={styles.section} aria-labelledby="print-fixes-title">
          <h3 id="print-fixes-title" className={styles.sectionTitle}>
            Quick fixes
          </h3>

          <button
            type="button"
            className={styles.actionBtn}
            onClick={handleScaleToFit}
            disabled={!report || report.isEmpty}
            data-testid="fix-scale-to-fit"
          >
            <span className={styles.actionLabel}>Scale to Fit</span>
            <span className={styles.actionHint}>
              Shrinks the whole toy to sit comfortably on the plate
            </span>
          </button>
          {hasWorldAnchoredFields(doc) && (
            <p className={styles.note} data-testid="scale-note">
              Sculpting and paint stay in place when scaling.
            </p>
          )}

          <button
            type="button"
            className={styles.actionBtn}
            onClick={handleMelt}
            disabled={floatingCount === 0 || busyFix !== null}
            data-testid="fix-melt-floating"
          >
            <span className={styles.actionLabel}>
              {busyFix === 'melt' ? 'Melting…' : 'Melt Floating Pieces'}
            </span>
            <span className={styles.actionHint}>
              {floatingCount === 0
                ? 'Nothing is floating right now'
                : 'Joins loose pieces to the main body'}
            </span>
          </button>

          <SwitchRow
            label="Flatten Base"
            hint="A flat bottom so the toy sits firmly on the print bed"
            checked={settings.flattenBase}
            onChange={(on) => {
              setFlattenBase(on);
              toast(on ? 'Base flattened' : 'Base rounded again');
            }}
            testId="flatten-base-switch"
          />
        </section>

        <SwitchRow
          label="Show Highlights in 3D"
          hint="Thin walls glow amber, floating pieces glow coral"
          checked={highlightsOn}
          onChange={setHighlightsOn}
          testId="highlights-switch"
        />

        <div className={styles.advanced}>
          <button
            type="button"
            className={styles.advancedToggle}
            aria-expanded={advancedOpen}
            aria-controls="print-advanced"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? <IconChevronDown /> : <IconChevronRight />}
            <span>Advanced</span>
          </button>
          {advancedOpen && (
            <div id="print-advanced" className={styles.advancedBody}>
              <span className={styles.sectionTitle}>Build plate (mm)</span>
              <div className={styles.plateGrid}>
                {PLATE_AXES.map((axis, i) => (
                  <label key={axis} className={styles.plateField}>
                    <span className={styles.plateLabel}>{axis}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      className={`${styles.plateInput} tabular-nums`}
                      value={plateDraft[i] ?? ''}
                      aria-label={`Build plate ${axis} in millimetres`}
                      onChange={(e) =>
                        setPlateDraft((d) => d.map((v, j) => (j === i ? e.target.value : v)))
                      }
                      onBlur={commitPlate}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitPlate();
                        }
                      }}
                    />
                  </label>
                ))}
              </div>
              <p className={styles.note}>
                Largest toy that fits: <span className="tabular-nums">{formatMm(plate[0])} × {formatMm(plate[1])} × {formatMm(plate[2])} mm</span>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
