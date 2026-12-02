import { useEffect, useRef, type MouseEvent } from 'react';
import { useUIStore } from '../store/uiStore';
import type { ThemePreference } from '../store/splitMath';
import { useGalleryStore } from '../store/galleryStore';
import { IconChevronRight, IconClose } from './Icons';
import { useOfflineStatus, type OfflineStatus } from './useOfflineStatus';
import styles from './SettingsModal.module.css';

const OFFLINE_COPY: Readonly<Record<OfflineStatus, string>> = {
  ready: 'Ready to work offline · your toys stay on this device',
  checking: 'Getting ready to work offline…',
  unavailable: 'Your toys are saved on this device · offline mode switches on in the installed app',
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]):not([aria-disabled="true"]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function SettingsModal() {
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const theme = useUIStore((s) => s.theme);
  const reduceTransparency = useUIStore((s) => s.reduceTransparency);
  const pencilNavigate = useUIStore((s) => s.pencilDrawsFingersNavigate);
  const compact = useUIStore((s) => s.compact);

  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useUIStore((s) => s.setShortcutsOpen);
  const setPrintCheckOpen = useUIStore((s) => s.setPrintCheckOpen);
  const setExportOpen = useUIStore((s) => s.setExportOpen);
  const setGalleryOpen = useUIStore((s) => s.setGalleryOpen);
  const setOnboardingOpen = useUIStore((s) => s.setOnboardingOpen);
  const refreshActiveThumbnail = useGalleryStore((s) => s.refreshActiveThumbnail);
  const offlineStatus = useOfflineStatus(settingsOpen);
  const setTheme = useUIStore((s) => s.setTheme);
  const setReduceTransparency = useUIStore((s) => s.setReduceTransparency);
  const setPencilNavigate = useUIStore((s) => s.setPencilDrawsFingersNavigate);

  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    if (dialog) {
      const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      focusables[0]?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
        return;
      }

      if (e.key === 'Tab' && dialog) {
        const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;

        if (e.shiftKey) {
          if (document.activeElement === first || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      setSettingsOpen(false);
    }
  };

  const themes: Array<{ id: ThemePreference; label: string }> = [
    { id: 'system', label: 'System' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];

  return (
    <div className={styles.backdrop} onClick={handleBackdropClick}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
      >
        <div className={styles.header}>
          <h2 id="settings-modal-title" className={styles.title}>
            Studio Settings
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Close settings"
            onClick={() => setSettingsOpen(false)}
          >
            <IconClose />
          </button>
        </div>

        <div className={styles.section}>
          <span className={styles.label} id="theme-label">
            Appearance
          </span>
          <div className={styles.segmented} role="group" aria-labelledby="theme-label">
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${styles.segmentBtn} ${theme === t.id ? styles.segmentActive : ''}`}
                aria-pressed={theme === t.id}
                onClick={() => setTheme(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.rowText}>
            <span className={styles.label} id="reduce-transparency-label">
              Reduce transparency
            </span>
            <span className={styles.hint}>Use solid surfaces instead of blurred glass</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reduceTransparency}
            aria-labelledby="reduce-transparency-label"
            className={`${styles.switch} ${reduceTransparency ? styles.switchOn : ''}`}
            onClick={() => setReduceTransparency(!reduceTransparency)}
          >
            <span className={styles.switchThumb} />
          </button>
        </div>

        <div className={styles.row}>
          <div className={styles.rowText}>
            <span className={styles.label} id="pencil-navigate-label">
              Pencil draws, fingers navigate
            </span>
            <span className={styles.hint}>
              With Apple Pencil in use, fingers orbit and pan instead of drawing or sculpting
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pencilNavigate}
            aria-labelledby="pencil-navigate-label"
            className={`${styles.switch} ${pencilNavigate ? styles.switchOn : ''}`}
            onClick={() => setPencilNavigate(!pencilNavigate)}
          >
            <span className={styles.switchThumb} />
          </button>
        </div>

        {compact && (
          <>
            <button
              type="button"
              className={styles.linkRow}
              data-testid="open-gallery"
              onClick={() => {
                setSettingsOpen(false);
                void refreshActiveThumbnail();
                setGalleryOpen(true);
              }}
            >
              <span className={styles.rowText}>
                <span className={styles.label}>My Toys (Gallery)</span>
                <span className={styles.hint}>Reopen a saved toy or start from a starter</span>
              </span>
              <IconChevronRight />
            </button>
            <button
              type="button"
              className={styles.linkRow}
              data-testid="open-print-check"
              onClick={() => {
                setSettingsOpen(false);
                setPrintCheckOpen(true);
              }}
            >
              <span className={styles.rowText}>
                <span className={styles.label}>Print Check</span>
                <span className={styles.hint}>See if your toy is ready to print</span>
              </span>
              <IconChevronRight />
            </button>
            <button
              type="button"
              className={styles.linkRow}
              data-testid="open-export"
              onClick={() => {
                setSettingsOpen(false);
                setExportOpen(true);
              }}
            >
              <span className={styles.rowText}>
                <span className={styles.label}>Export, AR &amp; Import</span>
                <span className={styles.hint}>Save for printing, view on your desk, or bring in a model</span>
              </span>
              <IconChevronRight />
            </button>
          </>
        )}

        <button
          type="button"
          className={styles.linkRow}
          data-testid="open-onboarding"
          onClick={() => {
            setSettingsOpen(false);
            setOnboardingOpen(true);
          }}
        >
          <span className={styles.rowText}>
            <span className={styles.label}>Quick-Start Guide</span>
            <span className={styles.hint}>Three short steps to get going</span>
          </span>
          <IconChevronRight />
        </button>
        <button
          type="button"
          className={styles.linkRow}
          data-testid="open-shortcuts"
          onClick={() => {
            setSettingsOpen(false);
            setShortcutsOpen(true);
          }}
        >
          <span className={styles.rowText}>
            <span className={styles.label}>Keyboard Shortcuts</span>
            <span className={styles.hint}>See every key you can use. Press ? any time.</span>
          </span>
          <IconChevronRight />
        </button>

        <p className={styles.offlineNote} data-testid="offline-status" data-status={offlineStatus}>
          <span className={styles.offlineDot} aria-hidden="true" />
          {OFFLINE_COPY[offlineStatus]}
        </p>
      </div>
    </div>
  );
}
