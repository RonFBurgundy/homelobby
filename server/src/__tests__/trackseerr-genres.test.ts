import { describe, expect, it } from 'vitest';
import { normalizeGenres } from '../providers/trackseerr.js';

describe('normalizeGenres', () => {
  it('keeps trimmed non-empty strings and drops everything else', () => {
    expect(normalizeGenres([' indie rock ', '', '  ', 5, null, 'folk'])).toEqual(['indie rock', 'folk']);
  });
  it('caps at ten and returns undefined for nothing usable', () => {
    expect(normalizeGenres(Array.from({ length: 15 }, (_, i) => `g${i}`))).toHaveLength(10);
    expect(normalizeGenres([])).toBeUndefined();
    expect(normalizeGenres('rock')).toBeUndefined();
    expect(normalizeGenres(undefined)).toBeUndefined();
  });
});
