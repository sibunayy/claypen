import { useEffect, useState, type RefObject } from 'react';
import { useUIStore } from '../store/uiStore';
import { measureBottomInset } from './measureObstruction';

/**
 * Bottom inset (px) a floating pill must lift by so the compact bottom sheet never hides it.
 * Measured after layout whenever the sheet snaps; 0 outside compact mode.
 */
export function useSheetInset(paneRef: RefObject<HTMLElement | null>): number {
  const compact = useUIStore((s) => s.compact);
  const sheetSnap = useUIStore((s) => s.bottomSheetSnap);
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (!compact) {
      setInset(0);
      return;
    }
    const id = requestAnimationFrame(() => setInset(measureBottomInset(paneRef.current)));
    return () => cancelAnimationFrame(id);
  }, [compact, sheetSnap, paneRef]);
  return inset;
}
