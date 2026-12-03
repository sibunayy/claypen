import { create } from 'zustand';
import type { SliceMode } from '../core/mesh/sliceMesh';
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
  loadOnboardingSeen,
  loadPencilDrawsFingersNavigate,
  loadReduceTransparencyOverride,
  loadSnapEnabled,
  loadSnapGridMm,
  loadSplitRatio,
  loadTheme,
  saveOnboardingSeen,
  savePencilDrawsFingersNavigate,
  saveReduceTransparency,
  saveSnapEnabled,
  saveSnapGridMm,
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
export type Tool3DId =
  | 'pull'
  | 'push'
  | 'smooth'
  | 'grab'
  | 'groove'
  | 'paint'
  | 'select'
  | 'transform'
  | 'move'
  | 'rotate'
  | 'scale'
  /** Drag a line across the clay to cut it (Trim / Split). */
  | 'slice'
  /** Draw a smooth 3D tube that hugs the clay. */
  | 'pipe'
  /** Fuse parts + Cut Outs into one watertight piece (Voxel Remesh). */
  | 'remesh';
export type { SliceMode };
export type RemeshScope = 'selected' | 'all';
export type ClayFinishId = 'matte' | 'glossy' | 'pastel' | 'ceramic' | 'sculptClay';
export type GrooveProfileId = 'v' | 'u';
export type GizmoMode = 'move' | 'rotate' | 'scale' | 'scaleNonUniform';
export type CameraProjection = 'perspective' | 'orthographic';
export type SnapGridMm = 1 | 5 | 10;
/** Which tool set the left rail shows while in Split mode. */
export type RailContext = '2d' | '3d';
/** Last known Print Check result, shown as a quiet dot on the top-bar button. */
export type PrintStatus = 'unknown' | 'ok' | 'attention';

/** Tools that act as clay/paint brushes (as opposed to selection / transform tools). */
const BRUSH_TOOLS_3D: ReadonlySet<Tool3DId> = new Set<Tool3DId>([
  'pull',
  'push',
  'smooth',
  'grab',
  'groove',
  'paint',
]);

/** Tools that show the 3D transform gizmo instead of sculpting. */
const GIZMO_TOOLS_3D: ReadonlySet<Tool3DId> = new Set<Tool3DId>([
  'transform',
  'move',
  'rotate',
  'scale',
]);

export function isBrushTool3D(tool: Tool3DId): boolean {
  return BRUSH_TOOLS_3D.has(tool);
}

export function isGizmoTool3D(tool: Tool3DId): boolean {
  return GIZMO_TOOLS_3D.has(tool);
}

export const BRUSH_RADIUS_RANGE = { min: 2, max: 28 } as const;
export const BRUSH_STRENGTH_RANGE = { min: 0.02, max: 1.0 } as const;
export const PAINT_OPACITY_RANGE = { min: 0.02, max: 1.0 } as const;
export const BRUSH_SOFTNESS_RANGE = { min: 0, max: 1.0 } as const;
export const GROOVE_WIDTH_RANGE = { min: 1.5, max: 12 } as const;
export const GROOVE_DEPTH_RANGE = { min: 0.8, max: 8 } as const;
export const PIPE_RADIUS_RANGE = { min: 1.5, max: 18 } as const;
export const REMESH_DETAIL_MM_RANGE = { min: 0.6, max: 1.8 } as const;
export const REMESH_BLEND_MM_RANGE = { min: 0, max: 6 } as const;

function clampRange(value: number, range: { readonly min: number; readonly max: number }): number {
  if (!Number.isFinite(value)) return range.min;
  return Math.min(range.max, Math.max(range.min, value));
}

