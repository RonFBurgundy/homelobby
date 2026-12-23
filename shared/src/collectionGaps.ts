import { z } from 'zod';

/** Formats a gap can be in; the same two kinds a book request carries. */
export const CollectionGapContentTypeSchema = z.enum(['ebook', 'audiobook']);
export type CollectionGapContentType = z.infer<typeof CollectionGapContentTypeSchema>;

const VolumePositionSchema = z.number().finite().nullable();

export const CollectionGapOwnedVolumeSchema = z.object({
  position: VolumePositionSchema,
  title: z.string().min(1).max(300),
});
export type CollectionGapOwnedVolume = z.infer<typeof CollectionGapOwnedVolumeSchema>;

export const CollectionGapMissingVolumeSchema = z.object({
  position: VolumePositionSchema,
  title: z.string().min(1).max(300),
  /** The id the metadata provider knows this volume by; the book request carries it as `externalId`. */
  providerId: z.string().min(1).max(120),
  /** Metadata provider slug the id belongs to (`hardcover`). */
  provider: z.string().min(1).max(64),
  contentType: CollectionGapContentTypeSchema,
  year: z.number().int().min(1000).max(2200).nullable(),
  /** True when the source or Home Lobby already has a request for this volume. */
  requested: z.boolean(),
});
export type CollectionGapMissingVolume = z.infer<typeof CollectionGapMissingVolumeSchema>;

/** One series, in one format, with the volumes the library holds and the ones it lacks. */
export const SeriesGapSchema = z.object({
  sourceId: z.string().min(1).max(40),
  seriesId: z.string().min(1).max(200),
  seriesName: z.string().min(1).max(300),
  author: z.string().max(300).nullable(),
  contentType: CollectionGapContentTypeSchema,
  owned: z.array(CollectionGapOwnedVolumeSchema),
  missing: z.array(CollectionGapMissingVolumeSchema),
});
export type SeriesGap = z.infer<typeof SeriesGapSchema>;

export const CollectionGapSourceStatusSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  state: z.enum(['ready', 'loading', 'unavailable']),
  /** Why the source cannot report (fixed text, never upstream output); null unless unavailable. */
  reason: z.string().nullable(),
});
export type CollectionGapSourceStatus = z.infer<typeof CollectionGapSourceStatusSchema>;

export const CollectionGapsResponseSchema = z.object({
  /** Only the sources that are set up; empty means nothing can report gaps. */
  sources: z.array(CollectionGapSourceStatusSchema),
  series: z.array(SeriesGapSchema),
  /** Series a source has not finished looking up yet; ask again later. */
  pending: z.number().int().min(0),
  generatedAt: z.string().nullable(),
});
export type CollectionGapsResponse = z.infer<typeof CollectionGapsResponseSchema>;
