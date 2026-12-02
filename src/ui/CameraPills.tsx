import { useEffect, useState } from 'react';
import { useUIStore } from '../store/uiStore';
import { studioBus } from '../viewport3d/studioBus';
import type { ViewPreset } from '../viewport3d/cameraPresets';
import { IconChevronRight, IconOrbit } from './Icons';
import styles from './CameraPills.module.css';

const PRESETS: ReadonlyArray<{ id: ViewPreset; label: string }> = [
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
  { id: 'threeQuarter', label: '3/4' },
];

const ARIA: Record<ViewPreset, string> = {
  front: 'Front view',
  back: 'Back view',
  left: 'Left view',
  right: 'Right view',
  top: 'Top view',
  threeQuarter: 'Three quarter view',
};

/**
 * Floating camera orientation pills inside the 3D studio pane: view presets, Frame All /
 * Frame Selected, and the Orthographic ↔ Perspective toggle. Sits bottom-centre so it never
 * overlaps the rail, the quick bars (bottom-left) or the view caption (bottom-right); on narrow
 * Slide Over widths it collapses into a single "Views" trigger.
 */
export function CameraPills() {
  const cameraProjection = useUIStore((s) => s.cameraProjection);
  const [narrow, setNarrow] = useState(false);
  const [collapsed, setCollapsed] = useState(true);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 700px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (narrow && collapsed) {
    return (
      <button
        type="button"
        className={styles.trigger}
        aria-expanded="false"
        aria-label="Show camera views"
        data-testid="camera-trigger"
        onClick={() => setCollapsed(false)}
      >
        <IconOrbit />
        <span>Views</span>
      </button>
    );
  }

  return (
    <div className={styles.bar} role="group" aria-label="Camera orientation" data-testid="camera-pills">
      {narrow && (
        <button
          type="button"
          className={styles.pill}
          aria-label="Hide camera views"
          onClick={() => setCollapsed(true)}
        >
          <IconChevronRight />
        </button>
      )}
      {PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          className={styles.pill}
          aria-label={ARIA[p.id]}
          onClick={() => studioBus.setViewPreset(p.id)}
        >
          {p.label}
        </button>
      ))}
      <span className={styles.divider} aria-hidden="true" />
      <button type="button" className={styles.pill} aria-label="Frame all" onClick={() => studioBus.frameAll()}>
        Fit
      </button>
      <button
        type="button"
        className={styles.pill}
        aria-label="Frame selection"
        onClick={() => studioBus.frameSelected()}
      >
        Fit Sel
      </button>
      <button
        type="button"
        className={styles.pill}
        aria-label="Toggle orthographic projection"
        aria-pressed={cameraProjection === 'orthographic'}
        onClick={() => studioBus.toggleProjection()}
      >
        Ortho
      </button>
    </div>
  );
}
