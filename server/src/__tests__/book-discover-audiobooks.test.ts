import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createBookDiscoverClient } from '../providers/index.js';

const BOOK_DATA = {
  trending: [{ id: 1, title: 'Dune', image: { url: 'https://x/dune.jpg' } }],
  new_releases: [{ id: 2, title: 'Wind and Truth', image: { url: 'https://x/wt.jpg' } }],
  scifi_fantasy: [{ id: 3, title: 'Hyperion', image: { url: 'https://x/h.jpg' } }],
  mystery_thriller: [{ id: 4, title: 'Gone Girl', image: { url: 'https://x/g.jpg' } }],
};

const AUDIO_DATA = {
  popular_audiobooks: [
    {
      id: 11,
      title: 'Project Hail Mary',
      image: { url: 'https://x/phm.jpg' },
      contributions: [{ author: { name: 'Andy Weir' } }],
    },
  ],
  new_audiobooks: [{ id: 12, title: 'Fresh Listen', image: { url: 'https://x/fl.jpg' } }],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type AudioMode = 'ok' | 'gql-errors' | 'http-500';

function setup(audioMode: AudioMode, token = 'hc-secret-token') {
  const bodies: string[] = [];
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    bodies.push(body);
    if (body.includes('reading_format_id')) {
      if (audioMode === 'http-500') return new Response('boom', { status: 500 });
      if (audioMode === 'gql-errors') return json({ errors: [{ message: 'field not found' }] });
      return json({ data: AUDIO_DATA });
    }
    return json({ data: BOOK_DATA });
  });
  const warn = vi.fn();
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    HARDCOVER_API_TOKEN: token,
    SHELFMARK_URL: 'http://192.168.1.11:8084',
  });
  const client = createBookDiscoverClient({ config, fetchImpl: fetchMock, logger: { warn } });
  return { client, fetchMock, bodies, warn };
}

describe('Hardcover audiobook discover rows', () => {
  it('sends a separate audiobook query and maps rows', async () => {
    const { client, fetchMock, bodies } = setup('ok');
    const res = await client.getDiscoverRows();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies.filter((b) => b.includes('reading_format_id'))).toHaveLength(1);
    expect(res.provider).toBe('hardcover');
    expect(res.rows).toHaveLength(4);
    expect(res.audiobookRows.map((r) => r.key)).toEqual([
      'audiobooks_popular',
      'audiobooks_new_releases',
    ]);
    expect(res.audiobookRows.map((r) => r.title)).toEqual([
      'Popular Audiobooks',
      'New Audiobook Releases',
    ]);
    expect(res.audiobookRows[0]?.items[0]).toMatchObject({
      id: 'hardcover:11',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });
  });

  it.each<AudioMode>(['gql-errors', 'http-500'])(
    'empties audiobook rows but keeps book rows on %s',
    async (mode) => {
      const { client, warn } = setup(mode);
      const res = await client.getDiscoverRows();

      expect(res.provider).toBe('hardcover');
      expect(res.rows.map((r) => r.key)).toEqual([
        'trending',
        'new_releases',
        'scifi_fantasy',
        'mystery_thriller',
      ]);
      expect(res.audiobookRows).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('hc-secret-token');
    },
  );

  it('returns no audiobook rows and sends no audiobook request without a token', async () => {
    const { client, bodies } = setup('ok', '');
    const res = await client.getDiscoverRows();
    expect(bodies.filter((b) => b.includes('reading_format_id'))).toHaveLength(0);
    expect(res.audiobookRows).toEqual([]);
  });
});
