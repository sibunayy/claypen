import type { DocumentPart } from '../../core/document/types';
import { compiledOperation } from '../../core/document/toSceneParts';
import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import { ClaySlider } from '../ClaySlider';
import { IconConvert } from '../Icons';
import { CLAY_SWATCHES, paramsPatch, rgbEqual, rgbToHex, type Rgb } from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

const PUPIL_SWATCHES: ReadonlyArray<{ id: string; label: string; rgb: Rgb }> = [
  { id: 'ink', label: 'Ink', rgb: [0.1, 0.09, 0.1] },
  ...CLAY_SWATCHES.filter((s) => ['charcoal', 'sky', 'sage', 'berry'].includes(s.id)),
];

function LimbControls({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const p = part.params;
  const name = part.name;
  const caps = p.roundCaps !== false;
  return (
    <div className={styles.sliderStack}>
      <ClaySlider
        label="Start Thickness"
        value={p.startThickness ?? 9}
        min={1}
        max={40}
        step={0.5}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { startThickness: v }))}
        onCommit={() => edit.commit(`Start Thickness ${name}`)}
      />
      <ClaySlider
        label="End Thickness"
        value={p.endThickness ?? 5}
        min={1}
        max={40}
        step={0.5}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { endThickness: v }))}
        onCommit={() => edit.commit(`End Thickness ${name}`)}
      />
      <div className={styles.switchRow}>
        <span className={styles.sectionLabel} id={`caps-${part.id}`}>
          Rounded Caps
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={caps}
          aria-labelledby={`caps-${part.id}`}
          className={styles.switch}
          disabled={disabled}
          onClick={() => {
            edit.live(paramsPatch(part, { roundCaps: !caps }));
            edit.commit(`Caps ${name}`);
          }}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
    </div>
  );
}

