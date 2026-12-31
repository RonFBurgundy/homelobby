import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type MusicDiscoveryItem,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type MusicLibraryTrack,
} from '@homelobby/shared';
import { MusicLibraryView } from '../views';
import {
  MusicLibraryAlbumModal,
  MusicLibraryArtistModal,
  MusicLibraryGrid,
  MusicLibraryAlbumCard,
  MusicLibraryTrackList,
} from '../views/musicLibrary/MusicLibraryParts';
import { albumFacts, formatTrackDuration, trackNumberLabel } from '../views/musicLibrary/musicLibraryFormat';
import { MusicCoverCard } from '../media';
import { isInMusicLibrary } from '../../discover/providers/music';
import { createLibraryFormatsLookup, LibraryFormatsStore } from '../../hooks/useLibraryFormats';
import {
  fetchMusicLibraryAlbum,
  fetchMusicLibraryAlbums,
  fetchMusicLibraryArtists,
} from '../../services';
import { createDefaultPageRegistry, visibleNavItems } from '../../pages';
import { getDefaultDiscoverSections } from '../../discover';

const album: MusicLibraryAlbum = {
  sourceId: 'navidrome',
  id: 'a1',
  title: 'Abbey <b>Road</b>',
  artist: 'The Beatles',
  artistId: 'ar1',
  year: 1969,
  genres: ['Rock'],
  trackCount: 2,
  durationSeconds: 442,
  musicBrainzId: null,
  coverUrl: '/api/music-library/navidrome/cover/al-a1',
};
const otherSourceAlbum: MusicLibraryAlbum = { ...album, sourceId: 'fakemusic', id: 'f1', title: 'Zeta Sessions', coverUrl: null };
const artist: MusicLibraryArtist = {
  sourceId: 'navidrome',
  id: 'ar1',
  name: 'The Beatles',
  albumCount: 2,
  musicBrainzId: null,
  coverUrl: null,
};
const tracks: MusicLibraryTrack[] = [
  { id: 's1', title: 'Come Together', trackNumber: 1, discNumber: 1, durationSeconds: 259, artist: 'The Beatles' },
  { id: 's2', title: 'Something', trackNumber: 2, discNumber: 1, durationSeconds: 183, artist: null },
];

describe('music library formatting', () => {
  it('formats durations, facts and track numbers', () => {
    expect(formatTrackDuration(259)).toBe('4:19');
    expect(formatTrackDuration(3727)).toBe('1:02:07');
    expect(formatTrackDuration(null)).toBeNull();
    expect(albumFacts(album)).toEqual(['1969', '2 tracks', '7:22']);
    expect(albumFacts({ year: null, trackCount: 1, durationSeconds: null })).toEqual(['1 track']);
    expect(trackNumberLabel(tracks[0]!, false)).toBe('01');
    expect(trackNumberLabel({ ...tracks[0]!, discNumber: 2, trackNumber: 4 }, true)).toBe('2-04');
    expect(trackNumberLabel({ ...tracks[0]!, trackNumber: null }, false)).toBeNull();
  });
});

describe('music library components', () => {
  it('renders albums from several sources in one grid, escaping markup', () => {
    const html = renderToStaticMarkup(
      <MusicLibraryGrid
        items={[album, otherSourceAlbum]}
        gridClass="grid"
        keyOf={(a) => `${a.sourceId}:${a.id}`}
        render={(a) => <MusicLibraryAlbumCard album={a} onOpen={vi.fn()} />}
      />,
    );
    expect(html).toContain('The Beatles');
    expect(html).toContain('Zeta Sessions');
    expect(html).toContain('/api/music-library/navidrome/cover/al-a1');
    expect(html).not.toContain('<b>Road</b>');
  });

  it('lists tracks in order as text with no stream or download link', () => {
    const html = renderToStaticMarkup(<MusicLibraryTrackList tracks={tracks} />);
    expect(html.indexOf('Come Together')).toBeLessThan(html.indexOf('Something'));
    expect(html).toContain('4:19');
    expect(html).not.toContain('href=');
    expect(html).not.toContain('<audio');
  });

  it('renders the album and artist dialogs with the open-in-your-app note', () => {
    const albumHtml = renderToStaticMarkup(
      <MusicLibraryAlbumModal album={album} tracks={tracks} loading={false} error={null} onClose={vi.fn()} />,
    );
    expect(albumHtml).toContain('role="dialog"');
    expect(albumHtml).toContain('Open this album in your music app');
    expect(albumHtml).toContain('Come Together');
    const failed = renderToStaticMarkup(
      <MusicLibraryAlbumModal album={album} tracks={[]} loading={false} error="Unable to load tracks." onClose={vi.fn()} />,
    );
    expect(failed).toContain('role="alert"');
    const artistHtml = renderToStaticMarkup(
      <MusicLibraryArtistModal artist={artist} albums={[album]} loading={false} error={null} onOpenAlbum={vi.fn()} onClose={vi.fn()} />,
    );
    expect(artistHtml).toContain('aria-label="Close artist details"');
    expect(artistHtml).toContain('2 albums');
    expect(artistHtml).toContain('aria-label="View album Abbey &lt;b&gt;Road&lt;/b&gt;"');
  });

  it('renders the page view shell with the eye, search and refresh', () => {
    const html = renderToStaticMarkup(<MusicLibraryView />);
    expect(html).toContain('aria-label="View options"');
    expect(html).toContain('Search albums…');
    expect(html).toContain('aria-label="Refresh music library"');
  });
});

