import { useEffect, useRef, useState } from 'react';
import { remeshTargetIds } from '../../core/document/editTargets';
import { useDocumentStore } from '../../store/documentStore';
import {
  REMESH_BLEND_MM_RANGE,
  REMESH_DETAIL_MM_RANGE,
  useUIStore,
  type RemeshScope,
} from '../../store/uiStore';
import { studioBus } from '../../viewport3d/studioBus';
import { ClaySlider } from '../ClaySlider';
import { IconRemesh } from '../Icons';
import styles from './Inspector.module.css';

/** Plain-English one-liner for the toast after a remesh. */
function doneMessage(requested: number, used: number): string {
  const base = 'Remeshed into 1 piece';
  return used > requested + 0.05 ? `${base} (detail eased to ${used.toFixed(1)} mm to fit)` : base;
}

/**
 * Voxel Remesh: fuses the chosen parts and their Cut Outs into ONE smooth, watertight piece you can
 * sculpt. Detail sets how fine the new surface is; Smooth Join sets how softly touching parts blend.
 */
export function RemeshSection() {
  const selectedIds = useDocumentStore((s) => s.selectedIds);
  const doc = useDocumentStore((s) => s.history.present);
  const commitVoxelRemesh = useDocumentStore((s) => s.commitVoxelRemesh);
  const showToast = useDocumentStore((s) => s.showToast);
  const scopePref = useUIStore((s) => s.remeshScope);
  const detail = useUIStore((s) => s.remeshDetailMm);
  const blend = useUIStore((s) => s.remeshBlendMm);
  const setScope = useUIStore((s) => s.setRemeshScope);
  const setDetail = useUIStore((s) => s.setRemeshDetailMm);
  const setBlend = useUIStore((s) => s.setRemeshBlendMm);

  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const hasSelection = selectedIds.length > 0;
  const scope: RemeshScope = scopePref === 'selected' && hasSelection ? 'selected' : 'all';
  const targetCount = remeshTargetIds(doc, scope, selectedIds).length;

  const run = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await studioBus.runVoxelRemesh(scope, detail, blend);
      if (!outcome) return;
      if (!outcome.mesh) {
        showToast('Nothing to remesh yet');
        return;
      }
      const id = commitVoxelRemesh(outcome.mesh, outcome.targetIds);
      if (id === null) showToast('Nothing to remesh yet');
      else showToast(doneMessage(outcome.requestedVoxelSizeMm, outcome.voxelSizeMm));
    } catch {
      showToast("Couldn't remesh that. Try again");
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <div className={styles.section} data-testid="remesh-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>Voxel Remesh</span>
        <span className={styles.sectionValue}>
          {targetCount} {targetCount === 1 ? 'part' : 'parts'}
        </span>
      </div>
      <p className={styles.hint}>
        Fuse parts and Cut Outs into one smooth piece of clay you can sculpt anywhere.
      </p>

      <div className={styles.segmented} role="radiogroup" aria-label="Which parts">
        <button
          type="button"
          role="radio"
          aria-checked={scope === 'selected'}
          disabled={!hasSelection || busy}
          className={`${styles.segBtn} ${scope === 'selected' ? styles.segBtnActive : ''}`}
          data-testid="remesh-scope-selected"
          onClick={() => setScope('selected')}
        >
          Selected
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={scope === 'all'}
          disabled={busy}
          className={`${styles.segBtn} ${scope === 'all' ? styles.segBtnActive : ''}`}
          data-testid="remesh-scope-all"
          onClick={() => setScope('all')}
        >
          All Parts
        </button>
      </div>

      <div className={styles.sliderStack}>
        <ClaySlider
          label="Detail"
          value={detail}
          min={REMESH_DETAIL_MM_RANGE.min}
          max={REMESH_DETAIL_MM_RANGE.max}
          step={0.1}
          unit="mm"
          disabled={busy}
          formatValue={(v) => `${v.toFixed(1)} mm${v <= 0.75 ? ' Fine' : v >= 1.65 ? ' Coarse' : ''}`}
          onLiveChange={setDetail}
          onCommit={() => undefined}
        />
        <ClaySlider
          label="Smooth Join"
          value={blend}
          min={REMESH_BLEND_MM_RANGE.min}
          max={REMESH_BLEND_MM_RANGE.max}
          step={0.5}
          unit="mm"
          disabled={busy}
          formatValue={(v) => `${v.toFixed(1)} mm${v <= 0.25 ? ' Crisp' : v >= 5.75 ? ' Blended' : ''}`}
          onLiveChange={setBlend}
          onCommit={() => undefined}
        />
      </div>

      <button
        type="button"
        className={`${styles.actionBtn} ${styles.fullBtn} ${styles.primaryBtn}`}
        disabled={busy || targetCount === 0}
        aria-busy={busy}
        data-testid="remesh-bake"
        onClick={() => void run()}
      >
        <IconRemesh />
        {busy ? 'Remeshing…' : 'Remesh & Bake'}
      </button>
      <p className={styles.hint} role="status" aria-live="polite">
        {busy ? 'Fusing your clay. This takes a moment.' : 'You can undo this in one step.'}
      </p>
    </div>
  );
}
