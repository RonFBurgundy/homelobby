import type { ComicBook } from '@homelobby/shared';
import { formatEpisodeSize } from '../podcasts/podcastFormat';

/** Short facts for one book row: number-less details such as file type, page count and size. */
export function comicBookFacts(book: Pick<ComicBook, 'fileType' | 'pageCount' | 'sizeBytes'>): string[] {
  const facts: string[] = [];
  if (book.fileType) facts.push(book.fileType);
  if (book.pageCount !== null && book.pageCount > 0) {
    facts.push(`${book.pageCount} ${book.pageCount === 1 ? 'page' : 'pages'}`);
  }
  const size = formatEpisodeSize(book.sizeBytes);
  if (size) facts.push(size);
  return facts;
}

/** `Vol. 3` style label; numeric-looking values get a prefix, anything else is shown as-is. */
export function comicBookNumberLabel(number: string | null): string | null {
  if (number === null || number.trim().length === 0) return null;
  return /^\d+(\.\d+)?$/.test(number.trim()) ? `#${number.trim()}` : number.trim();
}
