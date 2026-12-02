import type { ReactNode } from 'react';
import { useUIStore, type Tool2DId, type Tool3DId } from '../store/uiStore';
import {
  IconCursor,
  IconEyes,
  IconGrab,
  IconGroove,
  IconLimb,
  IconOrbit,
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
  { id: 'orbit', label: 'Orbit', icon: <IconOrbit /> },
  { id: 'pull', label: 'Pull Clay', icon: <IconPull /> },
  { id: 'push', label: 'Push Clay', icon: <IconPush /> },
  { id: 'smooth', label: 'Smooth', icon: <IconSmooth /> },
  { id: 'grab', label: 'Grab', icon: <IconGrab /> },
  { id: 'groove', label: 'Groove', icon: <IconGroove /> },
  { id: 'paint', label: 'Paint', icon: <IconPaint /> },
  { id: 'transform', label: 'Transform', icon: <IconTransform /> },
];

export function ToolRail() {
  const viewMode = useUIStore((s) => s.viewMode);
  const compact = useUIStore((s) => s.compact);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const activeTool2d = useUIStore((s) => s.activeTool2d);
  const activeTool3d = useUIStore((s) => s.activeTool3d);
  const setActiveTool2d = useUIStore((s) => s.setActiveTool2d);
  const setActiveTool3d = useUIStore((s) => s.setActiveTool3d);

  const is3dMode = compact ? compactFocus === '3d' : viewMode === '3d';

  return (
    <aside
      className={styles.rail}
      data-tool-rail="true"
      aria-label={is3dMode ? '3D Sculpt and Paint Tools' : '2D Sketch Tools'}
    >
      <div className={styles.stack}>
        {is3dMode
          ? TOOLS_3D.map((tool) => {
              const active = activeTool3d === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className={`${styles.toolButton} ${active ? styles.toolActive : ''}`}
                  aria-label={`${tool.label} (arrives in Milestone 4)`}
                  aria-pressed={active}
                  aria-disabled="true"
                  title={`${tool.label} (arrives in Milestone 4)`}
                  onClick={() => setActiveTool3d(tool.id)}
                >
                  {tool.icon}
                  <span className={styles.tooltip} aria-hidden="true">
                    {tool.label}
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
                  aria-label={`${tool.label} (arrives in Milestone 3)`}
                  aria-pressed={active}
                  aria-disabled="true"
                  title={`${tool.label} (arrives in Milestone 3)`}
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
