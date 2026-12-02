import { create } from 'zustand';
import {
  DEFAULT_SPLIT_RATIO,
  resolveLayoutMode,
  type BottomSheetSnap,
  type InspectorTab,
  type Orientation,
  type ThemePreference,
  type ViewMode,
} from './splitMath';
import {
  loadReduceTransparencyOverride,
  loadSplitRatio,
  loadTheme,
  saveReduceTransparency,
  saveSplitRatio,
  saveTheme,
} from './persistence';

export function getSystemReducedTransparency(): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
    }
  } catch {
    // Unsupported media query or restricted environment
  }
  return false;
}

export type Tool2DId = 'select' | 'draw' | 'shape' | 'limb' | 'eyes' | 'smile' | 'reshape';
export type Tool3DId = 'orbit' | 'pull' | 'push' | 'smooth' | 'grab' | 'groove' | 'paint' | 'transform';
export type ClayFinishId = 'matte' | 'glossy' | 'pastel' | 'ceramic';

/** Floating part-actions pill (long-press in 2D or 3D). Client coordinates in CSS px. */
export interface ContextPillState {
  partId: string;
  x: number;
  y: number;
}

export interface UIState {
  viewMode: ViewMode;
  compactFocus: '2d' | '3d';
  splitRatio: number;
  orientation: Orientation;
  compact: boolean;
  panelOpen: boolean;
  bottomSheetSnap: BottomSheetSnap;
  inspectorTab: InspectorTab;
  projectTitle: string;
  activeTool2d: Tool2DId;
  activeTool3d: Tool3DId;
  clayFinish: ClayFinishId;
  pickedPartId: string | null;
  theme: ThemePreference;
  reduceTransparencyOverride: boolean | null;
  systemReduceTransparency: boolean;
  reduceTransparency: boolean;
  settingsOpen: boolean;
  contextPill: ContextPillState | null;

  setViewMode: (mode: ViewMode) => void;
  setCompactFocus: (focus: '2d' | '3d') => void;
  setSplitRatio: (ratio: number, persist?: boolean) => void;
  resetSplitRatio: () => void;
  updateContainerSize: (width: number, height: number) => void;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
  setBottomSheetSnap: (snap: BottomSheetSnap) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setProjectTitle: (title: string) => void;
  setActiveTool2d: (tool: Tool2DId) => void;
  setActiveTool3d: (tool: Tool3DId) => void;
  setClayFinish: (finish: ClayFinishId) => void;
  setPickedPartId: (id: string | null) => void;
  setTheme: (theme: ThemePreference) => void;
  setReduceTransparency: (reduce: boolean) => void;
  setSystemReduceTransparency: (reduce: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  openContextPill: (partId: string, x: number, y: number) => void;
  closeContextPill: () => void;
}

const initialOverride = loadReduceTransparencyOverride();
const initialSystemRT = getSystemReducedTransparency();

export const useUIStore = create<UIState>((set, get) => ({
  viewMode: 'split',
  compactFocus: '2d',
  splitRatio: loadSplitRatio(),
  orientation: 'landscape',
  compact: false,
  panelOpen: true,
  bottomSheetSnap: 'closed',
  inspectorTab: 'inspector',
  projectTitle: 'Untitled Toy',
  activeTool2d: 'draw',
  activeTool3d: 'pull',
  clayFinish: 'matte',
  pickedPartId: null,
  theme: loadTheme(),
  reduceTransparencyOverride: initialOverride,
  systemReduceTransparency: initialSystemRT,
  reduceTransparency: initialOverride ?? initialSystemRT,
  settingsOpen: false,
  contextPill: null,

  setViewMode: (mode) =>
    set((state) => {
      if (mode === '2d') return { viewMode: mode, compactFocus: '2d' };
      if (mode === '3d') return { viewMode: mode, compactFocus: '3d' };
      return { viewMode: mode, compactFocus: state.compactFocus };
    }),

  setCompactFocus: (focus) =>
    set({
      compactFocus: focus,
    }),

  setSplitRatio: (ratio, persist = true) => {
    if (persist) {
      saveSplitRatio(ratio);
    }
    set({ splitRatio: ratio });
  },

  resetSplitRatio: () => {
    saveSplitRatio(DEFAULT_SPLIT_RATIO);
    set({ splitRatio: DEFAULT_SPLIT_RATIO });
  },

  updateContainerSize: (width, height) => {
    const next = resolveLayoutMode(width, height);
    const prev = get();
    if (next.orientation === prev.orientation && next.compact === prev.compact) {
      return;
    }
    set({
      orientation: next.orientation,
      compact: next.compact,
    });
  },

  setPanelOpen: (open) => set({ panelOpen: open }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
  setBottomSheetSnap: (snap) => set({ bottomSheetSnap: snap }),
  setInspectorTab: (tab) => set({ inspectorTab: tab }),

  setProjectTitle: (title) => {
    const trimmed = title.trim();
    set({ projectTitle: trimmed.length > 0 ? trimmed : 'Untitled Toy' });
  },

  setActiveTool2d: (tool) => set({ activeTool2d: tool }),
  setActiveTool3d: (tool) => set({ activeTool3d: tool }),
  setClayFinish: (finish) => set({ clayFinish: finish }),
  setPickedPartId: (id) => set({ pickedPartId: id }),

  setTheme: (theme) => {
    saveTheme(theme);
    set({ theme });
  },

  setReduceTransparency: (reduce) => {
    saveReduceTransparency(reduce);
    set({ reduceTransparencyOverride: reduce, reduceTransparency: reduce });
  },

  setSystemReduceTransparency: (reduce) => {
    set((s) => ({
      systemReduceTransparency: reduce,
      reduceTransparency: s.reduceTransparencyOverride ?? reduce,
    }));
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),
  openContextPill: (partId, x, y) => set({ contextPill: { partId, x, y } }),
  closeContextPill: () => set((s) => (s.contextPill === null ? s : { contextPill: null })),
}));
