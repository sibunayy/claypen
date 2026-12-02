export interface PaneInsets {
  top: number;
  right: number;
  left: number;
}

const GUTTER = 20;

function overlapsVertically(a: DOMRect, b: DOMRect): boolean {
  return a.bottom > b.top && a.top < b.bottom;
}

function overlapsHorizontally(a: DOMRect, b: DOMRect): boolean {
  return a.right > b.left && a.left < b.right;
}

/**
 * Measures how much floating chrome genuinely overlaps a viewport pane's bounding box,
 * so subjects and empty-state hints centre in the unobstructed area.
 */
export function measurePaneInsets(paneEl: HTMLElement | null): PaneInsets {
  if (!paneEl) {
    return { top: 0, right: 0, left: 0 };
  }

  const pane = paneEl.getBoundingClientRect();
  if (pane.width <= 0 || pane.height <= 0) {
    return { top: 0, right: 0, left: 0 };
  }

  let top = 0;
  let right = 0;
  let left = 0;

  const topBar = document.querySelector<HTMLElement>('[data-top-bar="true"]');
  if (topBar) {
    const r = topBar.getBoundingClientRect();
    if (overlapsVertically(r, pane) && overlapsHorizontally(r, pane)) {
      top = Math.max(0, Math.min(pane.height * 0.3, r.bottom - pane.top + 12));
    }
  }

  const rail = paneEl.querySelector<HTMLElement>('[data-tool-rail="true"]')
    ?? document.querySelector<HTMLElement>('[data-tool-rail="true"]');
  if (rail) {
    const r = rail.getBoundingClientRect();
    if (overlapsVertically(r, pane) && overlapsHorizontally(r, pane)) {
      left = Math.max(0, Math.min(pane.width * 0.35, r.right - pane.left + GUTTER));
    }
  }

  const panel = document.querySelector<HTMLElement>('[data-inspector-panel="true"]');
  if (panel) {
    const r = panel.getBoundingClientRect();
    if (overlapsVertically(r, pane) && overlapsHorizontally(r, pane)) {
      right = Math.max(0, Math.min(pane.width * 0.44, pane.right - r.left + GUTTER));
    }
  }

  // When a left rail is present without a right panel, add a matching minimal right gutter
  // so the subject sits comfortably in the clear area.
  if (left > 0 && right === 0) {
    right = GUTTER;
  }

  return {
    top: Math.round(top),
    right: Math.round(right),
    left: Math.round(left),
  };
}
