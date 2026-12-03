import type { DocumentPart } from '../../core/document/types';
import { selectSelectedPart, useDocumentStore } from '../../store/documentStore';
import { bakePartToSculpt } from '../../store/meshUndo';
import { PIPE_RADIUS_RANGE, useUIStore } from '../../store/uiStore';
import { ClaySlider } from '../ClaySlider';
import { IconMirrorX, IconPipe } from '../Icons';
import { paramsPatch } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

/** The selected part when it is an editable (unlocked) pipe, else undefined. */
export function useSelectedPipe(): DocumentPart | undefined {
  const part = useDocumentStore(selectSelectedPart);
  return part && part.shape === 'pipe' ? part : undefined;
}

/** Radius + End Taper for the Pipe tool: edit the selected pipe live, or set the next pipe's size. */
export function PipeSliders({ pipe }: { pipe: DocumentPart | undefined }) {
  const pipeRadius = useUIStore((s) => s.pipeRadius);
  const pipeEndRadius = useUIStore((s) => s.pipeEndRadius);
  const setPipeRadius = useUIStore((s) => s.setPipeRadius);
  const setPipeEndRadius = useUIStore((s) => s.setPipeEndRadius);
  const edit = useEdit(pipe?.id ?? '');
  const locked = pipe?.locked === true;

  const radius = pipe ? (pipe.params.pipeRadius ?? pipeRadius) : pipeRadius;
  const endRadius = pipe ? (pipe.params.pipeEndRadius ?? radius) : pipeEndRadius;

  const applyToPipe = (r0: number, r1: number): void => {
    if (!pipe || locked) return;
    const max = Math.max(r0, r1);
    edit.live(paramsPatch(pipe, { pipeRadius: r0, pipeEndRadius: r1, radius: max, halfThickness: max }));
  };

  return (
    <div className={styles.sliderStack}>
      <ClaySlider
        label="Radius"
        value={radius}
        min={PIPE_RADIUS_RANGE.min}
        max={PIPE_RADIUS_RANGE.max}
        step={0.5}
        unit="mm"
        disabled={locked}
        onLiveChange={(v) => {
          setPipeRadius(v);
          applyToPipe(v, endRadius);
        }}
        onCommit={() => {
          if (pipe && !locked) edit.commit(`Pipe Radius ${pipe.name}`);
        }}
      />
      <ClaySlider
        label="End Taper"
        value={endRadius}
        min={PIPE_RADIUS_RANGE.min}
        max={PIPE_RADIUS_RANGE.max}
        step={0.5}
        unit="mm"
        disabled={locked}
        onLiveChange={(v) => {
          setPipeEndRadius(v);
          applyToPipe(radius, v);
        }}
        onCommit={() => {
          if (pipe && !locked) edit.commit(`Pipe End Taper ${pipe.name}`);
        }}
      />
    </div>
  );
}

/** Mirror X + "Bake for Sculpting" buttons shared by the Inspector section. */
export function PipeActions({ pipe }: { pipe: DocumentPart | undefined }) {
  const sculptMirrorX = useUIStore((s) => s.sculptMirrorX);
  const setSculptMirrorX = useUIStore((s) => s.setSculptMirrorX);
  const toggleMirror = useDocumentStore((s) => s.toggleMirror);
  const showToast = useDocumentStore((s) => s.showToast);
  const mirror = pipe ? pipe.mirrorX : sculptMirrorX;

  return (
    <>
      <button
        type="button"
        aria-pressed={mirror}
        disabled={pipe?.locked === true}
        className={`${styles.actionBtn} ${styles.fullBtn} ${mirror ? styles.actionBtnOn : ''}`}
        data-testid="pipe-mirror-x"
        onClick={() => {
          const next = !mirror;
          setSculptMirrorX(next);
          if (pipe && pipe.mirrorX !== next) toggleMirror(pipe.id);
        }}
      >
        <IconMirrorX />
        Mirror X
      </button>
      <button
        type="button"
        className={`${styles.actionBtn} ${styles.fullBtn}`}
        disabled={!pipe || pipe.locked}
        data-testid="pipe-bake"
        title={pipe ? 'Turn this pipe into clay you can sculpt' : 'Draw or pick a pipe first'}
        onClick={() => {
          if (pipe && bakePartToSculpt(pipe.id, `Bake ${pipe.name}`)) showToast('Pipe baked: ready to sculpt');
        }}
      >
        <IconPipe />
        Bake for Sculpting
      </button>
    </>
  );
}

/** Inspector controls while the Pipe tool is the live 3D tool. */
export function PipeSection() {
  const pipe = useSelectedPipe();
  return (
    <div className={styles.section} data-testid="pipe-section">
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>Pipe</span>
        <span className={styles.sectionValue}>{pipe ? pipe.name : 'Next pipe'}</span>
      </div>
      <p className={styles.hint}>
        {pipe
          ? 'Drag a glowing dot to reshape it, or drag on the clay to draw another.'
          : 'Drag across the clay to draw a smooth pipe that hugs it.'}
      </p>
      <PipeSliders pipe={pipe} />
      <PipeActions pipe={pipe} />
    </div>
  );
}
