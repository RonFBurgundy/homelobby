import { z } from 'zod';
import { LibraryFormatMatchSchema } from './libraryIndex.js';

/** Registry-safe source id; also a literal URL path segment. */
export const ComicSourceIdSchema = z.string().min(1).max(40).regex(/^[a-z][a-z0-9-]*$/);
/** Upstream series/book/library ids are opaque to HomeLobby; the charset is what keeps them path-safe. */
export const ComicExternalIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const ComicLibrarySchema = z.object({
  sourceId: ComicSourceIdSchema,
  id: ComicExternalIdSchema,
  name: z.string().min(1).max(200),
});
export type ComicLibrary = z.infer<typeof ComicLibrarySchema>;

export const ComicSeriesSchema = z.object({
  sourceId: ComicSourceIdSchema,
  id: ComicExternalIdSchema,
  libraryId: ComicExternalIdSchema.nullable(),
  title: z.string().min(1),
  /** Plain text. */
  summary: z.string().nullable(),
  publisher: z.string().nullable(),
  status: z.string().nullable(),
  genres: z.array(z.string()),
  authors: z.array(z.string()),
  bookCount: z.number().int().nonnegative(),
  /** HomeLobby cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
  /** ISO-8601 creation/addition timestamp when reported by the upstream source. */
  createdAt: z.string().nullable().optional(),
});
export type ComicSeries = z.infer<typeof ComicSeriesSchema>;

export const ComicBookSchema = z.object({
  id: ComicExternalIdSchema,
  title: z.string().min(1),
  /** Volume / chapter / issue number as the library prints it. */
  number: z.string().nullable(),
  pageCount: z.number().int().nonnegative().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  /** Short file kind label such as `CBZ`, `CBR`, `EPUB` or `PDF`. */
  fileType: z.string().nullable(),
  /** HomeLobby cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
  /** HomeLobby download route; never an upstream URL. */
  downloadUrl: z.string(),
});
export type ComicBook = z.infer<typeof ComicBookSchema>;

export const ComicsResponseSchema = z.object({
  /** True when at least one comics source is registered and available. */
  configured: z.boolean(),
  items: z.array(ComicSeriesSchema),
  hasMore: z.boolean(),
  /** Libraries the user may filter by, across every available source. */
  libraries: z.array(ComicLibrarySchema),
});
export type ComicsResponse = z.infer<typeof ComicsResponseSchema>;

export const RecentComicsResponseSchema = z.object({
  /** True when at least one comics source is registered and available. */
  configured: z.boolean(),
  items: z.array(ComicSeriesSchema),
});
export type RecentComicsResponse = z.infer<typeof RecentComicsResponseSchema>;

export const ComicSeriesDetailResponseSchema = z.object({
  series: ComicSeriesSchema,
  books: z.array(ComicBookSchema),
  totalBooks: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type ComicSeriesDetailResponse = z.infer<typeof ComicSeriesDetailResponseSchema>;

/** A series with its first books, as the library-item route and the Formats panel carry it. */
export const ComicItemSchema = ComicSeriesSchema.extend({
  books: z.array(ComicBookSchema),
  totalBooks: z.number().int().nonnegative(),
  /** Other library formats that hold the same title; filled by the library-item route. */
  libraryMatches: z.array(LibraryFormatMatchSchema).optional(),
});
export type ComicItem = z.infer<typeof ComicItemSchema>;
