import type { DocumentPart } from '../../core/document/types';
import type { ProjectionView } from '../../core/projection/project2d';
import { resolveSideProfile } from '../../core/sdf/primitives';
import { ClaySlider } from '../ClaySlider';
import {
  backThicknessPatch,
  depthOffsetPatch,
  frontThicknessPatch,
  meltPatch,
  paramsPatch,
  taperPatch,
  thicknessPatch,
  totalThickness,
} from './partPatches';
import styles from './Inspector.module.css';
import { useEdit } from './useEdit';

const ROUND_KINDS = new Set(['limb', 'eyes', 'smile']);

const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** Core clay sliders: Melt, Roundness, Thickness (front/back/taper/depth in Side view). */
export function ClaySection({
  part,
  view,
  disabled,
}: {
  part: DocumentPart;
  view: ProjectionView;
  disabled: boolean;
}) {
  const edit = useEdit(part.id);
  const name = part.name;
  const extruded = !ROUND_KINDS.has(part.shape);
  const profile = resolveSideProfile(part.params);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionLabel}>Clay</span>
        <span className={styles.sectionValue}>{view === 'side' ? 'Side profile' : 'Front view'}</span>
      </div>
      <div className={styles.sliderStack}>
        <ClaySlider
          label="Melt"
          value={part.meltRadius}
          min={0}
          max={12}
          step={0.1}
          unit="mm"
          disabled={disabled}
          onLiveChange={(v) => edit.live(meltPatch(v))}
          onCommit={() => edit.commit(`Melt ${name}`)}
        />
        {extruded && (
          <ClaySlider
            label="Roundness"
            value={part.params.roundness}
            min={0}
            max={20}
            step={0.1}
            unit="mm"
            disabled={disabled}
            onLiveChange={(v) => edit.live(paramsPatch(part, { roundness: v }))}
            onCommit={() => edit.commit(`Roundness ${name}`)}
          />
        )}
        {extruded && view === 'front' && (
          <ClaySlider
            label="Thickness"
            value={totalThickness(part)}
            min={1}
            max={80}
            step={0.5}
            unit="mm"
            disabled={disabled}
            onLiveChange={(v) => edit.live(thicknessPatch(part, v))}
            onCommit={() => edit.commit(`Thickness ${name}`)}
          />
        )}
        {extruded && view === 'side' && (
          <>
            <ClaySlider
              label="Front Thickness"
              value={profile.front}
              min={0.5}
              max={80}
              step={0.5}
              unit="mm"
              disabled={disabled}
              onLiveChange={(v) => edit.live(frontThicknessPatch(part, v))}
              onCommit={() => edit.commit(`Front Thickness ${name}`)}
            />
            <ClaySlider
              label="Back Thickness"
              value={profile.back}
              min={0.5}
              max={80}
              step={0.5}
              unit="mm"
              disabled={disabled}
              onLiveChange={(v) => edit.live(backThicknessPatch(part, v))}
              onCommit={() => edit.commit(`Back Thickness ${name}`)}
            />
            <ClaySlider
              label="Front Taper"
              value={profile.frontTaper}
              min={-0.5}
              max={0.5}
              step={0.01}
              formatValue={pct}
              disabled={disabled}
              onLiveChange={(v) => edit.live(taperPatch(part, 'front', v))}
              onCommit={() => edit.commit(`Front Taper ${name}`)}
            />
            <ClaySlider
              label="Back Taper"
              value={profile.backTaper}
              min={-0.5}
              max={0.5}
              step={0.01}
              formatValue={pct}
              disabled={disabled}
              onLiveChange={(v) => edit.live(taperPatch(part, 'back', v))}
              onCommit={() => edit.commit(`Back Taper ${name}`)}
            />
          </>
        )}
        {view === 'side' && (
          <ClaySlider
            label="Depth Offset"
            value={part.transform.position[2]}
            min={-40}
            max={40}
            step={0.5}
            unit="mm"
            disabled={disabled}
            onLiveChange={(v) => edit.live(depthOffsetPatch(part, v))}
            onCommit={() => edit.commit(`Depth ${name}`)}
          />
        )}
      </div>
    </div>
  );
}
