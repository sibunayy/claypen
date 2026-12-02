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
  IconPull,
  IconPush,
  IconReshape,
  IconShapes,
  IconSmile,
  IconSmooth,
  IconTransform,
} from './Icons';
import styles from './ToolRail.module.css';

interface ToolItem<T extends string> {
  id: T;
  label: string;
  icon: ReactNode;
  /** Shown instead of the label when the tool is not available yet. */
  unavailable?: string;
}

const TOOLS_2D: Array<ToolItem<Tool2DId>> = [
  { id: 'select', label: 'Select', icon: <IconCursor /> },
  { id: 'draw', label: 'Draw', icon: <IconPencil /> },
  { id: 'shape', label: 'Shapes', icon: <IconShapes /> },
  { id: 'limb', label: 'Limb', icon: <IconLimb /> },
  { id: 'eyes', label: 'Eyes', icon: <IconEyes /> },
  { id: 'smile', label: 'Smile', icon: <IconSmile /> },
  { id: 'reshape', label: 'Reshape', icon: <IconReshape /> },
];

const TOOLS_3D: Array<ToolItem<Tool3DId>> = [
  { id: 'select', label: 'Select', icon: <IconCursor /> },
  { id: 'pull', label: 'Pull Clay', icon: <IconPull /> },
  { id: 'push', label: 'Push Clay', icon: <IconPush /> },
  { id: 'smooth', label: 'Smooth', icon: <IconSmooth /> },
  { id: 'grab', label: 'Grab', icon: <IconGrab /> },
  { id: 'groove', label: 'Groove', icon: <IconGroove /> },
  { id: 'paint', label: 'Paint', icon: <IconPaint /> },
  {
    id: 'move',
    label: 'Transform',
    icon: <IconTransform />,
    unavailable: 'Transform Gizmo arrives in Milestone 5',
  },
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
                  onClick={() => {
                    if (!unavailable) setActiveTool3d(tool.id);
                  }}
                >
                  {tool.icon}
                  <span className={styles.tooltip} aria-hidden="true">
                    {tool.unavailable ?? tool.label}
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
                  onClick={() => setActiveTool2d(tool.id)}
                >
                  {tool.icon}
                  <span className={styles.tooltip} aria-hidden="true">
                    {tool.label}
                  </span>
                </button>
              );
            })}
      </div>
    </aside>
  );
}
