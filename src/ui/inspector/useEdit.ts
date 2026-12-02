import { useMemo } from 'react';
import type { PartPatch } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';

export interface PartEditor {
  /** Live preview (no undo entry). */
  live: (patch: PartPatch) => void;
  /** Ends the gesture: one undo step with a human label like "Melt Star". */
  commit: (label: string) => void;
}

/** Live-edit / commit pair bound to one part. Both callbacks are referentially stable per part. */
export function useEdit(partId: string): PartEditor {
  const updatePartLive = useDocumentStore((s) => s.updatePartLive);
  const commitPartChange = useDocumentStore((s) => s.commitPartChange);
  return useMemo(
    () => ({
      live: (patch: PartPatch) => updatePartLive(partId, patch),
      commit: (label: string) => commitPartChange(label),
    }),
    [partId, updatePartLive, commitPartChange],
  );
}
