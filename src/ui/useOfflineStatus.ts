import { useEffect, useState } from 'react';

export type OfflineStatus = 'checking' | 'ready' | 'unavailable';

/** True once the app shell sits in a ClayPen cache the service worker maintains. */
async function shellIsCached(registration: ServiceWorkerRegistration): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const shell = new URL('./index.html', registration.scope).href;
    for (const name of await caches.keys()) {
      if (!name.startsWith('claypen-')) continue;
      const cache = await caches.open(name);
      if (await cache.match(shell)) return true;
    }
  } catch {
    // Treat any storage trouble as "not ready yet".
  }
  return false;
}

/**
 * Whether ClayPen can open with no network. Only the installed / production build registers the
 * service worker, so a dev server reports `unavailable`. Checked while `active` (Settings open).
 */
export function useOfflineStatus(active: boolean): OfflineStatus {
  const [status, setStatus] = useState<OfflineStatus>('checking');

  useEffect(() => {
    if (!active) return;
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setStatus('unavailable');
      return;
    }
    let cancelled = false;
    setStatus('checking');
    void navigator.serviceWorker.ready
      .then(async (registration) => {
        const cached = await shellIsCached(registration);
        if (!cancelled) setStatus(cached ? 'ready' : 'checking');
      })
      .catch(() => {
        if (!cancelled) setStatus('unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  return status;
}
