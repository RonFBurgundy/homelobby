import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abortHistoryImport,
  fetchHistoryImportSources,
  fetchHistoryImportStatus,
  fetchTasteMap,
  fetchTasteSources,
  finishHistoryImport,
  recordDiscoverEvent,
  sendHistoryImportPlays,
  sendTasteFeedback,
  startHistoryImport,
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

  it('calls the six history-import endpoints with CSRF on POSTs', async () => {
    const progress = {
      jobId: 'job/1',
      parsed: 2,
      imported: 2,
      duplicates: 0,
      skippedShort: 0,
      sentToListenbrainz: 1,
      totalPlays: 2,
      status: 'completed' as const,
      message: null,
    };
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        ok({ sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }] }),
      )
      .mockResolvedValueOnce(ok({ jobId: 'job/1' }))
      .mockResolvedValueOnce(ok({ accepted: 2, duplicates: 0, rejected: 0 }))
      .mockResolvedValueOnce(ok(progress))
      .mockResolvedValueOnce(ok(progress))
      .mockResolvedValueOnce(ok({ ...progress, status: 'failed', message: 'Aborted' }));

    expect((await fetchHistoryImportSources(f)).sources).toEqual([
      { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
    ]);
    expect(
      (await startHistoryImport('trackseerr', { format: 'ytmusic', sendToListenbrainz: true, totalPlays: 2 }, 'csrf-1', f)).jobId,
    ).toBe('job/1');
    expect(
      await sendHistoryImportPlays(
        'trackseerr',
        'job/1',
        { plays: [{ a: 'A', t: 'T', l: null, p: '2024-01-01T00:00:00Z', ms: 60_000 }], batchNo: 0 },
        'csrf-1',
        f,
      ),
    ).toEqual({ accepted: 2, duplicates: 0, rejected: 0 });
    expect((await fetchHistoryImportStatus('trackseerr', 'job/1', f)).status).toBe('completed');
    expect((await finishHistoryImport('trackseerr', 'job/1', 'csrf-1', f)).imported).toBe(2);
    expect((await abortHistoryImport('trackseerr', 'job/1', 'csrf-1', f)).status).toBe('failed');

    expect(String(f.mock.calls[0]?.[0])).toBe('/api/taste/history-import/sources');
    expect(String(f.mock.calls[1]?.[0])).toBe('/api/taste/history-import/trackseerr/jobs');
    expect(new Headers(f.mock.calls[1]?.[1]?.headers).get('X-CSRF-Token')).toBe('csrf-1');
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
      format: 'ytmusic',
      sendToListenbrainz: true,
      totalPlays: 2,
    });
    expect(String(f.mock.calls[2]?.[0])).toBe('/api/taste/history-import/trackseerr/jobs/job%2F1/plays');
    expect(new Headers(f.mock.calls[2]?.[1]?.headers).get('X-CSRF-Token')).toBe('csrf-1');
    expect(String(f.mock.calls[3]?.[0])).toBe('/api/taste/history-import/trackseerr/jobs/job%2F1');
    expect(String(f.mock.calls[4]?.[0])).toBe('/api/taste/history-import/trackseerr/jobs/job%2F1/finish');
    expect(new Headers(f.mock.calls[4]?.[1]?.headers).get('X-CSRF-Token')).toBe('csrf-1');
    expect(String(f.mock.calls[5]?.[0])).toBe('/api/taste/history-import/trackseerr/jobs/job%2F1/abort');
    expect(new Headers(f.mock.calls[5]?.[1]?.headers).get('X-CSRF-Token')).toBe('csrf-1');
  });
});
