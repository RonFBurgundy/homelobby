import { z } from 'zod';

/** Window a taste map is built over. */
export const TasteMapWindowSchema = z.enum(['30d', '365d', 'all', 'time']);
export type TasteMapWindow = z.infer<typeof TasteMapWindowSchema>;

const NameSchema = z.string().trim().min(1).max(300);

export const TasteMapGenreSchema = z.object({
  name: NameSchema,
  weight: z.number(),
  x: z.number(),
  y: z.number(),
  radius: z.number(),
  liked: z.boolean(),
});
export type TasteMapGenre = z.infer<typeof TasteMapGenreSchema>;

export const TasteMapArtistSchema = z.object({
  key: z.string().min(1).max(300),
  name: NameSchema,
  genre: z.string().max(300),
  x: z.number(),
  y: z.number(),
  weight: z.number(),
  owned: z.boolean(),
  liked: z.boolean(),
  reason: z.string().max(500).nullable(),
  libraryArtistId: z.string().max(200).nullable(),
  discoveryId: z.string().max(200).nullable(),
});
export type TasteMapArtist = z.infer<typeof TasteMapArtistSchema>;

export const TasteMapLinkSchema = z.object({
  a: z.string().max(300),
  b: z.string().max(300),
  score: z.number(),
});
export type TasteMapLink = z.infer<typeof TasteMapLinkSchema>;

export const TasteMapSchema = z.object({
  genres: z.array(TasteMapGenreSchema),
  artists: z.array(TasteMapArtistSchema),
  links: z.array(TasteMapLinkSchema),
  window: z.string().max(32),
  builtAt: z.string().max(64),
  /** `building`: the source is still computing it; ask again shortly. */
  status: z.enum(['ready', 'building']),
  /** How the source built the map: `history` (plays), `library` or `personal`; absent when the source does not say. */
  profileSource: z.string().max(32).optional(),
  name: z.string().max(300),
  deezerId: z.string().max(100),
  imageUrl: z.string().max(2000),
});
export type TasteMap = z.infer<typeof TasteMapSchema>;

export const TasteArtistSchema = z.object({
  key: z.string().min(1).max(300),
  name: NameSchema,
});
export type TasteArtist = z.infer<typeof TasteArtistSchema>;

export const TasteSettingsSchema = z.object({
  likedGenres: z.array(NameSchema),
  hiddenGenres: z.array(NameSchema),
  moreArtists: z.array(TasteArtistSchema),
  hiddenArtists: z.array(TasteArtistSchema),
  suggestedGenres: z.array(NameSchema),
});
export type TasteSettings = z.infer<typeof TasteSettingsSchema>;

export const TasteGenresUpdateSchema = z.object({
  liked: z.array(NameSchema).max(50),
  hidden: z.array(NameSchema).max(50),
});
export type TasteGenresUpdate = z.infer<typeof TasteGenresUpdateSchema>;

/** Query of the genre search box. */
export const MusicGenreSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(60) });

export const MUSIC_GENRE_SEARCH_LIMIT = 25;

export const MusicGenreSearchResponseSchema = z.object({
  genres: z.array(NameSchema).max(MUSIC_GENRE_SEARCH_LIMIT),
});
export type MusicGenreSearchResponse = z.infer<typeof MusicGenreSearchResponseSchema>;

const GENRE_LETTER_FOLD: Readonly<Record<string, string>> = {
  Ø: 'O', Æ: 'AE', Œ: 'OE', Đ: 'D', Ð: 'D', Ł: 'L', Þ: 'TH',
  ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ß: 'ss',
};

