import { useMemo } from 'react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  ComicSeries,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  PodcastSummary,
  RecentPodcastEpisode,
} from '@homelobby/shared';
import {
  audiobookRef,
  bookRef,
  comicRef,
  discoverBookRef,
  musicLibraryAlbumRef,
  musicLibraryArtistRef,
  musicRef,
  podcastEpisodeRef,
  podcastRef,
  seerrRef,
  type DetailHostState,
} from '../detail';

export type OpenDetailFn = DetailHostState['openDetail'];

export interface DetailOpeners {
  readonly openSeerrDetail: (mediaType: 'movie' | 'tv', id: number) => void;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly openMusicLibraryAlbum: (album: MusicLibraryAlbum) => void;
  readonly openMusicLibraryArtist: (artist: MusicLibraryArtist) => void;
  readonly openBook: (book: BookItem) => void;
  readonly openAudiobook: (item: AudiobookItem) => void;
  readonly openDiscoverBook: (book: BookDiscoverItem) => void;
  readonly openComic: (series: ComicSeries) => void;
  readonly openPodcast: (podcast: PodcastSummary) => void;
  readonly openPodcastEpisode: (episode: RecentPodcastEpisode) => void;
}

/** Per-integration "open this item" callbacks built on the shared detail host. */
export function createDetailOpeners(openDetail: OpenDetailFn): DetailOpeners {
  return {
    openSeerrDetail: (mediaType, id) => openDetail(seerrRef(mediaType, id)),
    openMusicDetail: (kind, id) => openDetail(musicRef(kind, id)),
    openMusicLibraryAlbum: (album) => openDetail(musicLibraryAlbumRef(album)),
    openMusicLibraryArtist: (artist) => openDetail(musicLibraryArtistRef(artist)),
    openBook: (book) => openDetail(bookRef(book)),
    openAudiobook: (item) => openDetail(audiobookRef(item)),
    openDiscoverBook: (book) => openDetail(discoverBookRef(book)),
    openComic: (series) => openDetail(comicRef(series)),
    openPodcast: (podcast) => openDetail(podcastRef(podcast)),
    openPodcastEpisode: (episode) => openDetail(podcastEpisodeRef(episode)),
  };
}

export function useDetailOpeners(openDetail: OpenDetailFn): DetailOpeners {
  return useMemo(() => createDetailOpeners(openDetail), [openDetail]);
}
