import { useUIStore } from '../store/uiStore';
import { InspectorContent } from './InspectorContent';
import styles from './RightPanel.module.css';

export function RightPanel() {
  const compact = useUIStore((s) => s.compact);
  const panelOpen = useUIStore((s) => s.panelOpen);

  if (compact || !panelOpen) {
    return null;
  }

  return (
    <aside className={styles.panel} data-inspector-panel="true" aria-label="Inspector and Layers">
      <InspectorContent />
    </aside>
  );
}
