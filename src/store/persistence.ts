import { DEFAULT_SPLIT_RATIO, type ThemePreference } from './splitMath';

const SPLIT_RATIO_KEY = 'claypen.splitRatio';
const THEME_KEY = 'claypen.theme';
const REDUCE_TRANSPARENCY_KEY = 'claypen.reduceTransparency';
const PENCIL_NAVIGATE_KEY = 'claypen.pencilDrawsFingersNavigate';
const SNAP_ENABLED_KEY = 'claypen.snapEnabled';
const SNAP_GRID_KEY = 'claypen.snapGridMm';
export const ONBOARDING_SEEN_KEY = 'claypen.onboardingSeen';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted Safari contexts
  }
  return null;
}

export function loadSplitRatio(storage: StorageLike | null = getDefaultStorage()): number {
  if (!storage) return DEFAULT_SPLIT_RATIO;
  try {
    const raw = storage.getItem(SPLIT_RATIO_KEY);
    if (raw === null) return DEFAULT_SPLIT_RATIO;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 1) {
      return DEFAULT_SPLIT_RATIO;
    }
    return parsed;
  } catch {
    return DEFAULT_SPLIT_RATIO;
  }
}

export function saveSplitRatio(
  ratio: number,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage || !Number.isFinite(ratio)) return;
  try {
    storage.setItem(SPLIT_RATIO_KEY, String(ratio));
  } catch {
    // Ignore quota/private mode errors
  }
}

export function loadTheme(storage: StorageLike | null = getDefaultStorage()): ThemePreference {
  if (!storage) return 'system';
  try {
    const raw = storage.getItem(THEME_KEY);
    if (raw === 'system' || raw === 'light' || raw === 'dark') {
      return raw;
    }
    return 'system';
  } catch {
    return 'system';
  }
}

export function saveTheme(
  theme: ThemePreference,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function loadReduceTransparencyOverride(
  storage: StorageLike | null = getDefaultStorage(),
): boolean | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(REDUCE_TRANSPARENCY_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

export function loadReduceTransparency(
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  return loadReduceTransparencyOverride(storage) === true;
}

export function saveReduceTransparency(
  value: boolean,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(REDUCE_TRANSPARENCY_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

/** "Pencil draws, fingers navigate" — shared by the 2D and 3D viewports; on by default. */
export function loadPencilDrawsFingersNavigate(
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(PENCIL_NAVIGATE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function savePencilDrawsFingersNavigate(
  value: boolean,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PENCIL_NAVIGATE_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

/** Magnetic snapping, on by default. */
export function loadSnapEnabled(storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(SNAP_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveSnapEnabled(
  value: boolean,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(SNAP_ENABLED_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

/**
 * Whether the Quick-Start guide has been seen (or skipped). `false` only on a genuine first
 * visit. When storage is unreachable the guide is treated as seen: it could never be remembered,
 * so showing it on every launch would just be a nag.
 */
export function loadOnboardingSeen(storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(ONBOARDING_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

export function saveOnboardingSeen(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_SEEN_KEY, '1');
  } catch {
    // Ignore
  }
}

/** Grid step in mm (1 | 5 | 10), default 5. */
export function loadSnapGridMm(storage: StorageLike | null = getDefaultStorage()): 1 | 5 | 10 {
  if (!storage) return 5;
  try {
    const raw = Number(storage.getItem(SNAP_GRID_KEY));
    return raw === 1 || raw === 5 || raw === 10 ? raw : 5;
  } catch {
    return 5;
  }
}

export function saveSnapGridMm(
  value: 1 | 5 | 10,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(SNAP_GRID_KEY, String(value));
  } catch {
    // Ignore
  }
}