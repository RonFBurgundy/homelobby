import { describe, expect, it, vi } from 'vitest';
import type { MusicDiscoveryItem, MusicDiscoveryRow } from '@homelobby/shared';
import { appendRowPage } from '../views/musicRowPaging';
import { fetchMusicForMeRowPage } from '../../services/trackseerrApi';

const item = (id: string): MusicDiscoveryItem => ({ id, title: id, artist: 'A' }) as MusicDiscoveryItem;
const row = (key: string, ids: string[]): MusicDiscoveryRow => ({
  key,
  title: key,
  kind: 'albums',
  items: ids.map(item),
});

describe('appendRowPage', () => {
  it('appends only to the matching row and leaves others untouched', () => {
    const a = row('a', ['1']);
    const b = row('b', ['9']);
    const next = appendRowPage([a, b], 'a', { items: [item('2'), item('3')] });
    expect(next[0]?.items.map((i) => i.id)).toEqual(['1', '2', '3']);
    expect(next[1]).toBe(b);
  });

  it('de-duplicates by item id, including within the page', () => {
    const next = appendRowPage([row('a', ['1', '2'])], 'a', {
      items: [item('2'), item('3'), item('3')],
    });
    expect(next[0]?.items.map((i) => i.id)).toEqual(['1', '2', '3']);
  });

  it('returns the same row when nothing new is added', () => {
    const a = row('a', ['1']);
    expect(appendRowPage([a], 'a', { items: [item('1')] })[0]).toBe(a);
  });
});

describe('fetchMusicForMeRowPage', () => {
  it('requests the encoded row URL with offset and limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ key: 'a b', title: 'T', kind: 'albums', items: [], offset: 20, hasMore: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const page = await fetchMusicForMeRowPage('a b', 20, 10, fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/requests/music/for-me/rows/a%20b?offset=20&limit=10',
    );
    expect(page.offset).toBe(20);
  });
});
