import { z } from 'zod';

const SUBTITLE_SEPARATOR = /[:–—]/;
/**
 * Bracketed suffixes like "(Omnibus)" are noise, but any containing a digit ("(Book 2)",
 * "(Series, Book 2)") identify a volume and stay in the key: a false match hides a request.
 */
const MAX_TITLE_CHARS = 500;

/** Linear equivalent of `/\s*[([][^)\]\d]*[)\]]\s*$/`: drops one trailing digit-free bracket group. */
function stripBracketedSuffix(value: string): string {
  let end = value.length;
  while (end > 0 && /\s/.test(value[end - 1] ?? '')) end -= 1;
  const closer = value[end - 1];
  if (closer !== ')' && closer !== ']') return value;
  let opener = -1;
  for (let i = end - 2; i >= 0; i -= 1) {
    const ch = value[i] ?? '';
    if (ch === ')' || ch === ']' || /\d/.test(ch)) break;
    if (ch === '(' || ch === '[') opener = i;
  }
  if (opener < 0) return value;
  let start = opener;
  while (start > 0 && /\s/.test(value[start - 1] ?? '')) start -= 1;
  return value.slice(0, start);
}

/**
 * Runs of two or more space-separated single-letter tokens (e.g. "j r r" -> "jrr",
 * "c s" -> "cs", "a b c" -> "abc") so dotted/spaced initials and acronyms match compact
 * forms across providers while standalone single letters and digits stay intact.
 */
const INITIALS_RUN = /\b[a-z](?: [a-z])+\b/g;
/** The same, for keys holding any script: `\b` would split inside a non-ASCII word. */
const UNICODE_INITIALS_RUN = /(?<![^ ])[a-z](?: [a-z])+(?![^ ])/g;

function squash(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(INITIALS_RUN, (run) => run.replace(/ /g, ''));
}

/**
 * Canonical key for "is this the same book in another format". The server index and the browser
 * both use this one function so their answers can never disagree. Drops subtitles and every trailing digit-free
 * bracketed note, then flattens punctuation and diacritics. Volume numbers are kept.
 */
export function normalizeCrossFormatTitle(rawTitle: string): string {
  const title = rawTitle.slice(0, MAX_TITLE_CHARS);
  const withoutSubtitle = title.split(SUBTITLE_SEPARATOR)[0] ?? title;
  let withoutBrackets = withoutSubtitle;
  for (;;) {
    const stripped = stripBracketedSuffix(withoutBrackets);
    if (stripped === withoutBrackets) break;
    withoutBrackets = stripped;
  }
  const cleaned = squash(withoutBrackets);
  return cleaned.length > 0 ? cleaned : squash(withoutSubtitle);
}

/** Key for the first listed author ("Last, First" and "First Last" collapse to the same key). */
export function normalizeCrossFormatAuthor(authors: readonly string[]): string {
  const first = authors.find((a) => a.trim().length > 0);
  if (!first) return '';
  const trimmed = first.trim();
  const comma = trimmed.indexOf(',');
  const ordered =
    comma > 0 ? `${trimmed.slice(comma + 1)} ${trimmed.slice(0, comma)}` : trimmed;
  return squash(ordered);
}

/**
 * Exact identity key for matching a request or an artist by name. Unlike the cross-format keys it
 * keeps every script and the subtitle, so different works never collapse together. Accents are
 * folded only on Latin and Greek letters; in other scripts the marks distinguish letters.
 * Empty when the value holds no letters or digits: an empty key must never match anything.
 */