function EyesControls({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const p = part.params;
  const name = part.name;
  const pupil = p.pupilColour;
  const setToolOption = useDocumentStore((s) => s.setToolOption);
  const choose = (rgb: Rgb | null): void => {
    if (rgb === null) {
      const next: Record<string, unknown> = { ...part.params };
      delete next.pupilColour;
      edit.live({ params: next as unknown as DocumentPart['params'] });
    } else {
      edit.live(paramsPatch(part, { pupilColour: rgb }));
      setToolOption('pupilColour', rgb);
    }
    edit.commit(`Pupils ${name}`);
  };
  return (
    <div className={styles.sliderStack}>
      <ClaySlider
        label="Spacing"
        value={p.eyeSpacing ?? 18}
        min={6}
        max={44}
        step={0.5}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { eyeSpacing: v }))}
        onCommit={() => edit.commit(`Spacing ${name}`)}
      />
      <ClaySlider
        label="Eye Size"
        value={p.eyeRadius ?? 4.5}
        min={1.5}
        max={12}
        step={0.1}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { eyeRadius: v, radius: v, halfThickness: v }))}
        onCommit={() => edit.commit(`Eye Size ${name}`)}
      />
      <ClaySlider
        label="Inset / Protrude"
        value={p.eyeInset ?? 1.6}
        min={-4}
        max={8}
        step={0.1}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { eyeInset: v }))}
        onCommit={() => edit.commit(`Eyes ${name}`)}
      />
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel} id={`pupil-${part.id}`}>
          Pupil Colour
        </span>
      </div>
      <div className={styles.swatchGrid} role="radiogroup" aria-labelledby={`pupil-${part.id}`}>
        <button
          type="button"
          role="radio"
          aria-checked={!pupil}
          aria-label="No pupils"
          title="No pupils"
          disabled={disabled}
          className={`${styles.swatchBtn} ${!pupil ? styles.swatchBtnActive : ''}`}
          onClick={() => choose(null)}
        >
          <span className={`${styles.swatchDot} ${styles.noneDot}`} aria-hidden="true">
            –
          </span>
        </button>
        {PUPIL_SWATCHES.map((sw) => {
          const active = !!pupil && rgbEqual(sw.rgb, pupil);
          return (
            <button
              key={sw.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={sw.label}
              title={sw.label}
              disabled={disabled}
              className={`${styles.swatchBtn} ${active ? styles.swatchBtnActive : ''}`}
              onClick={() => choose(sw.rgb)}
            >
              <span
                className={styles.swatchDot}
                style={{ backgroundColor: rgbToHex(sw.rgb) }}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SmileControls({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const edit = useEdit(part.id);
  const toggleCutOut = useDocumentStore((s) => s.toggleCutOut);
  const groove = compiledOperation(part) === 'subtract';
  const name = part.name;
  return (
    <div className={styles.sliderStack}>
      <div className={styles.segmented} role="radiogroup" aria-label="Smile style">
        <button
          type="button"
          role="radio"
          aria-checked={!groove}
          disabled={disabled}
          className={`${styles.segBtn} ${!groove ? styles.segBtnActive : ''}`}
          onClick={() => groove && toggleCutOut(part.id)}
        >
          Raised Ribbon
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={groove}
          disabled={disabled}
          className={`${styles.segBtn} ${groove ? styles.segBtnActive : ''}`}
          onClick={() => !groove && toggleCutOut(part.id)}
        >
          Carved Groove
        </button>
      </div>
      <ClaySlider
        label={groove ? 'Groove Thickness' : 'Ribbon Thickness'}
        value={part.params.smileThickness ?? 2.6}
        min={1}
        max={8}
        step={0.1}
        unit="mm"
        disabled={disabled}
        onLiveChange={(v) => edit.live(paramsPatch(part, { smileThickness: v }))}
        onCommit={() => edit.commit(`Thickness ${name}`)}
      />
    </div>
  );
}

function FreeEditControls({ part }: { part: DocumentPart }) {
  const falloff = useDocumentStore((s) => s.toolOptions.reshapeFalloff);
  const setToolOption = useDocumentStore((s) => s.setToolOption);
  const convert = useDocumentStore((s) => s.convertSelectedToFreehand);
  const parametric = part.shape !== 'freehand';
  return (
    <div className={styles.sliderStack}>
      {parametric ? (
        <>
          <button type="button" className={styles.primaryBtn} onClick={convert}>
            <IconConvert />
            Convert to Free Edit
          </button>
          <p className={styles.hint}>Turns this shape into points you can drag. You can also double-tap it.</p>
        </>
      ) : (
        <>
          <ClaySlider
            label="Smooth Falloff"
            value={falloff}
            min={0}
            max={10}
            step={1}
            decimals={0}
            onLiveChange={(v) => setToolOption('reshapeFalloff', Math.round(v))}
            onCommit={() => undefined}
          />
          <p className={styles.hint}>
            Drag a point to bend the clay. Tap a + to add one; drag a point far away to remove it.
          </p>
        </>
      )}
    </div>
  );
}

/** Controls that only make sense for one kind of part (or for the Reshape tool). */
export function KindSection({ part, disabled }: { part: DocumentPart; disabled: boolean }) {
  const tool = useUIStore((s) => s.activeTool2d);
  const showFreeEdit = part.shape === 'freehand' || tool === 'reshape';
  if (part.shape !== 'limb' && part.shape !== 'eyes' && part.shape !== 'smile' && !showFreeEdit) {
    return null;
  }
  const title =
    part.shape === 'limb'
      ? 'Limb'
      : part.shape === 'eyes'
        ? 'Eyes'
        : part.shape === 'smile'
          ? 'Smile'
          : 'Free Edit';
  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>{title}</span>
      </div>
      {part.shape === 'limb' && <LimbControls part={part} disabled={disabled} />}
      {part.shape === 'eyes' && <EyesControls part={part} disabled={disabled} />}
      {part.shape === 'smile' && <SmileControls part={part} disabled={disabled} />}
      {showFreeEdit && part.shape !== 'limb' && part.shape !== 'eyes' && part.shape !== 'smile' && (
        <FreeEditControls part={part} />
      )}
    </div>
  );
}
