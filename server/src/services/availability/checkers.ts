import type { AudiobookshelfClient, BookLibraryProvider } from '../../providers/index.js';
import type { AvailabilityChecker } from './types.js';

export function createCalibreWebAvailabilityChecker(bookLibrary: BookLibraryProvider): AvailabilityChecker {
  return {
    id: 'calibre-web',
    kinds: ['ebook'],
    isConfigured: () => bookLibrary.isConfigured === true,
    search: (query) =>
      bookLibrary
        .listBooks({ feed: 'all', query })
        .then((res) => res.books.map((b) => ({ title: b.title, authors: b.authors }))),
  };
}

export function createAudiobookshelfAvailabilityChecker(audiobookshelf: AudiobookshelfClient): AvailabilityChecker {
  return {
    id: 'audiobookshelf',
    kinds: ['audiobook'],
    isConfigured: () => audiobookshelf.isConfigured() === true,
    search: (query) =>
      audiobookshelf
        .listAudiobooks({ q: query, limit: 10 })
        .then((res) => res.items.map((item) => ({ title: item.title, authors: item.authors }))),
  };
}
