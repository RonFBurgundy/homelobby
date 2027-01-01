import {
  RecentRequestItemSchema,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type ComicSeries,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type PodcastSummary,
  type RecentPodcastEpisode,
  type RecentRequestItem,
  type TrackseerrConcertShow,
} from '@homelobby/shared';
import type { DetailRef } from './types';

export function seerrRef(mediaType: 'movie' | 'tv', id: number): DetailRef {
  return { provider: 'seerr', kind: mediaType, id: String(id) };
}

/** Detail ref for a person window backed by `/api/people/:sourceId/:id`. */
export function personRef(sourceId: string, id: string): DetailRef {
  return { provider: 'people', kind: sourceId, id };
}

/** Detail ref for the window listing every title of one book series. */
export function bookSeriesRef(seriesName: string): DetailRef {
  return { provider: 'book-series', kind: 'series', id: seriesName.trim() };
}

/** Splits library author/narrator lists (which may pack multiple names with `;`) into trimmed display names. */
export function splitPersonNames(values: readonly string[]): string[] {
  return values
    .flatMap((value) => value.split(';'))
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

export function concertRef(show: TrackseerrConcertShow): DetailRef {
  return { provider: 'concerts', kind: 'show', id: show.id, seed: show };
}

export function musicRef(kind: 'album' | 'artist', id: string): DetailRef {
  return { provider: 'trackseerr', kind, id };
}

export function musicLibraryAlbumRef(album: MusicLibraryAlbum): DetailRef {
  return {
    provider: 'music-library',
    kind: 'album',
    id: `${album.sourceId}:${album.id}`,
    seed: album,
  };
}

export function musicLibraryAlbumIdRef(
  sourceId: string,
  albumId: string,
  focusTrackId?: string,
): DetailRef {
  return {
    provider: 'music-library',
    kind: 'album',
    id: `${sourceId}:${albumId}`,
    ...(focusTrackId !== undefined && focusTrackId !== '' ? { focusId: focusTrackId } : {}),
  };
}

export function musicLibraryArtistRef(artist: MusicLibraryArtist): DetailRef {
  return {
    provider: 'music-library',
    kind: 'artist',
    id: `${artist.sourceId}:${artist.id}`,
    seed: artist,
  };
}

export function musicLibraryArtistIdRef(sourceId: string, artistId: string): DetailRef {
  return {
    provider: 'music-library',
    kind: 'artist',
    id: `${sourceId}:${artistId}`,
  };
}

export function musicLibraryArtistFromAlbum(album: MusicLibraryAlbum): MusicLibraryArtist | null {
  if (!album.artistId) return null;
  return {
    sourceId: album.sourceId,
    id: album.artistId,
    name: album.artist ?? 'Unknown artist',
    albumCount: 0,
    musicBrainzId: null,
    coverUrl: null,
  };
}

export function musicLibraryArtistRefFromAlbum(album: MusicLibraryAlbum): DetailRef | null {
  const artist = musicLibraryArtistFromAlbum(album);
  return artist ? musicLibraryArtistRef(artist) : null;
}

/** The library a book ref belongs to when the link names none; a ref's `provider` is its source. */
export const DEFAULT_EBOOK_SOURCE_ID = 'calibre-web';
export const DEFAULT_AUDIOBOOK_SOURCE_ID = 'audiobookshelf';

export function bookRef(book: BookItem): DetailRef {
  return { provider: DEFAULT_EBOOK_SOURCE_ID, kind: 'book', id: String(book.id), seed: book };
}

export function bookIdRef(id: string): DetailRef {
  return { provider: DEFAULT_EBOOK_SOURCE_ID, kind: 'book', id };
}

export function audiobookRef(item: AudiobookItem): DetailRef {
  return { provider: DEFAULT_AUDIOBOOK_SOURCE_ID, kind: 'audiobook', id: item.id, seed: item };
}

export function audiobookIdRef(id: string): DetailRef {
  return { provider: DEFAULT_AUDIOBOOK_SOURCE_ID, kind: 'audiobook', id };
}

export function discoverBookRef(book: BookDiscoverItem, kind: string = 'book'): DetailRef {
  return { provider: 'book-discovery', kind, id: book.id, seed: book };
}

export function comicRef(series: ComicSeries): DetailRef {
  return { provider: 'comics', kind: 'series', id: `${series.sourceId}:${series.id}`, seed: series };
}

export function comicIdRef(sourceId: string, seriesId: string): DetailRef {
  return { provider: 'comics', kind: 'series', id: `${sourceId}:${seriesId}` };
}

export function podcastRef(podcast: PodcastSummary): DetailRef {
  return { provider: 'podcasts', kind: 'podcast', id: `${podcast.sourceId}:${podcast.id}`, seed: podcast };
}

export function podcastIdRef(sourceId: string, podcastId: string): DetailRef {
  return { provider: 'podcasts', kind: 'podcast', id: `${sourceId}:${podcastId}` };
}

export function podcastEpisodeRef(episode: RecentPodcastEpisode): DetailRef {
  const seed: PodcastSummary = {
    sourceId: episode.sourceId,
    id: episode.podcastId,
    title: episode.podcastTitle ?? episode.title,
    author: null,
    description: null,
    episodeCount: 0,
    coverUrl: episode.coverUrl,
  };
  return {
    provider: 'podcasts',
    kind: 'podcast',
    id: `${episode.sourceId}:${episode.podcastId}`,
    seed,
  };
}

/** Provider slug of the generic request detail (request groups and single track requests). */
export const REQUEST_DETAIL_PROVIDER = 'requests';

/** Detail ref for a grouped request (playlist, batch, ...), whichever integration made it. */
export function requestGroupRef(item: RecentRequestItem): DetailRef {
  return { provider: REQUEST_DETAIL_PROVIDER, kind: 'group', id: item.id, seed: item };
}

/** Detail ref for a single request that has no richer detail of its own (e.g. one track). */
export function requestTrackRef(item: RecentRequestItem): DetailRef {
  return { provider: REQUEST_DETAIL_PROVIDER, kind: 'track', id: item.id, seed: item };
}

/**
 * Detail ref for a request known only by its source and item id (e.g. from an issue), with no
 * preloaded seed; the request window fetches the item itself.
 */
export function requestItemIdRef(sourceId: string, itemId: string): DetailRef {
  return { provider: REQUEST_DETAIL_PROVIDER, kind: 'item', id: `${sourceId}:${itemId}` };
}

/** The request a `requests` ref was opened for, or null when the seed is not a request item. */
export function requestItemFromSeed(seed: unknown): RecentRequestItem | null {
  const parsed = RecentRequestItemSchema.safeParse(seed);
  return parsed.success ? parsed.data : null;
}
