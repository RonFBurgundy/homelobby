import { describe, expect, it } from 'vitest';
import {
  CreateBookRequestSchema,
  CreateMusicRequestSchema,
  type CreateBookRequest,
} from '@homelobby/shared';
import { toBookRequestPayload, toMusicRequestPayload } from '../../services/requestPayloads';
import { clampList, clampText } from '../payloadLimits';

const BOOK: CreateBookRequest = {
  kind: 'ebook',
  externalId: null,
  title: 'Dune',
  authors: ['Frank Herbert'],
  publishYear: 1965,
  isbn: null,
  coverUrl: 'https://example.test/c.jpg',
  provider: null,
  seriesName: null,
  seriesPosition: null,
  sourceUrl: null,
  note: '',
};

describe('clampText and clampList', () => {
  it('trims then slices text', () => {
    expect(clampText('  abcdef  ', 3)).toBe('abc');
    expect(clampText('ab', 3)).toBe('ab');
  });

  it('trims, drops empties, then slices entries and the list', () => {
    expect(clampList([' alpha ', '   ', 'beta', 'gamma'], 2, 3)).toEqual(['alp', 'bet']);
  });
});

describe('toBookRequestPayload', () => {
  it('fits oversized metadata to the schema', () => {
    const out = toBookRequestPayload({
      ...BOOK,
      title: 't'.repeat(600),
      authors: Array.from({ length: 25 }, (_, i) => `${i}${'a'.repeat(300)}`),
      publishYear: 850,
      coverUrl: `https://example.test/${'c'.repeat(600)}`,
      seriesName: 's'.repeat(200),
      sourceUrl: `https://example.test/${'s'.repeat(600)}`,
    });
    expect(out.title).toHaveLength(240);
    expect(out.authors).toHaveLength(20);
    expect(out.authors[0]).toHaveLength(120);
    expect(out.seriesName).toHaveLength(160);
    expect(out.publishYear).toBeNull();
    expect(out.coverUrl).toBeNull();
    expect(out.sourceUrl).toBeNull();
    expect(CreateBookRequestSchema.safeParse(out).success).toBe(true);
  });

  it('leaves in-range values alone', () => {
    expect(toBookRequestPayload(BOOK)).toEqual(BOOK);
  });
});

describe('toMusicRequestPayload', () => {
  it('fits oversized metadata to the schema', () => {
    const out = toMusicRequestPayload({
      itemType: 'track',
      title: 't'.repeat(300),
      artist: 'a'.repeat(300),
      album: 'b'.repeat(300),
      coverUrl: null,
      releaseDate: null,
      foreignId: null,
    });
    expect(out.title).toHaveLength(200);
    expect(CreateMusicRequestSchema.safeParse(out).success).toBe(true);
  });
});
