import { useEffect, useRef, type MouseEvent } from 'react';
import { useUIStore } from '../store/uiStore';
import { IconClose } from './Icons';
import styles from './ShortcutsModal.module.css';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]):not([aria-disabled="true"]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Shortcut {
  keys: string;
  action: string;
}

const SHORTCUTS: readonly Shortcut[] = [
  { keys: '⌘ / Ctrl + Z', action: 'Undo' },
  { keys: '⌘ / Ctrl + Shift + Z', action: 'Redo' },
  { keys: '⌘ / Ctrl + D', action: 'Duplicate selection' },
  { keys: '⌘ / Ctrl + G', action: 'Group selection' },
  { keys: '⌘ / Ctrl + Shift + G', action: 'Ungroup' },
  { keys: 'Delete', action: 'Delete selection' },
  { keys: 'Arrow keys', action: 'Nudge 1 mm' },
  { keys: 'Shift + Arrow keys', action: 'Nudge 5 mm' },
  { keys: '1 · 2 · 3', action: '2D · Split · 3D view' },
  { keys: 'O', action: 'Orthographic ↔ Perspective' },
  { keys: 'S', action: 'Snapping on / off' },
  { keys: '[ · ]', action: 'Smaller / larger brush' },
  { keys: '?', action: 'Show / hide this list' },
];

/**
 * Keyboard Shortcuts overlay. Matches `SettingsModal`'s accessibility pattern: a real dialog
 * (`role="dialog"`, `aria-modal="true"`), a Tab focus trap, Escape / backdrop dismissal and
 * focus restore. Opens from the `?` key or a button inside Settings.
 */
export function ShortcutsModal() {
  const open = useUIStore((s) => s.shortcutsOpen);
  const setOpen = useUIStore((s) => s.setShortcutsOpen);

  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)[0]?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        setOpen(false);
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
  }, [open, setOpen]);

  if (!open) return null;

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) setOpen(false);
  };

  return (
    <div className={styles.backdrop} onClick={handleBackdropClick}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        data-testid="shortcuts-modal"
      >
        <div className={styles.header}>
          <h2 id="shortcuts-modal-title" className={styles.title}>
            Keyboard Shortcuts
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Close shortcuts"
            onClick={() => setOpen(false)}
          >
            <IconClose />
          </button>
        </div>

        <ul className={styles.list}>
          {SHORTCUTS.map((s) => (
            <li key={s.keys} className={styles.row}>
              <kbd className={styles.keys}>{s.keys}</kbd>
              <span className={styles.action}>{s.action}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
