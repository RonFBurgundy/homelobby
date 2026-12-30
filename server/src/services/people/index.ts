export type {
  PeopleLogger,
  PersonSource,
  PersonSourceHit,
  PersonSourcePage,
  PersonSourceRegistry,
} from './types.js';
export { createPersonSourceRegistry } from './registry.js';
export {
  createMediaBackendPersonSource,
  type CreateMediaBackendPersonSourceOptions,
  type MediaBackendPersonProvider,
} from './sources/mediaBackend.js';
export {
  BOOK_AUTHOR_SOURCE_ID,
  createBookAuthorPersonSource,
  type CreateBookAuthorPersonSourceOptions,
} from './sources/bookAuthors.js';
export {
  createMusicArtistPersonSource,
  type CreateMusicArtistPersonSourceOptions,
  type MusicArtistPersonProvider,
} from './sources/musicArtists.js';
export {
  NARRATOR_SOURCE_ID,
  createNarratorPersonSource,
  type CreateNarratorPersonSourceOptions,
} from './sources/narrators.js';
export {
  PEOPLE_CACHE_MAX_ENTRIES,
  PEOPLE_CACHE_TTL_MS,
  PEOPLE_SEARCH_MAX_HITS,
  PEOPLE_SOURCE_TIMEOUT_MS,
  createPeopleService,
  type CreatePeopleServiceOptions,
  type PeopleService,
} from './service.js';
