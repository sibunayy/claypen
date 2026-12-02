import { useEffect, useRef, useState } from 'react';
import { importFileViaStudio } from '../io/importFile';
import { IconImport } from './Icons';
import styles from './DropOverlay.module.css';

function carriesFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  return types !== undefined && Array.from(types).includes('Files');
}

/**
 * Inter-app drag and drop: dragging a `.stl` or `.claypen.json` over the window shows a calm frosted
 * overlay; dropping imports it through the studio's shared worker. An enter / leave depth counter
 * keeps the overlay steady while the pointer crosses child elements.
 */
export function DropOverlay() {
  const [active, setActive] = useState(false);
  const depthRef = useRef(0);

  useEffect(() => {
    const reset = (): void => {
      depthRef.current = 0;
      setActive(false);
    };

    const onDragEnter = (e: DragEvent): void => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depthRef.current += 1;
      setActive(true);
    };
    const onDragOver = (e: DragEvent): void => {
      if (!carriesFiles(e)) return;
      e.preventDefault(); // required so the browser allows the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: DragEvent): void => {
      if (!carriesFiles(e)) return;
      depthRef.current = Math.max(0, depthRef.current - 1);
      if (depthRef.current === 0) setActive(false);
    };
    const onDrop = (e: DragEvent): void => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      reset();
      const files = Array.from(e.dataTransfer?.files ?? []);
      // Models arrive one at a time so each one is grounded and selected in turn.
      void (async () => {
        for (const file of files) await importFileViaStudio(file);
      })();
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('blur', reset);
    };
  }, []);

  if (!active) return null;
  return (
    <div className={styles.overlay} data-testid="drop-overlay" role="presentation">
      <div className={styles.card}>
        <span className={styles.icon}>
          <IconImport />
        </span>
        <p className={styles.text}>Drop to import STL or ClayPen project</p>
      </div>
    </div>
  );
}