describe('library availability on music discovery', () => {
  const item: MusicDiscoveryItem = {
    id: 'dz1',
    itemType: 'album',
    title: 'Abbey Road',
    artist: 'The Beatles',
    album: null,
    coverUrl: null,
    releaseDate: null,
    status: null,
    requestStatus: null,
  };

  function lookupWith(formats: string[] | null) {
    const store = new LibraryFormatsStore(async (items) => ({
      results: {},
      itemResults: items.map(() => formats ?? []),
      itemMatches: items.map(() => []),
      indexedAt: {},
    }));
    store.request([{ title: item.title, authors: [item.artist] }]);
    return { store, flush: () => store.flush() };
  }

  it('marks what the library holds; a track without an album or an item without an artist is not', async () => {
    const { store, flush } = lookupWith(['music']);
    await flush();
    const lookup = createLibraryFormatsLookup(store, {});
    expect(isInMusicLibrary(item, lookup)).toBe(true);
    expect(isInMusicLibrary({ ...item, itemType: 'track' }, lookup)).toBe(false);
    expect(isInMusicLibrary({ ...item, artist: '' }, lookup)).toBe(false);
    expect(isInMusicLibrary(item, undefined)).toBe(false);
    const none = lookupWith([]);
    await none.flush();
    expect(isInMusicLibrary(item, createLibraryFormatsLookup(none.store, {}))).toBe(false);
  });

  it('shows "In Library" on the card, but never over a more specific request status', () => {
    const plain = renderToStaticMarkup(<MusicCoverCard item={item} onOpenDetail={vi.fn()} inLibrary />);
    expect(plain).toContain('In library');
    expect(renderToStaticMarkup(<MusicCoverCard item={item} onOpenDetail={vi.fn()} />)).not.toContain('In library');
    const requested = renderToStaticMarkup(
      <MusicCoverCard item={{ ...item, requestStatus: 'requested' }} onOpenDetail={vi.fn()} inLibrary />,
    );
    expect(requested).toContain('Requested');
    expect(requested).not.toContain('In library');
  });
});

describe('music library page registration', () => {
  it('is out of the menu and offered as a Music section only with the music_library feature', () => {
    const registry = createDefaultPageRegistry();
    const media = [FEATURE_IDS.music, FEATURE_IDS.musicLibrary];
    const features = new Set([FEATURE_IDS.music, FEATURE_IDS.musicLibrary]);
    const items = visibleNavItems(registry.list(), features, media, 'user');
    expect(items.map((p) => p.id)).not.toContain('music-library');
    expect(registry.get('music-library')?.requiresAnyFeature).toEqual(['music_library']);
    const sections = getDefaultDiscoverSections();
    expect(sections.get('music', 'library', new Set([FEATURE_IDS.music]))).toBeUndefined();
    expect(sections.get('music', 'library', features)?.label).toBe('Music library');
  });
});

describe('music library api client', () => {
  const ok = (body: unknown): typeof fetch =>
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

  it('builds list and detail URLs and validates responses', async () => {
    const albumsFetch = ok({ configured: true, items: [album, otherSourceAlbum], hasMore: true });
    const albums = await fetchMusicLibraryAlbums({ q: ' abbey road ', page: 2, limit: 24, sort: 'name' }, albumsFetch);
    expect(albums.items.map((a) => a.sourceId)).toEqual(['navidrome', 'fakemusic']);
    expect(vi.mocked(albumsFetch).mock.calls[0]?.[0]).toBe('/api/music-library/albums?sort=name&q=abbey+road&page=2&limit=24');

    const artistsFetch = ok({ configured: true, items: [artist], hasMore: false });
    await fetchMusicLibraryArtists({}, artistsFetch);
    expect(vi.mocked(artistsFetch).mock.calls[0]?.[0]).toBe('/api/music-library/artists');

    const detailFetch = ok({ album, tracks });
    const detail = await fetchMusicLibraryAlbum('navidrome', 'a/1', detailFetch);
    expect(detail.tracks).toHaveLength(2);
    expect(vi.mocked(detailFetch).mock.calls[0]?.[0]).toBe('/api/music-library/navidrome/albums/a%2F1');
  });

  it('rejects a malformed payload', async () => {
    await expect(fetchMusicLibraryAlbums({}, ok({ configured: true }))).rejects.toThrow();
  });
});