export function requestMatchKey(value: string): string {
  const folded = value
    .slice(0, MAX_TITLE_CHARS)
    .normalize('NFKD')
    .replace(/([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’]/g, '');
  const tokens = folded.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  return tokens.join(' ').replace(UNICODE_INITIALS_RUN, (run) => run.replace(/ /g, ''));
}

/** `requestMatchKey` of the first listed author, "Last, First" collapsed like the index keys. */
export function requestMatchAuthorKey(authors: readonly string[]): string {
  const first = authors.find((a) => a.trim().length > 0)?.trim() ?? '';
  const comma = first.indexOf(',');
  return requestMatchKey(
    comma > 0 ? `${first.slice(comma + 1)} ${first.slice(0, comma)}` : first,
  );
}

/** A work as a request names it. */
export interface RequestedWork {
  readonly title: string;
  readonly authors: readonly string[];
}

function requestTitleKeys(rawTitle: string): { full: string; main: string; subtitled: boolean } {
  const title = rawTitle.slice(0, MAX_TITLE_CHARS).normalize('NFKC');
  const at = title.search(SUBTITLE_SEPARATOR);
  return {
    full: requestMatchKey(title),
    main: requestMatchKey(at < 0 ? title : title.slice(0, at)),
    subtitled: at >= 0 && requestMatchKey(title.slice(at + 1)) !== '',
  };
}

/**
 * Whether two names mean the same requested work. Equal full titles match when the authors agree,
 * or either side names none (`wanted` with only blank names names none). Titles that differ only
 * because one side carries a subtitle match too, but then both must name the same author.
 */
export function isSameRequestedWork(wanted: RequestedWork, held: RequestedWork): boolean {
  const a = requestTitleKeys(wanted.title);
  const b = requestTitleKeys(held.title);
  const named = (names: readonly string[]): boolean => names.some((n) => n.trim() !== '');
  const author = requestMatchAuthorKey(wanted.authors);
  const sameAuthor = author !== '' && author === requestMatchAuthorKey(held.authors);
  if (a.full !== '' && a.full === b.full) {
    return !named(wanted.authors) || !named(held.authors) || sameAuthor;
  }
  return a.main !== '' && a.main === b.main && !(a.subtitled && b.subtitled) && sameAuthor;
}

/** Scheme names for external identifiers, e.g. `musicbrainz`. */
export const LIBRARY_REF_SCHEME = /^[a-z][a-z0-9-]{0,19}$/;

export const LIBRARY_FORMATS_MAX_TITLES = 200;
export const LIBRARY_FORMATS_MAX_TITLE_LENGTH = 300;

export const LibraryFormatItemSchema = z.object({
  title: z.string().min(1).max(LIBRARY_FORMATS_MAX_TITLE_LENGTH),
  /** Optional; an item without authors matches on title alone. */
  authors: z.array(z.string().max(LIBRARY_FORMATS_MAX_TITLE_LENGTH)).max(10).optional(),
  /**
   * Optional external identifiers (scheme -> id, e.g. `musicbrainz`). A library item carrying the
   * same id matches even when its title or artist is spelled differently.
   */
  refs: z
    .record(z.string().regex(LIBRARY_REF_SCHEME), z.string().min(1).max(100))
    .refine((refs) => Object.keys(refs).length <= 3, { message: 'at most 3 refs' })
    .optional(),
  /**
   * Optional. `artist` asks whether any album by the creator named in `title` is in a music
   * library; `authors` and `refs` are ignored. Without it the entry is a title lookup.
   */
  kind: z.literal('artist').optional(),
});
export type LibraryFormatItem = z.infer<typeof LibraryFormatItemSchema>;

/**
 * `titles` (title-only) and `items` (title plus optional authors) may be combined; together they
 * are capped at LIBRARY_FORMATS_MAX_TITLES and at least one of the two must be present.
 */
export const LibraryFormatsRequestSchema = z
  .object({
    titles: z.array(z.string().min(1).max(LIBRARY_FORMATS_MAX_TITLE_LENGTH)).optional(),
    items: z.array(LibraryFormatItemSchema).optional(),
  })
  .refine((v) => v.titles !== undefined || v.items !== undefined, {
    message: 'titles or items is required',
  })
  .refine((v) => (v.titles?.length ?? 0) + (v.items?.length ?? 0) <= LIBRARY_FORMATS_MAX_TITLES, {
    message: `at most ${LIBRARY_FORMATS_MAX_TITLES} titles per request`,
  });
export type LibraryFormatsRequest = z.infer<typeof LibraryFormatsRequestSchema>;

/** Flattens a request into lookup items: every `titles` entry first, then every `items` entry. */
export function libraryFormatItemsFromRequest(request: LibraryFormatsRequest): LibraryFormatItem[] {
  return [...(request.titles ?? []).map((title) => ({ title })), ...(request.items ?? [])];
}

export const LibraryFormatMatchSchema = z.object({
  format: z.string().min(1),
  sourceId: z.string().min(1),
  externalId: z.string().min(1),
  /** The matched item's own title in its library; null/absent for rows indexed before it was stored. */
  title: z.string().nullable().optional(),
});
export type LibraryFormatMatch = z.infer<typeof LibraryFormatMatchSchema>;

export const LibraryFormatsResponseSchema = z.object({
  /** Input title -> formats (e.g. `ebook`, `audiobook`) that hold a matching title; the first entry with that title wins. Artist entries are not listed here. */
  results: z.record(z.string(), z.array(z.string())),
  /** Formats per looked-up entry, aligned with `titles` followed by `items` (author-aware). */
  itemResults: z.array(z.array(z.string())),
  /** Matched library items per looked-up entry, aligned with `itemResults` (exact-author matches first). */
  itemMatches: z.array(z.array(LibraryFormatMatchSchema)),
  /** Format -> ISO time of the last complete index (oldest source), or null if not indexed yet. */
  indexedAt: z.record(z.string(), z.string().nullable()),
});
export type LibraryFormatsResponse = z.infer<typeof LibraryFormatsResponseSchema>;

export const LibraryGenreSchema = z.object({
  name: z.string().min(1).max(200),
  itemCount: z.number().int().nonnegative(),
  format: z.string().min(1).max(40),
});
export type LibraryGenre = z.infer<typeof LibraryGenreSchema>;

export const LibraryGenresResponseSchema = z.object({ genres: z.array(LibraryGenreSchema) });
export type LibraryGenresResponse = z.infer<typeof LibraryGenresResponseSchema>;

export const LibraryGenreItemSchema = z.object({
  externalId: z.string().min(1).max(200),
  title: z.string().min(1).max(500),
  authors: z.array(z.string().max(200)).max(20),
  coverUrl: z.string().max(2000).nullable(),
  format: z.string().min(1).max(40),
});
export type LibraryGenreItem = z.infer<typeof LibraryGenreItemSchema>;

export const LibraryGenreItemsResponseSchema = z.object({
  genre: z.string().min(1).max(200),
  items: z.array(LibraryGenreItemSchema),
});
export type LibraryGenreItemsResponse = z.infer<typeof LibraryGenreItemsResponseSchema>;
