import { describe, expect, it } from 'vitest';
import type { BookDiscoverRow } from '@homelobby/shared';
import { audiobookTabRows } from '../views/audiobookTabRows';

const row = (key: string): BookDiscoverRow => ({ key, title: key, items: [] });

describe('audiobookTabRows', () => {
  it('returns audiobook rows when present', () => {
    const audio = [row('audiobooks_popular')];
    expect(audiobookTabRows(audio, [row('trending')])).toBe(audio);
  });

  it('falls back to book rows when no audiobook rows exist', () => {
    const books = [row('trending')];
    expect(audiobookTabRows([], books)).toBe(books);
  });
});
