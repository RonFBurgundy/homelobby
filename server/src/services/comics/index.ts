export { createComicSourceRegistry } from './registry.js';
export {
  KOMGA_COMIC_SOURCE_ID,
  createKomgaComicSource,
  toComicBook,
  toComicSeries,
} from './komga.js';
export { KAVITA_COMIC_SOURCE_ID, createKavitaComicSource } from './kavita.js';
export type {
  ComicBookDownload,
  ComicCover,
  ComicDetailPage,
  ComicListPage,
  ComicSource,
  ComicSourceRegistry,
} from './types.js';
