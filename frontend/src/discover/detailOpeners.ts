import { useMemo } from 'react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
} from '@homelobby/shared';
import {
  audiobookRef,
  bookRef,
  discoverBookRef,
  musicRef,
  seerrRef,
  type DetailHostState,
} from '../detail';

export type OpenDetailFn = DetailHostState['openDetail'];

export interface DetailOpeners {
  readonly openSeerrDetail: (mediaType: 'movie' | 'tv', id: number) => void;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly openBook: (book: BookItem) => void;
  readonly openAudiobook: (item: AudiobookItem) => void;
  readonly openDiscoverBook: (book: BookDiscoverItem) => void;
}

/** Per-integration "open this item" callbacks built on the shared detail host. */
export function createDetailOpeners(openDetail: OpenDetailFn): DetailOpeners {
  return {
    openSeerrDetail: (mediaType, id) => openDetail(seerrRef(mediaType, id)),
    openMusicDetail: (kind, id) => openDetail(musicRef(kind, id)),
    openBook: (book) => openDetail(bookRef(book)),
    openAudiobook: (item) => openDetail(audiobookRef(item)),
    openDiscoverBook: (book) => openDetail(discoverBookRef(book)),
  };
}

export function useDetailOpeners(openDetail: OpenDetailFn): DetailOpeners {
  return useMemo(() => createDetailOpeners(openDetail), [openDetail]);
}
