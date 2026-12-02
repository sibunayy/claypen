import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import { App } from './App';
import { initGallery } from './store/galleryStore';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

/** Never let a stuck database (an old Safari quirk) keep the studio from opening. */
const STORAGE_STARTUP_BUDGET_MS = 1800;

async function start(root: HTMLElement): Promise<void> {
  // Reopen the last toy BEFORE the first render, so a returning child never sees a flash of the
  // starting clay. A fresh visit (nothing saved) resolves almost instantly.
  await Promise.race([
    initGallery(),
    new Promise<void>((resolve) => window.setTimeout(resolve, STORAGE_STARTUP_BUDGET_MS)),
  ]);
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start(rootEl);

// Offline support: a tiny service worker, registered only for real (production) builds. The
// relative URL keeps it working both at `/` and under a sub-path like `/claypen/`.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
