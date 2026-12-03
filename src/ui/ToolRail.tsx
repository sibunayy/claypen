import type { ReactNode } from 'react';
import { is3DContext, useUIStore, type Tool2DId, type Tool3DId } from '../store/uiStore';
import {
  IconCursor,
  IconEyes,
  IconGrab,
  IconGroove,
  IconLimb,
  IconPaint,
  IconPencil,
  IconPipe,
  IconPull,
  IconPush,
  IconRemesh,
  IconReshape,
  IconShapes,
  IconSlice,
  IconSmile,
  IconSmooth,
  IconTransform,
} from './Icons';
import styles from './ToolRail.module.css';

interface ToolItem<T extends string> {
  id: T;
  /** Full name: the accessible name and the long-press tooltip. */
  label: string;
  /** The 10 px label printed inside the button, so nobody relies on hover to learn a tool. */
  short: string;
  icon: ReactNode;
  /** Shown instead of the label when the tool is not available yet. */
  unavailable?: string;
}

const ICON_SIZE = 24;

const TOOLS_2D: Array<ToolItem<Tool2DId>> = [
  { id: 'select', label: 'Select', short: 'Select', icon: <IconCursor width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'draw', label: 'Draw', short: 'Draw', icon: <IconPencil width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'shape', label: 'Shapes', short: 'Shapes', icon: <IconShapes width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'reshape', label: 'Reshape', short: 'Reshape', icon: <IconReshape width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'limb', label: 'Limb', short: 'Limb', icon: <IconLimb width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'eyes', label: 'Eyes', short: 'Eyes', icon: <IconEyes width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'smile', label: 'Smile', short: 'Smile', icon: <IconSmile width={ICON_SIZE} height={ICON_SIZE} /> },
];

const TOOLS_3D: Array<ToolItem<Tool3DId>> = [
  { id: 'select', label: 'Select', short: 'Select', icon: <IconCursor width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'transform', label: 'Transform', short: 'Move', icon: <IconTransform width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'pull', label: 'Pull Clay', short: 'Pull', icon: <IconPull width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'push', label: 'Push Clay', short: 'Push', icon: <IconPush width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'smooth', label: 'Smooth', short: 'Smooth', icon: <IconSmooth width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'grab', label: 'Grab', short: 'Grab', icon: <IconGrab width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'groove', label: 'Groove', short: 'Crease', icon: <IconGroove width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'paint', label: 'Paint', short: 'Paint', icon: <IconPaint width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'slice', label: 'Slice', short: 'Slice', icon: <IconSlice width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'pipe', label: 'Pipe', short: 'Pipe', icon: <IconPipe width={ICON_SIZE} height={ICON_SIZE} /> },
  { id: 'remesh', label: 'Voxel Remesh', short: 'Remesh', icon: <IconRemesh width={ICON_SIZE} height={ICON_SIZE} /> },
];

export function ToolRail() {
  const viewMode = useUIStore((s) => s.viewMode);
  const compact = useUIStore((s) => s.compact);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const railContext = useUIStore((s) => s.railContext);
  const activeTool2d = useUIStore((s) => s.activeTool2d);
  const activeTool3d = useUIStore((s) => s.activeTool3D);
  const setActiveTool2d = useUIStore((s) => s.setActiveTool2d);
  const setActiveTool3d = useUIStore((s) => s.setActiveTool3D);
  const setRailContext = useUIStore((s) => s.setRailContext);

  const is3dMode = is3DContext({ viewMode, compact, compactFocus, railContext });
  // In Live Split View the rail sits beside the 2D pane; this pill lets the user reach the 3D
  // brushes without leaving Split. The single-pane modes already know which tools they need.
  const showContextPill = !compact && viewMode === 'split';

  return (
    <aside
      className={styles.rail}
      data-tool-rail="true"
      aria-label={is3dMode ? '3D Sculpt and Paint Tools' : '2D Sketch Tools'}
    >
      <div className={styles.stack}>
        {showContextPill && (
          <div className={styles.contextPill} role="group" aria-label="Tool set">
            {(['2d', '3d'] as const).map((ctx) => (
              <button
                key={ctx}
                type="button"
                className={`${styles.contextBtn} ${railContext === ctx ? styles.contextBtnActive : ''}`}
                aria-pressed={railContext === ctx}
                aria-label={ctx === '2d' ? 'Sketch tools' : 'Sculpt and paint tools'}
                title={ctx === '2d' ? 'Sketch tools (2D)' : 'Sculpt and paint tools (3D)'}
                data-testid={`rail-context-${ctx}`}
                onClick={() => setRailContext(ctx)}
              >
                {ctx === '2d' ? '2D' : '3D'}
              </button>
            ))}
          </div>
        )}
        {is3dMode
          ? TOOLS_3D.map((tool) => {
              const active = activeTool3d === tool.id;
              const unavailable = tool.unavailable !== undefined;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className={`${styles.toolButton} ${active && !unavailable ? styles.toolActive : ''} ${
                    unavailable ? styles.toolUnavailable : ''
                  }`}
                  aria-label={tool.label}
                  aria-pressed={unavailable ? undefined : active}
                  aria-disabled={unavailable ? true : undefined}
                  tabIndex={unavailable ? -1 : 0}
                  title={tool.unavailable ?? tool.label}
                  data-testid={`tool-3d-${tool.id}`}
                  data-tool-button="true"
                  onClick={() => {
                    if (!unavailable) setActiveTool3d(tool.id);
                  }}
                >
                  {tool.icon}
                  <span className={styles.toolLabel} aria-hidden="true">
                    {tool.short}
                  </span>
                </button>
              );
            })
          : TOOLS_2D.map((tool) => {
              const active = activeTool2d === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className={`${styles.toolButton} ${active ? styles.toolActive : ''}`}
                  aria-label={tool.label}
                  aria-pressed={active}
                  title={tool.label}
                  data-testid={`tool-2d-${tool.id}`}
                  data-tool-button="true"
                  onClick={() => setActiveTool2d(tool.id)}
                >
                  {tool.icon}
                  <span className={styles.toolLabel} aria-hidden="true">
                    {tool.short}
                  </span>
                </button>
              );
            })}
      </div>
    </aside>
  );
}
