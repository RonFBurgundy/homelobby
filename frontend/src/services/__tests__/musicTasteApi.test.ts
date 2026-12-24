import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchTasteMap,
  fetchTasteSources,
  recordDiscoverEvent,
  sendTasteFeedback,
  undoTasteFeedback,
} from '../musicTasteApi';

const ok = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.restoreAllMocks());

describe('musicTasteApi', () => {
  it('parses sources and the map, passing the window', async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ok({ sources: [{ id: 'trackseerr', label: 'TrackSeerr' }] }))
      .mockResolvedValueOnce(
        ok({
          genres: [],
          artists: [],
          links: [],
          window: '30d',
          builtAt: 'now',
          status: 'building',
          name: '',
          deezerId: '',
          imageUrl: '',
        }),
      );
    expect((await fetchTasteSources(f)).sources[0]?.id).toBe('trackseerr');
    expect((await fetchTasteMap('30d', f)).status).toBe('building');
    expect(String(f.mock.calls[1]?.[0])).toBe('/api/taste/map?window=30d');
  });

  it('sends the CSRF token on mutations and encodes undo keys', async () => {
    const settings = {
      likedGenres: [],
      hiddenGenres: [],
      moreArtists: [],
      hiddenArtists: [],
      suggestedGenres: [],
    };
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        ok({ ...settings, effect: { lifted: 1, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] } }),
      )
      .mockResolvedValueOnce(ok(settings));
    await sendTasteFeedback({ kind: 'more_artist', name: 'Beck' }, 'tok', f);
    await undoTasteFeedback('hide_genre', 'a/b', 'tok', f);
    const first = f.mock.calls[0]?.[1];
    expect(new Headers(first?.headers).get('X-CSRF-Token')).toBe('tok');
    expect(String(f.mock.calls[1]?.[0])).toBe('/api/taste/feedback/hide_genre/a%2Fb');
  });

  it('recordDiscoverEvent never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    await expect(
      recordDiscoverEvent({ row: 'gems', artist: 'Beck', event: 'shown' }, 'tok', f),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