/** Compare key for a genre name: accent-folded, lowercase, `-`/`_`/`/` as spaces, whitespace collapsed. */
export function genreKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ØÆŒĐÐŁÞøæœđðłþß]/g, (ch) => GENRE_LETTER_FOLD[ch] ?? ch)
    .toLowerCase()
    .replace(/[-_/]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

export const TasteFeedbackKindSchema = z.enum([
  'more_artist',
  'hide_artist',
  'like_genre',
  'hide_genre',
]);
export type TasteFeedbackKind = z.infer<typeof TasteFeedbackKindSchema>;

export const TasteFeedbackRequestSchema = z.object({
  kind: TasteFeedbackKindSchema,
  name: NameSchema,
});
export type TasteFeedbackRequest = z.infer<typeof TasteFeedbackRequestSchema>;

export const TasteFeedbackEffectSchema = z.object({
  lifted: z.number().int().min(0),
  hidden: z.number().int().min(0),
  favouriteAdded: z.boolean(),
  favouritesFull: z.boolean(),
  ratingSentTo: z.array(z.string().max(100)),
});
export type TasteFeedbackEffect = z.infer<typeof TasteFeedbackEffectSchema>;

export const TasteFeedbackResponseSchema = TasteSettingsSchema.extend({
  effect: TasteFeedbackEffectSchema,
});
export type TasteFeedbackResponse = z.infer<typeof TasteFeedbackResponseSchema>;

/** Something that happened to an artist card in a Discover row. */
export const DiscoverItemEventKindSchema = z.enum(['shown', 'opened', 'requested', 'more', 'hidden']);
export type DiscoverItemEventKind = z.infer<typeof DiscoverItemEventKindSchema>;

export const DiscoverItemEventSchema = z.object({
  /** Source id the row came from (see `MusicTasteSourceInfo.id`); the active source when omitted. */
  source: z.string().max(40).optional(),
  row: z.string().trim().min(1).max(64),
  artist: z.string().trim().min(1).max(300),
  event: DiscoverItemEventKindSchema,
});
export type DiscoverItemEvent = z.infer<typeof DiscoverItemEventSchema>;

export const MusicTasteSourceInfoSchema = z.object({
  id: z.string(),
  label: z.string(),
});
export type MusicTasteSourceInfo = z.infer<typeof MusicTasteSourceInfoSchema>;

export const MusicTasteSourcesResponseSchema = z.object({
  sources: z.array(MusicTasteSourceInfoSchema),
});
export type MusicTasteSourcesResponse = z.infer<typeof MusicTasteSourcesResponseSchema>;

export const HistoryFormatSchema = z.enum(['spotify', 'ytmusic']);
export type HistoryFormat = z.infer<typeof HistoryFormatSchema>;

export const HistoryPlaySchema = z.object({
  a: z.string().min(1).max(500),
  t: z.string().min(1).max(500),
  l: z.string().max(500).nullable(),
  p: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  ms: z.number().int().min(0).max(86_400_000).optional(),
  v: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).optional(),
});
export type HistoryPlay = z.infer<typeof HistoryPlaySchema>;

export const StartHistoryImportRequestSchema = z.object({
  format: HistoryFormatSchema.default('spotify'),
  sendToListenbrainz: z.boolean().default(false),
  totalPlays: z.number().int().min(0).max(1_000_000),
});
export type StartHistoryImportRequest = z.input<typeof StartHistoryImportRequestSchema>;

export const StartHistoryImportResponseSchema = z.object({
  jobId: z.string(),
});
export type StartHistoryImportResponse = z.infer<typeof StartHistoryImportResponseSchema>;

export const HistoryImportBatchRequestSchema = z.object({
  plays: z.array(HistoryPlaySchema).max(5000),
  batchNo: z.number().int().min(0).max(299),
});
export type HistoryImportBatchRequest = z.infer<typeof HistoryImportBatchRequestSchema>;

export const HistoryImportBatchResponseSchema = z.object({
  accepted: z.number().int().min(0),
  duplicates: z.number().int().min(0),
  rejected: z.number().int().min(0),
});
export type HistoryImportBatchResponse = z.infer<typeof HistoryImportBatchResponseSchema>;

export const HistoryImportStatusSchema = z.enum(['queued', 'running', 'completed', 'failed']);
export type HistoryImportStatus = z.infer<typeof HistoryImportStatusSchema>;

export const HistoryImportProgressSchema = z.object({
  jobId: z.string(),
  parsed: z.number().int().min(0),
  imported: z.number().int().min(0),
  duplicates: z.number().int().min(0),
  skippedShort: z.number().int().min(0),
  sentToListenbrainz: z.number().int().min(0),
  totalPlays: z.number().int().min(0),
  status: HistoryImportStatusSchema,
  message: z.string().nullable(),
});
export type HistoryImportProgress = z.infer<typeof HistoryImportProgressSchema>;

export const HistoryImportSourceInfoSchema = MusicTasteSourceInfoSchema.extend({
  formats: z.array(HistoryFormatSchema).min(1),
});
export type HistoryImportSourceInfo = z.infer<typeof HistoryImportSourceInfoSchema>;

export const HistoryImportSourcesResponseSchema = z.object({
  sources: z.array(HistoryImportSourceInfoSchema),
});
export type HistoryImportSourcesResponse = z.infer<typeof HistoryImportSourcesResponseSchema>;

/** Rolling-year taste per month for the All time map; weights 0..1 in the same order as `months`. */
export const TasteMapTimelineSchema = z.object({
  months: z.array(z.string().regex(/^\d{4}-\d{2}$/)).max(1200),
  genres: z.record(z.string().max(300), z.array(z.number().min(0).max(1)).max(1200)),
  artists: z.record(z.string().max(300), z.array(z.number().min(0).max(1)).max(1200)),
  builtAt: z.string().max(40).nullable(),
  status: z.enum(['ready', 'building']),
});
export type TasteMapTimeline = z.infer<typeof TasteMapTimelineSchema>;
