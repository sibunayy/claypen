import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import { useUIStore } from '../store/uiStore';
import { useDialogA11y } from './useDialogA11y';
import styles from './OnboardingModal.module.css';

// Three crisp, hand-drawn illustrations (inline SVG only): strokes use `currentColor`, clay fills
// use the terracotta `--accent` through CSS classes so both themes stay in tune.

/** 1. A flat sketch on the left becomes real clay on the right. */
function SketchToClay() {
  return (
    <svg viewBox="0 0 320 180" className={styles.art} aria-hidden="true">
      <rect x="14" y="26" width="132" height="128" rx="16" className={styles.panel} />
      <rect x="174" y="26" width="132" height="128" rx="16" className={styles.panel} />
      <path d="M52 112c-9-24 4-52 30-52s40 20 31 44c-6 16-22 22-34 22-10 0-21-4-27-14Z" className={styles.sketch} />
      <circle cx="74" cy="84" r="3" className={styles.ink} />
      <circle cx="94" cy="84" r="3" className={styles.ink} />
      <path d="M72 98q10 8 22 0" className={styles.sketchLine} />
      <path d="M150 90h20m-7-7 7 7-7 7" className={styles.arrow} />
      <ellipse cx="240" cy="136" rx="40" ry="9" className={styles.shadow} />
      <path d="M200 104c-8-26 8-54 40-54s47 22 38 50c-5 16-22 28-40 28-18 0-33-8-38-24Z" className={styles.clay} />
      <path d="M214 74c8-12 22-17 34-13" className={styles.shine} />
      <circle cx="226" cy="92" r="3.2" className={styles.ink} />
      <circle cx="250" cy="92" r="3.2" className={styles.ink} />
      <path d="M226 108q12 9 26 0" className={styles.sketchLine} />
    </svg>
  );
}

/** 2. A fingertip pulls clay, a groove is carved, and a colour dab is painted. */
function MeltCarvePaint() {
  return (
    <svg viewBox="0 0 320 180" className={styles.art} aria-hidden="true">
      <ellipse cx="148" cy="146" rx="94" ry="11" className={styles.shadow} />
      <path
        d="M52 124c-14-30 2-62 38-62 12 0 22 4 30 10 12-14 36-18 54-4 22 18 24 52 6 70-8 8-24 10-40 10H88c-18 0-30-8-36-24Z"
        className={styles.clay}
      />
      <path d="M72 82c10-14 26-18 40-12" className={styles.shine} />
      <path d="M98 104c14 10 32 12 52 4" className={styles.groove} />
      <circle cx="214" cy="68" r="12" className={styles.dabA} />
      <circle cx="242" cy="86" r="9" className={styles.dabB} />
      <circle cx="226" cy="108" r="7" className={styles.dabC} />
      <g transform="rotate(38 262 52)">
        <rect x="256" y="14" width="12" height="56" rx="6" className={styles.pencil} />
        <path d="M256 70h12l-6 14z" className={styles.pencilTip} />
      </g>
      <path d="M244 62c-10 6-18 8-26 6" className={styles.arrow} />
    </svg>
  );
}

/** 3. A wall-thickness check, a tick, and the file types that leave the iPad. */
function CheckAndPrint() {
  return (
    <svg viewBox="0 0 320 180" className={styles.art} aria-hidden="true">
      <ellipse cx="108" cy="148" rx="74" ry="10" className={styles.shadow} />
      <path d="M62 142V74l46-26 46 26v68l-46 22Z" className={styles.clay} />
      <path d="M62 74l46 24 46-24M108 98v66" className={styles.edge} />
      <circle cx="154" cy="46" r="18" className={styles.badge} />
      <path d="m145 46 7 7 13-14" className={styles.tick} />
      <g className={styles.chips}>
        <rect x="196" y="40" width="96" height="32" rx="16" className={styles.chip} />
        <text x="244" y="61" textAnchor="middle" className={styles.chipText}>STL</text>
        <rect x="196" y="82" width="96" height="32" rx="16" className={styles.chip} />
        <text x="244" y="103" textAnchor="middle" className={styles.chipText}>3MF</text>
        <rect x="196" y="124" width="96" height="32" rx="16" className={styles.chip} />
        <text x="244" y="145" textAnchor="middle" className={styles.chipText}>GLB · AR</text>
      </g>
    </svg>
  );
}

interface Step {
  readonly title: string;
  readonly body: string;
  readonly art: () => ReactElement;
}

const STEPS: readonly Step[] = [
  {
    title: 'Draw flat, sculpt in 3D',
    body: 'Sketch shapes on the left and watch real clay form live on the right.',
    art: SketchToClay,
  },
  {
    title: 'Melt, carve & paint',
    body: 'Use Apple Pencil or your finger to pull, smooth, carve grooves, and paint colours.',
    art: MeltCarvePaint,
  },
  {
    title: 'Check & print anywhere',
    body: 'Verify wall thickness, preview on your desk in AR, or export STL / 3MF / GLB — 100% private on your iPad.',
    art: CheckAndPrint,
  },
];

/**
 * The Quick-Start guide: three short, skippable steps. Opens by itself on a first visit and any
 * time from Settings. Finishing or skipping remembers it was seen (`claypen.onboardingSeen`).
 */
export function OnboardingModal() {
  const open = useUIStore((s) => s.onboardingOpen);
  const setOpen = useUIStore((s) => s.setOnboardingOpen);

  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const finish = useCallback(() => setOpen(false), [setOpen]);
  useDialogA11y(open, dialogRef, finish);

  // Always start from the first step, and put the cursor on the main button.
  useEffect(() => {
    if (!open) return;
    setStep(0);
  }, [open]);
  useEffect(() => {
    if (open) primaryRef.current?.focus();
  }, [open, step]);

  if (!open) return null;

  const current = STEPS[step] ?? STEPS[0];
  if (!current) return null;
  const last = step === STEPS.length - 1;
  const Art = current.art;

  const handleBackdrop = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) finish();
  };

  return (
    <div className={styles.backdrop} onClick={handleBackdrop} data-testid="onboarding-backdrop">
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        data-testid="onboarding-modal"
        data-step={step + 1}
      >
        <div className={styles.topRow}>
          <span className={styles.stepCount} data-testid="onboarding-count">
            Step {step + 1} of {STEPS.length}
          </span>
          <button type="button" className={styles.skipBtn} onClick={finish} data-testid="onboarding-skip">
            Skip
          </button>
        </div>

        <div className={styles.artWrap}>
          <Art />
        </div>

        <div className={styles.copy} aria-live="polite">
          <h2 id="onboarding-title" className={styles.title}>
            {current.title}
          </h2>
          <p className={styles.text}>{current.body}</p>
        </div>

        <div className={styles.dots} role="presentation" aria-hidden="true">
          {STEPS.map((s, i) => (
            <span key={s.title} className={`${styles.dot} ${i === step ? styles.dotActive : ''}`} />
          ))}
        </div>

        <div className={styles.footer}>
          {step > 0 ? (
            <button
              type="button"
              className={styles.backBtn}
              onClick={() => setStep((n) => Math.max(0, n - 1))}
              data-testid="onboarding-back"
            >
              Back
            </button>
          ) : (
            <span />
          )}
          <button
            ref={primaryRef}
            type="button"
            className={styles.nextBtn}
            onClick={() => (last ? finish() : setStep((n) => n + 1))}
            data-testid="onboarding-next"
          >
            {last ? 'Start Sculpting' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
