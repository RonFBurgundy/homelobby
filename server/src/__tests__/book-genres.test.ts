import { describe, expect, it, vi } from 'vitest';
import { BookDiscoverItemSchema, BookDiscoverResponseSchema } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { hardcoverGenres, openLibraryGenres } from '../providers/bookGenres.js';
import { createBookDiscoverClient } from '../providers/index.js';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function client(token: string, respond: (url: string, body: string) => unknown) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) =>
    json(respond(String(input), typeof init?.body === 'string' ? init.body : '')),
  );
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    HARDCOVER_API_TOKEN: token,
  });
  return { fetchMock, discover: createBookDiscoverClient({ config, fetchImpl: fetchMock }) };
}

describe('Hardcover genres', () => {
  const cachedTags = {
    Genre: [
      { tag: ' science fiction ', category: 'Genre' },
      { tag: 'Science Fiction' },
      { tag: 'young adult' },
      { tag: 'Accessible book' },
      { tag: '' },
    ],
    Mood: [{ tag: 'Adventurous' }],
  };

  it('reads cached_tags from the list queries without extra requests', async () => {
    const bodies: string[] = [];
    const { discover, fetchMock } = client('token', (_url, body) => {
      bodies.push(body);
      const book = { id: 1, title: 'Dune', cached_tags: cachedTags };
      return {
        data: body.includes('reading_format_id')
          ? { popular_audiobooks: [book] }
          : { trending: [book], new_releases: [{ id: 2, title: 'Untagged' }] },
      };
    });

    const res = BookDiscoverResponseSchema.parse(await discover.getDiscoverRows());

    expect(res.rows[0]?.items[0]?.genres).toEqual(['Science Fiction', 'Young Adult']);
    expect(res.audiobookRows[0]?.items[0]?.genres).toEqual(['Science Fiction', 'Young Adult']);
    expect(res.rows[1]?.items[0]?.genres).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(bodies.join(' ').match(/cached_tags(?!:)/g)).toHaveLength(6);
  });

  it('caps at eight and tolerates unexpected shapes', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ tag: `Genre ${i}` }));
    expect(hardcoverGenres({ Genre: many })).toHaveLength(8);
    for (const bad of [null, undefined, 'x', [], {}, { Genre: 'Fantasy' }]) {
      expect(hardcoverGenres(bad)).toEqual([]);
    }
  });
});

describe('Open Library genres', () => {
  const subject = [
    'Accessible book',
    'Protected DAISY',
    'In library',
    'Alice (Fictitious character : Carroll), fiction',
    'open library staff picks',
    'niñas',
    'Fiction, science fiction, general',
    'Science Fiction',
    'Fantasy fiction',
    'BUSINESS & ECONOMICS / Organizational Behavior',
    'SELF-HELP / Personal Growth / General.',
    'Fiction, horror',
  ];

  it('keeps only genre subjects, deduped and title-cased', () => {
    expect(openLibraryGenres(subject)).toEqual([
      'Science Fiction',
      'Fantasy',
      'Self-Help',
      'Horror',
    ]);
    expect(openLibraryGenres(undefined)).toEqual([]);
  });

  it('caps at eight', () => {
    expect(
      openLibraryGenres([
        'Art',
        'Biography',
        'Business',
        'Classics',
        'Comics',
        'Cooking',
        'Crime',
        'Fantasy',
        'History',
        'Horror',
      ]),
    ).toHaveLength(8);
  });

  it('asks trending for subjects and maps them on both list shapes', async () => {
    const urls: string[] = [];
    const { discover, fetchMock } = client('', (url) => {
      urls.push(url);
      if (url.includes('/trending/')) {
        return { works: [{ key: '/works/1', title: 'A', subject: ['Magic', 'Fantasy'] }] };
      }
      if (url.includes('science_fiction')) {
        return { works: [{ key: '/works/2', title: 'B', subject }] };
      }
      return { works: [{ key: '/works/3', title: 'C' }] };
    });

    const res = BookDiscoverResponseSchema.parse(await discover.getDiscoverRows());

    expect(res.rows.map((row) => row.items[0]?.genres)).toEqual([
      ['Fantasy'],
      ['Science Fiction', 'Fantasy', 'Self-Help', 'Horror'],
      [],
    ]);
    expect(urls[0]).toContain('fields=key,title,author_name,first_publish_year,cover_i,subject');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('BookDiscoverItemSchema genres', () => {
  it('defaults to an empty list for payloads without them', () => {
    const old = {
      id: 'hardcover:1',
      title: 'Dune',
      authors: [],
      year: null,
      coverUrl: null,
      description: null,
      rating: null,
      isbn: null,
      seriesName: null,
      seriesPosition: null,
      provider: 'hardcover',
    };
    expect(BookDiscoverItemSchema.parse(old).genres).toEqual([]);
  });
});
