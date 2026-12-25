import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MusicPlaylist, MusicPlaylistTrack } from '@homelobby/shared';
import { PlaylistTrackList } from '../views/requests/PlaylistTrackList';
import {
  describePlaylistCounts,
  markRequested,
  selectAllRequestable,
  summarizeTracks,
  trackChip,
  type PlaylistTrackEntry,
} from '../views/requests/playlistSelection';
import { ApiError } from '../../services/api';
import { requestPlaylistTrack } from '../../services/trackseerrApi';

function track(
  title: string,
  availability: MusicPlaylistTrack['availability'],
  requestState: MusicPlaylistTrack['requestState'],
  requestable: boolean,
): MusicPlaylistTrack {
  return { title, artist: 'Artist', album: null, position: null, availability, requestState, requestable };
}

const tracks: MusicPlaylistTrack[] = [
  track('Have', 'available', null, false),
  track('Want', 'missing', 'not_requested', true),
  track('Asked', 'missing', 'requested', false),
  track('Loading', 'missing', 'downloading', false),
  track('Unsure', 'pending', null, false),
  track('Skip', 'ignored', null, false),
];
const entries: PlaylistTrackEntry[] = tracks.map((t, i) => ({ key: `k${i}`, track: t }));
const noop = (): void => undefined;

function render(
  list: readonly PlaylistTrackEntry[],
  totals: { total: number | null; missing: number | null } | null = null,
  selected: string[] = [],
): string {
  return renderToStaticMarkup(
    <PlaylistTrackList
      playlistId="p1"
      entries={list}
      totals={totals}
      selectedKeys={new Set(selected)}
      requestingId={null}
      batchBusy={false}
      onToggle={noop}
      onToggleAll={noop}
      onRequestOne={noop}
      onRequestSelected={noop}
      onRequestMissing={noop}
    />,
  );
}

describe('trackChip', () => {
  it('maps each state to its tone and label', () => {
    expect(trackChip(tracks[0]!)).toEqual({ tone: 'success', label: 'In library' });
    expect(trackChip(tracks[1]!)).toEqual({ tone: 'off', label: 'Missing' });
    expect(trackChip(tracks[2]!)).toEqual({ tone: 'attention', label: 'Requested' });
    expect(trackChip(tracks[3]!)).toEqual({ tone: 'info', label: 'Downloading' });
    expect(trackChip(tracks[4]!)).toEqual({ tone: 'neutral', label: 'Checking' });
    expect(trackChip(tracks[5]!)).toEqual({ tone: 'neutral', label: 'Ignored' });
  });
});

describe('PlaylistTrackList availability', () => {
  it('renders a chip per row', () => {
    const html = render(entries);
    for (const label of ['In library', 'Missing', 'Requested', 'Downloading', 'Checking', 'Ignored']) {
      expect(html).toContain(label);
    }
  });

  it('offers request button and checkbox only for requestable tracks', () => {
    const html = render(entries);
    expect(html.match(/Request track/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Select Want"');
    for (const title of ['Have', 'Asked', 'Loading', 'Unsure', 'Skip']) {
      expect(html).not.toContain(`aria-label="Select ${title}"`);
    }
  });

  it('shows the Request missing shortcut with the requestable count', () => {
    expect(render(entries)).toContain('Request missing (1)');
  });

  it('shows server totals in the header', () => {
    expect(render(entries, { total: 10, missing: 4 })).toContain('6 of 10 in library');
    expect(render(entries, { total: 10, missing: 4 })).toContain('4 missing');
  });

  it('falls back to counting rows when totals are absent', () => {
    expect(summarizeTracks(tracks, null)).toEqual({ total: 6, missing: 3, inLibrary: 3 });
    expect(render(entries)).toContain('3 of 6 in library');
  });

  it('an optimistic request hides the button and shows Requested', () => {
    const optimistic = entries.map((e) => (e.key === 'k1' ? { ...e, track: markRequested(e.track) } : e));
    const html = render(optimistic);
    expect(html).not.toContain('Request track');
    expect(html).toContain('Request missing (0)');
  });
});

describe('selection excludes non-requestable tracks', () => {
  it('select-all only picks requestable entries', () => {
    const selected = selectAllRequestable(entries, (e) => e.track.requestable);
    expect([...selected]).toEqual(['k1']);
  });
});

describe('describePlaylistCounts', () => {
  const base: MusicPlaylist = {
    id: '1', name: 'P', service: 'spotify', description: '', posterUrl: null, enabled: true,
    trackCount: 12, missingCount: null, availableCount: null,
  };
  it('is null while counts are unknown', () => {
    expect(describePlaylistCounts(base)).toBeNull();
  });
  it('reports missing tracks and the all-in-library case', () => {
    expect(describePlaylistCounts({ ...base, missingCount: 5, availableCount: 7 })).toBe('12 tracks · 5 missing');
    expect(describePlaylistCounts({ ...base, missingCount: 0, availableCount: 12 })).toBe('12 tracks · All in library');
  });
});

describe('requestPlaylistTrack', () => {
  const input = {
    itemType: 'track' as const, title: 'Want', artist: 'Artist', album: null,
    coverUrl: null, releaseDate: null, foreignId: null,
  };
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('returns requested on success', async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(json(201, { ok: true, requestId: 'r1', status: 'pending' }));
    await expect(requestPlaylistTrack(input, 'csrf', 'p1', f)).resolves.toEqual({ status: 'requested' });
  });

  it('treats 409 as a conflict outcome with the server message and refreshed tracks', async () => {
    const f = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(409, { error: 'This track is already available or has already been requested' }))
      .mockResolvedValueOnce(json(200, { playlistId: 'p1', tracks: [tracks[0]], total: 1, missing: 0, synced: true }));
    const outcome = await requestPlaylistTrack(input, 'csrf', 'p1', f);
    expect(outcome.status).toBe('conflict');
    if (outcome.status === 'conflict') {
      expect(outcome.message).toContain('already available');
      expect(outcome.refreshed?.missing).toBe(0);
      expect(outcome.refreshError).toBeNull();
    }
    expect(String(f.mock.calls[1]?.[0])).toBe('/api/requests/music/playlists/p1/tracks');
  });

  it('reports a refresh failure on conflict instead of swallowing it', async () => {
    const f = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(409, { error: 'dup' }))
      .mockResolvedValueOnce(json(502, { error: 'Unable to reach TrackSeerr' }));
    const outcome = await requestPlaylistTrack(input, 'csrf', 'p1', f);
    expect(outcome).toMatchObject({ status: 'conflict', refreshed: null, refreshError: 'Unable to reach TrackSeerr' });
  });

  it('rethrows non-409 failures', async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(json(502, { error: 'Unable to submit music request' }));
    await expect(requestPlaylistTrack(input, 'csrf', 'p1', f)).rejects.toBeInstanceOf(ApiError);
  });
});
