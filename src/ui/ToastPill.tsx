import { useEffect, useState } from 'react';
import { useDocumentStore } from '../store/documentStore';
import styles from './ToastPill.module.css';

export const TOAST_DURATION_MS = 1800;

/**
 * Floating glass toast (undo / redo confirmations, friendly nudges). The live region is always
 * mounted so screen readers announce each message; the pill dismisses itself after 1.8 s.
 */
export function ToastPill() {
  const toast = useDocumentStore((s) => s.toast);
  const clearToast = useDocumentStore((s) => s.clearToast);
  const [shown, setShown] = useState<{ id: number; message: string } | null>(null);

  useEffect(() => {
    if (!toast) {
      setShown(null);
      return;
    }
    setShown(toast);
    const id = toast.id;
    const timer = window.setTimeout(() => {
      if (useDocumentStore.getState().toast?.id === id) clearToast();
    }, TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  return (
    <div className={styles.region} role="status" aria-live="polite" aria-atomic="true">
      {shown && (
        <div key={shown.id} className={styles.pill} data-testid="toast-pill">
          {shown.message}
        </div>
      )}
    </div>
  );
}
