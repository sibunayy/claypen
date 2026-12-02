import { describe, expect, it } from 'vitest';
import {
  loadPencilDrawsFingersNavigate,
  loadReduceTransparency,
  loadSplitRatio,
  loadTheme,
  savePencilDrawsFingersNavigate,
  saveReduceTransparency,
  saveSplitRatio,
  saveTheme,
  type StorageLike,
} from './persistence';
import { DEFAULT_SPLIT_RATIO } from './splitMath';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('persistence', () => {
  it('persists and restores splitRatio', () => {
    const storage = createMemoryStorage();
    expect(loadSplitRatio(storage)).toBe(DEFAULT_SPLIT_RATIO);

    saveSplitRatio(1 / 3, storage);
    expect(loadSplitRatio(storage)).toBeCloseTo(1 / 3, 5);
  });

  it('falls back to default splitRatio for invalid stored values', () => {
    const storage = createMemoryStorage();
    storage.setItem('claypen.splitRatio', 'not-a-number');
    expect(loadSplitRatio(storage)).toBe(DEFAULT_SPLIT_RATIO);

    storage.setItem('claypen.splitRatio', '1.5');
    expect(loadSplitRatio(storage)).toBe(DEFAULT_SPLIT_RATIO);
  });

  it('persists theme and reduceTransparency', () => {
    const storage = createMemoryStorage();
    expect(loadTheme(storage)).toBe('system');
    expect(loadReduceTransparency(storage)).toBe(false);

    saveTheme('light', storage);
    saveReduceTransparency(true, storage);

    expect(loadTheme(storage)).toBe('light');
    expect(loadReduceTransparency(storage)).toBe(true);
  });

  it('persists the shared Pencil-draws-fingers-navigate preference (default on)', () => {
    const storage = createMemoryStorage();
    expect(loadPencilDrawsFingersNavigate(storage)).toBe(true);
    savePencilDrawsFingersNavigate(false, storage);
    expect(loadPencilDrawsFingersNavigate(storage)).toBe(false);
    savePencilDrawsFingersNavigate(true, storage);
    expect(loadPencilDrawsFingersNavigate(storage)).toBe(true);
  });
});