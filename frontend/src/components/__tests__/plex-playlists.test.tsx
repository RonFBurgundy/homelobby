import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlexPlaylistSummary } from '@homelobby/shared';
import { PlexPlaylistsGroupView } from '../views/requests/PlexPlaylistsGroup';
import {
  describePlexPlaylistMeta,
  formatDuration,
  formatTrackLength,
} from '../views/requests/plexPlaylists';
import { fetchPlexPlaylistItems, fetchPlexPlaylists } from '../../services/trackseerrApi';

const playlists: PlexPlaylistSummary[] = [
  {
    ratingKey: '1',
    title: 'Road Trip',
    kind: 'regular',
    trackCount: 12,
    durationMs: 4_500_000,
    thumbUrl: null,
    updatedAt: null,
  },
  {
    ratingKey: '2',
    title: 'Focus',
    kind: 'smart',
    trackCount: 1,
    durationMs: 600_000,
    thumbUrl: null,
    updatedAt: null,
  },
];

describe('formatDuration', () => {
  it('formats hours and minutes', () => {
    expect(formatDuration(4_500_000)).toBe('1 h 15 m');
    expect(formatDuration(3_600_000)).toBe('1 h 0 m');
  });
  it('formats sub-hour and empty values', () => {
    expect(formatDuration(600_000)).toBe('10 m');
    expect(formatDuration(0)).toBe('0 m');
    expect(formatDuration(Number.NaN)).toBe('0 m');
  });
  it('formats track lengths and meta', () => {
    expect(formatTrackLength(185_000)).toBe('3:05');
    expect(describePlexPlaylistMeta(1, 600_000)).toBe('1 track · 10 m');
    expect(describePlexPlaylistMeta(12, 4_500_000)).toBe('12 tracks · 1 h 15 m');
  });
});

describe('PlexPlaylistsGroupView', () => {
  const base = { selectedKey: null, items: [], itemsLoading: false, error: null, onSelect: vi.fn() };

  it('renders both playlists with meta', () => {
    const html = renderToStaticMarkup(<PlexPlaylistsGroupView {...base} playlists={playlists} />);
    expect(html).toContain('From your Plex (2)');
    expect(html).toContain('Road Trip');
    expect(html).toContain('12 tracks · 1 h 15 m');
    expect(html).toContain('Focus');
  });

  it('renders nothing when empty', () => {
    expect(renderToStaticMarkup(<PlexPlaylistsGroupView {...base} playlists={[]} />)).toBe('');
  });

  it('shows read-only tracks for the selected playlist', () => {
    const html = renderToStaticMarkup(
      <PlexPlaylistsGroupView
        {...base}
        playlists={playlists}
        selectedKey="1"
        items={[{ id: '9', title: 'Song', artist: 'Band', album: 'LP', durationMs: 185_000 }]}
      />,
    );
    expect(html).toContain('Song');
    expect(html).toContain('Band');
    expect(html).toContain('3:05');
    expect(html).not.toContain('Request');
  });
});

describe('Plex playlist API helpers', () => {
  it('calls the expected URLs', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async (input) =>
        new Response(
          JSON.stringify(String(input).endsWith('/items') ? { items: [] } : { configured: true, playlists: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    await fetchPlexPlaylists(fetchMock);
    await fetchPlexPlaylistItems('42', fetchMock);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/requests/music/plex-playlists');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/requests/music/plex-playlists/42/items');
  });
});
