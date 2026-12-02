import { describe, expect, it } from 'vitest';
import { formatToyDate } from './toyDate';

// Wednesday 14 October 2026, 15:30 local time.
const NOW = new Date(2026, 9, 14, 15, 30, 0).getTime();
const minutes = (n: number) => NOW - n * 60_000;

describe('formatToyDate', () => {
  it('reads like a person would say it', () => {
    expect(formatToyDate(NOW - 5_000, NOW)).toBe('Just now');
    expect(formatToyDate(minutes(12), NOW)).toBe('12 min ago');
    expect(formatToyDate(minutes(180), NOW)).toBe('3 h ago');
    expect(formatToyDate(new Date(2026, 9, 13, 23, 0).getTime(), NOW)).toBe('Yesterday');
    expect(formatToyDate(new Date(2026, 9, 11, 9, 0).getTime(), NOW)).toBe('3 days ago');
    expect(formatToyDate(new Date(2026, 9, 1, 9, 0).getTime(), NOW)).toBe('1 Oct');
    expect(formatToyDate(new Date(2025, 11, 25, 9, 0).getTime(), NOW)).toBe('25 Dec 2025');
  });

  it('is empty for a broken timestamp', () => {
    expect(formatToyDate(Number.NaN, NOW)).toBe('');
  });
});
