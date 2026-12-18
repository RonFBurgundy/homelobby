import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TrackseerrListen } from '@homelobby/shared';
import { ListeningHistoryBody, formatPlayedAt } from '../music';
import { fetchMusicListens } from '../../services/accountApi';

const now = new Date('2026-12-17T12:00:00Z');

function listen(id: string, title: string): TrackseerrListen {
  return {
    id,
    artist: 'Daft Punk',
    title,
    album: 'Discovery',
    playedAt: '2026-12-17T11:55:00Z',
    source: 'plex',
    lastfmStatus: 'sent',
    listenbrainzStatus: 'sent',
  };
}

describe('formatPlayedAt', () => {
  it('formats relative and absolute times', () => {
    expect(formatPlayedAt('2026-12-17T11:59:40Z', now)).toBe('just now');
    expect(formatPlayedAt('2026-12-17T11:55:00Z', now)).toBe('5 min ago');
    expect(formatPlayedAt('2026-12-17T09:00:00Z', now)).toBe('3 h ago');
    expect(formatPlayedAt('2026-12-10T09:00:00Z', now)).toBe('2026-12-10');
    expect(formatPlayedAt('garbage', now)).toBe('');
  });
});

describe('ListeningHistoryBody', () => {
  it('renders items and Load more', () => {
    const html = renderToStaticMarkup(
      <ListeningHistoryBody
        items={[listen('1', 'One More Time'), listen('2', 'Digital Love')]}
        hasMore
        loading={false}
        error={null}
        now={now}
        onLoadMore={vi.fn()}
      />,
    );
    expect(html).toContain('One More Time');
    expect(html).toContain('Digital Love');
    expect(html).toContain('Daft Punk — Discovery');
    expect(html).toContain('Load more');
  });

  it('renders the empty state and alert', () => {
    const empty = renderToStaticMarkup(
      <ListeningHistoryBody items={[]} hasMore={false} loading={false} error={null} now={now} onLoadMore={vi.fn()} />,
    );
    expect(empty).toContain('Nothing played yet.');
    expect(empty).not.toContain('Load more');
    const err = renderToStaticMarkup(
      <ListeningHistoryBody items={[]} hasMore={false} loading={false} error="boom" now={now} onLoadMore={vi.fn()} />,
    );
    expect(err).toContain('role="alert"');
  });
});

describe('fetchMusicListens', () => {
  it('requests limit and offset', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ configured: true, items: [], hasMore: false }), { status: 200 }),
    );
    const res = await fetchMusicListens({ limit: 20, offset: 40 }, fetchMock);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/account/music/listens?limit=20&offset=40');
    expect(res.hasMore).toBe(false);
  });
});