/** Floating actions pill (long-press / right-click on a part or a Layer Shelf row). CSS px. */
export interface ContextPillState {
  /** The part or group id the pill is acting on. */
  nodeId: string;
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
  activeTool3D: Tool3DId;
  /** Tool active before the last switch (Pencil double-tap toggles back to it). */
  previousTool3D: Tool3DId;
  /** Brush radius in mm (2..28). */
  brushRadius: number;
  /** Brush strength (0.02..1.0), shaped by a perceptual curve in the stroke engine. */
  brushStrength: number;
  /** Paint opacity (0.02..1.0): the colour ceiling of one stroke before pressure scaling. */
  paintOpacity: number;
  /** Paint softness (0 crisp .. 1 fully feathered). */
  brushSoftness: number;
  grooveWidth: number;
  grooveDepth: number;
  grooveProfile: GrooveProfileId;
  sculptMirrorX: boolean;
  /** Slice tool: `trim` removes the shaded side, `split` keeps both as separate pieces. */
  sliceMode: SliceMode;
  /** Slice tool: swap which side of the cut line is removed. */
  sliceFlip: boolean;
  /** Pipe tool: tube radius at the start of the stroke, mm (1.5..18). */
  pipeRadius: number;
  /** Pipe tool: tube radius at the end of the stroke (End Taper), mm (1.5..18). */
  pipeEndRadius: number;
  /** Voxel Remesh: which parts to fuse. */
  remeshScope: RemeshScope;
  /** Voxel Remesh Detail (voxel size) in mm: 0.6 Fine .. 1.8 Coarse. */
  remeshDetailMm: number;
  /** Voxel Remesh Smooth Join (blend radius) in mm: 0 Crisp .. 6 Blended. */
  remeshBlendMm: number;
  /** Paint brush colour as `#RRGGBB`. */
  paintColour: string;
  clayFinish: ClayFinishId;
  pickedPartId: string | null;
  theme: ThemePreference;
  reduceTransparencyOverride: boolean | null;
  systemReduceTransparency: boolean;
  reduceTransparency: boolean;
  settingsOpen: boolean;
  contextPill: ContextPillState | null;
  /** Split mode only: whether the rail offers 2D sketch tools or 3D sculpt/paint tools. */
  railContext: RailContext;
  /** Shared by 2D and 3D: with Apple Pencil in use, fingers orbit / pan instead of drawing. */
  pencilDrawsFingersNavigate: boolean;
  /** Magnetic snapping for the 3D transform gizmo. */
  snapEnabled: boolean;
  /** Grid step used by snapping and the 3D floor grid. */
  snapGridMm: SnapGridMm;
  /** Active 3D transform gizmo mode. */
  gizmoMode: GizmoMode;
  /** 3D studio camera projection (preserves apparent framing size when switching). */
  cameraProjection: CameraProjection;
  /** Keyboard Shortcuts overlay (`?`). */
  shortcutsOpen: boolean;
  /** Print Check popover. */
  printCheckOpen: boolean;
  /** Export & Import sheet. */
  exportOpen: boolean;
  printStatus: PrintStatus;
  /** My Toys gallery. */
  galleryOpen: boolean;
  /** Quick-Start guide (opens by itself on a first visit). */
  onboardingOpen: boolean;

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
  setActiveTool3D: (tool: Tool3DId) => void;
  /**
   * Makes `tool` the live 3D tool AND makes sure a 3D context is showing (flips the Split rail to 3D,
   * or the single-pane / compact focus), so its Inspector section and quick bar are visible.
   */
  openTool3D: (tool: Tool3DId) => void;
  /** Pencil double-tap / thumb pill: current brush <-> Smooth (no-op for non-brush tools). */
  toggleSecondaryTool3D: () => void;
  setBrushRadius: (radius: number) => void;
  /** Adds `delta` mm to the brush radius, clamped to 2..28 (`[` / `]` shortcuts). */
  adjustBrushRadius: (delta: number) => void;
  setBrushStrength: (strength: number) => void;
  setPaintOpacity: (opacity: number) => void;
  setBrushSoftness: (softness: number) => void;
  setGrooveWidth: (width: number) => void;
  setGrooveDepth: (depth: number) => void;
  setGrooveProfile: (profile: GrooveProfileId) => void;
  setSculptMirrorX: (mirror: boolean) => void;
  setSliceMode: (mode: SliceMode) => void;
  setSliceFlip: (flip: boolean) => void;
  toggleSliceFlip: () => void;
  setPipeRadius: (radius: number) => void;
  setPipeEndRadius: (radius: number) => void;
  setRemeshScope: (scope: RemeshScope) => void;
  setRemeshDetailMm: (mm: number) => void;
  setRemeshBlendMm: (mm: number) => void;
  setPaintColour: (hex: string) => void;
  setClayFinish: (finish: ClayFinishId) => void;
  setPickedPartId: (id: string | null) => void;
  setTheme: (theme: ThemePreference) => void;
  setReduceTransparency: (reduce: boolean) => void;
  setSystemReduceTransparency: (reduce: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  toggleShortcutsOpen: () => void;
  setPrintCheckOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setPrintStatus: (status: PrintStatus) => void;
  setGalleryOpen: (open: boolean) => void;
  /** Opens or closes the Quick-Start guide; closing it (finish or skip) remembers it was seen. */
  setOnboardingOpen: (open: boolean) => void;
  openContextPill: (nodeId: string, x: number, y: number) => void;
  closeContextPill: () => void;
  setRailContext: (context: RailContext) => void;
  setPencilDrawsFingersNavigate: (on: boolean) => void;
  setSnapEnabled: (on: boolean) => void;
  toggleSnapEnabled: () => void;
  setSnapGridMm: (grid: SnapGridMm) => void;
  setGizmoMode: (mode: GizmoMode) => void;
  setCameraProjection: (projection: CameraProjection) => void;
  toggleCameraProjection: () => void;
}

/**
 * True when 3D tools are the live ones: the 3D pane alone (or focused in compact), or Split mode
 * with the rail switched to 3D. Never true while only the 2D pane is showing.
 */
export function is3DContext(s: Pick<UIState, 'viewMode' | 'compact' | 'compactFocus' | 'railContext'>): boolean {
  if (s.compact) return s.compactFocus === '3d';
  if (s.viewMode === '3d') return true;
  return s.viewMode === 'split' && s.railContext === '3d';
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
  // Starts on Select so the first tap on the clay picks a part; brushes are an explicit choice.
  activeTool3D: 'select',
  previousTool3D: 'pull',
  brushRadius: 10,
  brushStrength: 0.35,
  paintOpacity: 0.45,
  brushSoftness: 0.65,
  grooveWidth: 3.5,
  grooveDepth: 2.5,
  grooveProfile: 'v',
  sculptMirrorX: true,
  sliceMode: 'trim',
  sliceFlip: false,
  pipeRadius: 5,
  pipeEndRadius: 5,
  remeshScope: 'all',
  remeshDetailMm: 1.0,
  remeshBlendMm: 2.5,
  paintColour: '#3D6B82',
  clayFinish: 'matte',
  pickedPartId: null,
  theme: loadTheme(),
  reduceTransparencyOverride: initialOverride,
  systemReduceTransparency: initialSystemRT,
  reduceTransparency: initialOverride ?? initialSystemRT,
  settingsOpen: false,
  contextPill: null,
  railContext: '2d',
  pencilDrawsFingersNavigate: loadPencilDrawsFingersNavigate(),
  snapEnabled: loadSnapEnabled(),
  snapGridMm: loadSnapGridMm(),
  gizmoMode: 'move',
  cameraProjection: 'perspective',
  shortcutsOpen: false,
  printCheckOpen: false,
  exportOpen: false,
  printStatus: 'unknown',
  galleryOpen: false,
  onboardingOpen: !loadOnboardingSeen(),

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
  setActiveTool3D: (tool) =>
    set((s) => (s.activeTool3D === tool ? s : { activeTool3D: tool, previousTool3D: s.activeTool3D })),

  openTool3D: (tool) =>
    set((s) => {
      const tools =
        s.activeTool3D === tool ? {} : { activeTool3D: tool, previousTool3D: s.activeTool3D };
      if (s.compact) return { ...tools, compactFocus: '3d' as const };
      if (s.viewMode === '2d') return { ...tools, viewMode: 'split' as const, railContext: '3d' as const };
      if (s.viewMode === 'split') return { ...tools, railContext: '3d' as const };
      return tools;
    }),

  toggleSecondaryTool3D: () =>
    set((s) => {
      if (!isBrushTool3D(s.activeTool3D)) return s;
      if (s.activeTool3D === 'smooth') {
        const back = s.previousTool3D === 'smooth' || !isBrushTool3D(s.previousTool3D) ? 'pull' : s.previousTool3D;
        return { activeTool3D: back, previousTool3D: 'smooth' };
      }
      return { activeTool3D: 'smooth', previousTool3D: s.activeTool3D };
    }),

  setBrushRadius: (radius) => set({ brushRadius: clampRange(radius, BRUSH_RADIUS_RANGE) }),
  adjustBrushRadius: (delta) =>
    set((s) => ({ brushRadius: clampRange(s.brushRadius + delta, BRUSH_RADIUS_RANGE) })),
  setBrushStrength: (strength) => set({ brushStrength: clampRange(strength, BRUSH_STRENGTH_RANGE) }),
  setPaintOpacity: (opacity) => set({ paintOpacity: clampRange(opacity, PAINT_OPACITY_RANGE) }),
  setBrushSoftness: (softness) => set({ brushSoftness: clampRange(softness, BRUSH_SOFTNESS_RANGE) }),
  setGrooveWidth: (width) => set({ grooveWidth: clampRange(width, GROOVE_WIDTH_RANGE) }),
  setGrooveDepth: (depth) => set({ grooveDepth: clampRange(depth, GROOVE_DEPTH_RANGE) }),
  setGrooveProfile: (profile) => set({ grooveProfile: profile }),
  setSculptMirrorX: (mirror) => set({ sculptMirrorX: mirror }),
  setSliceMode: (mode) => set({ sliceMode: mode }),
  setSliceFlip: (flip) => set({ sliceFlip: flip }),
  toggleSliceFlip: () => set((s) => ({ sliceFlip: !s.sliceFlip })),
  setPipeRadius: (radius) => set({ pipeRadius: clampRange(radius, PIPE_RADIUS_RANGE) }),
  setPipeEndRadius: (radius) => set({ pipeEndRadius: clampRange(radius, PIPE_RADIUS_RANGE) }),
  setRemeshScope: (scope) => set({ remeshScope: scope }),
  setRemeshDetailMm: (mm) => set({ remeshDetailMm: clampRange(mm, REMESH_DETAIL_MM_RANGE) }),
  setRemeshBlendMm: (mm) => set({ remeshBlendMm: clampRange(mm, REMESH_BLEND_MM_RANGE) }),
  setPaintColour: (hex) => set((s) => (/^#[0-9a-fA-F]{6}$/.test(hex) ? { paintColour: hex.toUpperCase() } : s)),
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
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  toggleShortcutsOpen: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  setPrintCheckOpen: (open) => set({ printCheckOpen: open }),
  setExportOpen: (open) => set({ exportOpen: open }),
  setPrintStatus: (status) => set((s) => (s.printStatus === status ? s : { printStatus: status })),
  setGalleryOpen: (open) => set({ galleryOpen: open }),
  setOnboardingOpen: (open) => {
    if (!open) saveOnboardingSeen();
    set({ onboardingOpen: open });
  },
  openContextPill: (nodeId, x, y) => set({ contextPill: { nodeId, x, y } }),
  closeContextPill: () => set((s) => (s.contextPill === null ? s : { contextPill: null })),
  setRailContext: (context) => set((s) => (s.railContext === context ? s : { railContext: context })),
  setPencilDrawsFingersNavigate: (on) => {
    savePencilDrawsFingersNavigate(on);
    set({ pencilDrawsFingersNavigate: on });
  },

  setSnapEnabled: (on) => {
    saveSnapEnabled(on);
    set({ snapEnabled: on });
  },

  toggleSnapEnabled: () =>
    set((s) => {
      const next = !s.snapEnabled;
      saveSnapEnabled(next);
      return { snapEnabled: next };
    }),

  setSnapGridMm: (grid) => {
    saveSnapGridMm(grid);
    set({ snapGridMm: grid });
  },

  setGizmoMode: (mode) => set({ gizmoMode: mode }),

  setCameraProjection: (projection) => set({ cameraProjection: projection }),

  toggleCameraProjection: () =>
    set((s) => ({
      cameraProjection: s.cameraProjection === 'perspective' ? 'orthographic' : 'perspective',
    })),
}));
