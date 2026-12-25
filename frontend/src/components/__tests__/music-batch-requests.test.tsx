import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MusicPlaylistTrack } from '@homelobby/shared';
import { PlaylistTrackList } from '../views/requests/PlaylistTrackList';
import {
  buildBatchItems,
  markRequested,
  selectAllRequestable,
  toggleSelection,
  type PlaylistTrackEntry,
} from '../views/requests/playlistSelection';
import { describeBatchResult, postMusicBatchRequest } from '../../services/trackseerrApi';

const tracks: MusicPlaylistTrack[] = [
  { title: 'One', artist: 'Alpha', album: 'First', position: 1, availability: 'missing', requestState: 'not_requested', requestable: true },
  { title: 'Two', artist: '', album: null, position: 2, availability: 'missing', requestState: 'not_requested', requestable: true },
];
const entries: PlaylistTrackEntry[] = tracks.map((track, i) => ({ key: `k${i}`, track }));

describe('playlist selection helpers', () => {
  it('toggleSelection adds and removes without mutating', () => {
    const empty: ReadonlySet<string> = new Set();
    const added = toggleSelection(empty, 'a');
    expect([...added]).toEqual(['a']);
    expect(empty.size).toBe(0);
    expect(toggleSelection(added, 'a').size).toBe(0);
  });

  it('selectAllRequestable skips non-requestable entries', () => {
    const selected = selectAllRequestable(entries, (e) => e.key !== 'k0');
    expect([...selected]).toEqual(['k1']);
  });

  it('buildBatchItems matches the single-request mapping', () => {
    expect(buildBatchItems(tracks)).toEqual([
      { itemType: 'track', title: 'One', artist: 'Alpha', album: 'First', coverUrl: null, releaseDate: null, foreignId: null },
      { itemType: 'track', title: 'Two', artist: 'Unknown artist', album: null, coverUrl: null, releaseDate: null, foreignId: null },
    ]);
  });

  it('describeBatchResult mentions skipped only when > 0', () => {
    expect(describeBatchResult(3, 0)).toBe('Requested 3 tracks');
    expect(describeBatchResult(1, 0)).toBe('Requested 1 track');
    expect(describeBatchResult(3, 2)).toBe(
      'Requested 3 tracks, 2 skipped (already requested or over quota)',
    );
  });
});

describe('PlaylistTrackList', () => {
  const noop = (): void => undefined;
  function render(selected: string[], requested: string[] = []): string {
    return renderToStaticMarkup(
      <PlaylistTrackList
        playlistId="p1"
        entries={requested.length ? entries.map((e) => (requested.includes(e.key) ? { ...e, track: markRequested(e.track) } : e)) : entries}
        totals={null}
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

  it('renders labelled checkboxes and the selected counter button', () => {
    const html = render(['k0', 'k1']);
    expect(html).toContain('aria-label="Select One"');
    expect(html).toContain('aria-label="Select Two"');
    expect(html).toContain('Select all');
    expect(html).toContain('Request selected (2)');
  });

  it('disables the button at zero and drops the checkbox of requested tracks', () => {
    const html = render([], ['k0']);
    expect(html).toContain('Request selected (0)');
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Request selected \(0\)"|aria-label="Request selected \(0\)"[^>]*disabled/);
    expect(html).not.toContain('aria-label="Select One"');
    expect(html).toContain('aria-label="Select Two"');
  });
});

describe('postMusicBatchRequest', () => {
  it('sends CSRF header and the requests body, and parses the response', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, requested: 2, skipped: 0 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const items = buildBatchItems(tracks);
    const result = await postMusicBatchRequest(items, 'csrf-1', fetchMock);
    expect(result).toEqual({ ok: true, requested: 2, skipped: 0 });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/requests/music/requests/batch');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(JSON.parse(String(init?.body))).toEqual({ requests: items });
  });
});
