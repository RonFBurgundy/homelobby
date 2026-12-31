import { z } from 'zod';

import { ServiceIconSchema } from './serviceIcon.js';
import { ServiceAppLinkSchema, MAX_APP_LINKS, isNonPublicUrl } from './serviceAppLinks.js';
import { RequestStatusSchema, type RequestStatus } from './requestStatus.js';
import { LibraryFormatMatchSchema } from './libraryIndex.js';
import { ComicItemSchema } from './comics.js';

export * from './requestStatus.js';
export * from './libraryIndex.js';
export * from './userStats.js';
export * from './theme.js';
export * from './features.js';
export * from './podcasts.js';
export * from './comics.js';
export * from './musicLibrary.js';
export * from './quotaSettings.js';
export * from './bookRouting.js';
export * from './musicTaste.js';
export * from './musicArtistProfile.js';
export * from './generalSettings.js';
export * from './mfa.js';
export * from './notificationDefaults.js';
export * from './serviceIcon.js';
export * from './serviceAppLinks.js';
export * from './authProviders.js';
export * from './connections.js';
export * from './collectionGaps.js';
export * from './savedItems.js';
export * from './activity.js';
export * from './people.js';
export * from './banners.js';
export * from './titleLinks.js';

export const HttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => {
      try {
        const u = new URL(value);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http or https' },
  );

export const UserRoleSchema = z.enum(['admin', 'user']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ServiceCategorySchema = z.enum([
  'media',
  'music',
  'requests',
  'books',
  'audiobooks',
  'utilities',
  'other',
]);
export type ServiceCategory = z.infer<typeof ServiceCategorySchema>;

export const ServiceHealthStateSchema = z.enum([
  'online',
  'degraded',
  'offline',
  'unknown',
]);
export type ServiceHealthState = z.infer<typeof ServiceHealthStateSchema>;

export const UpgradeGoalStatusSchema = z.enum([
  'planned',
  'funding',
  'ordered',
  'installed',
]);
export type UpgradeGoalStatus = z.infer<typeof UpgradeGoalStatusSchema>;

export const DonationProviderSchema = z.enum([
  'kofi',
  'buymeacoffee',
  'stripe',
  'venmo',
  'cashapp',
  'paypal',
  'github',
  'other',
]);
export type DonationProvider = z.infer<typeof DonationProviderSchema>;

export const UpgradeGoalSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  description: z.string(),
  targetCents: z.number().int().positive(),
  currentCents: z.number().int().nonnegative(),
  status: UpgradeGoalStatusSchema,
  priority: z.number().int(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type UpgradeGoal = z.infer<typeof UpgradeGoalSchema>;

type WithoutDefault<T> = T extends z.ZodDefault<infer Inner> ? Inner : T;
type PartialWithoutDefaults<S extends z.ZodRawShape> = z.ZodObject<{
  [K in keyof S]: z.ZodOptional<Extract<WithoutDefault<S[K]>, z.ZodType>>;
}>;

/**
 * Update-request variant of an object schema: every key optional, and a key the client omits stays
 * absent. Zod 4 applies `.default()` even inside `.partial()`, which would turn a PATCH into a reset.
 */
function partialWithoutDefaults<S extends z.ZodRawShape>(
  schema: z.ZodObject<S>,
): PartialWithoutDefaults<S> {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    if (!(field instanceof z.ZodType)) {
      throw new TypeError(`Schema field ${key} is not a Zod type`);
    }
    shape[key] = z.optional(field instanceof z.ZodDefault ? field.unwrap() : field);
  }
  return z.object(shape) as PartialWithoutDefaults<S>;
}

export const CreateUpgradeGoalRequestSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
  targetCents: z.number().int().positive().max(100_000_000),
  currentCents: z.number().int().nonnegative().max(100_000_000).default(0),
  status: UpgradeGoalStatusSchema.default('funding'),
  priority: z.number().int().min(0).max(9999).default(100),
});
export type CreateUpgradeGoalRequest = z.infer<typeof CreateUpgradeGoalRequestSchema>;

export const UpdateUpgradeGoalRequestSchema = partialWithoutDefaults(CreateUpgradeGoalRequestSchema).refine(
  (obj) => Object.keys(obj).length > 0,
  { message: 'At least one field must be provided' },
);
export type UpdateUpgradeGoalRequest = z.infer<typeof UpdateUpgradeGoalRequestSchema>;

export const DonationLinkSchema = z.object({
  id: z.number().int().positive(),
  label: z.string().min(1),
  provider: DonationProviderSchema,
  url: HttpUrlSchema,
  description: z.string(),
  sortOrder: z.number().int(),
  enabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DonationLink = z.infer<typeof DonationLinkSchema>;

export const CreateDonationLinkRequestSchema = z.object({
  label: z.string().trim().min(1).max(80),
  provider: DonationProviderSchema.default('other'),
  url: HttpUrlSchema,
  description: z.string().trim().max(240).default(''),
  sortOrder: z.number().int().min(0).max(9999).default(100),
  enabled: z.boolean().default(true),
});
export type CreateDonationLinkRequest = z.infer<typeof CreateDonationLinkRequestSchema>;

export const UpdateDonationLinkRequestSchema = partialWithoutDefaults(CreateDonationLinkRequestSchema).refine(
  (obj) => Object.keys(obj).length > 0,
  { message: 'At least one field must be provided' },
);
export type UpdateDonationLinkRequest = z.infer<typeof UpdateDonationLinkRequestSchema>;

export const UpgradesOverviewResponseSchema = z.object({
  goals: z.array(UpgradeGoalSchema),
  donationLinks: z.array(DonationLinkSchema),
});
export type UpgradesOverviewResponse = z.infer<typeof UpgradesOverviewResponseSchema>;

export const BookFeedSchema = z.enum(['new', 'hot', 'all']);
export type BookFeed = z.infer<typeof BookFeedSchema>;

export const BookFormatSchema = z.enum([
  'epub',
  'pdf',
  'mobi',
  'azw3',
  'kfx',
  'cbz',
  'cbr',
  'txt',
  'fb2',
  'djvu',
]);
export type BookFormat = z.infer<typeof BookFormatSchema>;

export const BookDownloadFormatSchema = z.object({
  format: BookFormatSchema,
  mimeType: z.string().min(1),
});
export type BookDownloadFormat = z.infer<typeof BookDownloadFormatSchema>;

export const BookItemSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  authors: z.array(z.string().min(1)),
  summary: z.string(),
  published: z.string().nullable(),
  categories: z.array(z.string().min(1)),
  hasCover: z.boolean(),
  formats: z.array(BookDownloadFormatSchema),
  seriesName: z.string().nullable().optional(),
  seriesPosition: z.number().nullable().optional(),
  hasAudiobook: z.boolean().optional(),
  libraryMatches: z.array(LibraryFormatMatchSchema).optional(),
});
export type BookItem = z.infer<typeof BookItemSchema>;

export const BooksListResponseSchema = z.object({
  configured: z.boolean(),
  feed: BookFeedSchema,
  query: z.string(),
  books: z.array(BookItemSchema),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export type BooksListResponse = z.infer<typeof BooksListResponseSchema>;

export const BookCollectionKindSchema = z.enum(['shelf', 'series']);
export type BookCollectionKind = z.infer<typeof BookCollectionKindSchema>;

export const BookCollectionSummarySchema = z.object({
  id: z.string().min(1),
  kind: BookCollectionKindSchema,
  name: z.string().min(1),
  itemCount: z.number().int().nonnegative().nullable(),
});
export type BookCollectionSummary = z.infer<typeof BookCollectionSummarySchema>;

export const BookCollectionsResponseSchema = z.object({
  configured: z.boolean(),
  shelves: z.array(BookCollectionSummarySchema),
  series: z.array(BookCollectionSummarySchema),
});
export type BookCollectionsResponse = z.infer<typeof BookCollectionsResponseSchema>;

export const BookBookmarkSchema = z.object({
  bookId: z.number().int().positive(),
  title: z.string().min(1),
  authors: z.array(z.string()),
  hasCover: z.boolean(),
  formats: z.array(BookDownloadFormatSchema),
  createdAt: z.string(),
});
export type BookBookmark = z.infer<typeof BookBookmarkSchema>;

export const UpsertBookBookmarkRequestSchema = z.object({
  bookId: z.number().int().positive(),
  title: z.string().trim().min(1).max(240),
  authors: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  hasCover: z.boolean().default(false),
  formats: z.array(BookDownloadFormatSchema).max(12).default([]),
});
export type UpsertBookBookmarkRequest = z.infer<typeof UpsertBookBookmarkRequestSchema>;

export const BookDownloadRecordSchema = z.object({
  id: z.number().int().positive(),
  bookId: z.number().int().positive(),
  title: z.string().min(1),
  authors: z.array(z.string()),
  format: BookFormatSchema,
  downloadedAt: z.string(),
});
export type BookDownloadRecord = z.infer<typeof BookDownloadRecordSchema>;

export const BookActivityResponseSchema = z.object({
  bookmarks: z.array(BookBookmarkSchema),
  downloads: z.array(BookDownloadRecordSchema),
});
export type BookActivityResponse = z.infer<typeof BookActivityResponseSchema>;

export const EreaderDeviceSchema = z.object({
  id: z.number().int().positive(),
  label: z.string().min(1),
  email: z.string().email(),
  isDefault: z.boolean(),
  createdAt: z.string(),
});
export type EreaderDevice = z.infer<typeof EreaderDeviceSchema>;

export const CreateEreaderDeviceRequestSchema = z.object({
  label: z.string().trim().min(1).max(60),
  email: z.string().trim().email().max(254),
  isDefault: z.boolean().optional().default(false),
});
export type CreateEreaderDeviceRequest = z.infer<typeof CreateEreaderDeviceRequestSchema>;

export const UpdateEreaderDeviceRequestSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  email: z.string().trim().email().max(254).optional(),
  isDefault: z.boolean().optional(),
});
export type UpdateEreaderDeviceRequest = z.infer<typeof UpdateEreaderDeviceRequestSchema>;

export const EreaderSettingsResponseSchema = z.object({
  smtpConfigured: z.boolean(),
  devices: z.array(EreaderDeviceSchema),
});
export type EreaderSettingsResponse = z.infer<typeof EreaderSettingsResponseSchema>;

export const GuidesConfigResponseSchema = z.object({
  senderEmail: z.string().nullable(),
  ereaderSendingEnabled: z.boolean(),
  maxAttachmentMb: z.number().int().positive(),
  /** False when this viewer's sign-in already has a second step, so the authenticator guide is not promoted. */
  authenticatorRecommended: z.boolean(),
});
export type GuidesConfigResponse = z.infer<typeof GuidesConfigResponseSchema>;

export const SendBookToEreaderRequestSchema = z.object({
  format: BookFormatSchema,
  deviceId: z.number().int().positive().optional(),
  title: z.string().trim().max(240).optional().default(''),
  authors: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
});
export type SendBookToEreaderRequest = z.infer<typeof SendBookToEreaderRequestSchema>;

export const SendBookToEreaderResponseSchema = z.object({
  ok: z.literal(true),
  sentTo: z.string().email(),
  deviceLabel: z.string().min(1),
  format: BookFormatSchema,
});
export type SendBookToEreaderResponse = z.infer<typeof SendBookToEreaderResponseSchema>;

// --- Seerr (Movies & TV Requests) ---

export const MediaRequestTypeSchema = z.enum(['movie', 'tv']);
export type MediaRequestType = z.infer<typeof MediaRequestTypeSchema>;

export const MediaFeedSchema = z.enum([
  'trending',
  'movies',
  'tv',
  'upcoming_movies',
  'upcoming_tv',
]);
export type MediaFeed = z.infer<typeof MediaFeedSchema>;

export const MediaAvailabilityStatusSchema = z.enum([
  'unknown',
  'pending',
  'processing',
  'partially_available',
  'available',
]);
export type MediaAvailabilityStatus = z.infer<typeof MediaAvailabilityStatusSchema>;

export const SeerrMediaItemSchema = z.object({
  id: z.number().int().positive(),
  mediaType: MediaRequestTypeSchema,
  title: z.string().min(1),
  overview: z.string(),
  releaseDate: z.string().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable().optional(),
  voteAverage: z.number().nullable(),
  status: MediaAvailabilityStatusSchema,
});
export type SeerrMediaItem = z.infer<typeof SeerrMediaItemSchema>;

export const SeerrDiscoverRowSchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  feed: MediaFeedSchema,
  items: z.array(SeerrMediaItemSchema),
});
export type SeerrDiscoverRow = z.infer<typeof SeerrDiscoverRowSchema>;

/** One personal recommendation: a movie/show card plus the watched title that prompted it. */
export const RecommendationItemSchema = SeerrMediaItemSchema.extend({
  becauseOf: z.object({ title: z.string().min(1) }).nullable(),
});
export type RecommendationItem = z.infer<typeof RecommendationItemSchema>;

export const RecommendationsResponseSchema = z.object({
  /** False while no taste source or no candidate source is configured: the row stays hidden. */
  configured: z.boolean(),
  items: z.array(RecommendationItemSchema),
  /** The recently watched titles used as seeds, most recent first. */
  seeds: z.array(z.object({ title: z.string().min(1) })),
});
export type RecommendationsResponse = z.infer<typeof RecommendationsResponseSchema>;

export const SeerrHomeResponseSchema = z.object({
  configured: z.boolean(),
  rows: z.array(SeerrDiscoverRowSchema),
});
export type SeerrHomeResponse = z.infer<typeof SeerrHomeResponseSchema>;

export const WatchlistMutationSchema = z
  .object({
    tmdbId: z.number().int().positive(),
    mediaType: MediaRequestTypeSchema,
    title: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type WatchlistMutation = z.infer<typeof WatchlistMutationSchema>;

export const WatchlistProviderSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  synced: z.boolean(),
});
export type WatchlistProvider = z.infer<typeof WatchlistProviderSchema>;

export const WatchlistResponseSchema = z.object({
  provider: WatchlistProviderSchema,
  items: z.array(SeerrMediaItemSchema),
  totalResults: z.number().int().nonnegative(),
  relink: z.object({ label: z.string().min(1) }).nullable().default(null),
});
export type WatchlistResponse = z.infer<typeof WatchlistResponseSchema>;

export const SeerrSeasonInfoSchema = z.object({
  seasonNumber: z.number().int().nonnegative(),
  name: z.string().min(1),
  episodeCount: z.number().int().nonnegative(),
  airDate: z.string().nullable(),
  status: MediaAvailabilityStatusSchema,
});
export type SeerrSeasonInfo = z.infer<typeof SeerrSeasonInfoSchema>;

export const SeerrCastMemberSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  character: z.string().nullable(),
  profileUrl: z.string().nullable(),
});
export type SeerrCastMember = z.infer<typeof SeerrCastMemberSchema>;

/**
 * The viewer's own open request for the title a detail window shows. Same fields as the matching
 * `RecentRequestItem`; `sourceId` + `id` address `DELETE /api/requests/item/:sourceId/:itemId`.
 * Declared here, ahead of its users, so it spells the fields out instead of picking them.
 */
export const ViewerRequestSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  status: RequestStatusSchema,
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
  requestedByViewer: z.boolean().optional(),
});
export type ViewerRequest = z.infer<typeof ViewerRequestSchema>;

export const SeerrMediaDetailSchema = z.object({
  id: z.number().int().positive(),
  mediaType: MediaRequestTypeSchema,
  title: z.string().min(1),
  tagline: z.string().nullable(),
  overview: z.string(),
  releaseDate: z.string().nullable(),
  runtime: z.number().int().positive().nullable(),
  voteAverage: z.number().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  genres: z.array(z.string()),
  status: MediaAvailabilityStatusSchema,
  status4k: MediaAvailabilityStatusSchema,
  releaseStatus: z.string().nullable(),
  seasons: z.array(SeerrSeasonInfoSchema),
  mediaDbId: z.number().int().positive().nullable().optional(),
  trailerUrl: z.string().nullable().optional(),
  cast: z.array(SeerrCastMemberSchema).optional(),
  recommendations: z.array(SeerrMediaItemSchema).optional(),
  collection: z
    .object({ id: z.number().int().positive(), name: z.string().min(1) })
    .nullable()
    .optional(),
  viewerRequest: ViewerRequestSchema.nullable().optional(),
});
export type SeerrMediaDetail = z.infer<typeof SeerrMediaDetailSchema>;

export const SeerrPersonDetailSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  biography: z.string(),
  birthday: z.string().nullable(),
  deathday: z.string().nullable(),
  placeOfBirth: z.string().nullable(),
  knownForDepartment: z.string().nullable(),
  profileUrl: z.string().nullable(),
  credits: z.array(SeerrMediaItemSchema),
});
export type SeerrPersonDetail = z.infer<typeof SeerrPersonDetailSchema>;

export const SeerrCollectionSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  overview: z.string(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  parts: z.array(SeerrMediaItemSchema),
});
export type SeerrCollection = z.infer<typeof SeerrCollectionSchema>;

export const SeerrGenreSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
});
export type SeerrGenre = z.infer<typeof SeerrGenreSchema>;

export const SeerrGenresResponseSchema = z.object({
  configured: z.boolean(),
  mediaType: MediaRequestTypeSchema,
  genres: z.array(SeerrGenreSchema),
});
export type SeerrGenresResponse = z.infer<typeof SeerrGenresResponseSchema>;

export const SeerrNetworkSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  logoUrl: z.string().nullable(),
});
export type SeerrNetwork = z.infer<typeof SeerrNetworkSchema>;

export const SeerrNetworksResponseSchema = z.object({
  configured: z.boolean(),
  networks: z.array(SeerrNetworkSchema),
});
export type SeerrNetworksResponse = z.infer<typeof SeerrNetworksResponseSchema>;

export const SeerrNetworkMediaResponseSchema = z.object({
  network: SeerrNetworkSchema,
  page: z.number().int().min(1),
  totalPages: z.number().int().min(0),
  results: z.array(SeerrMediaItemSchema),
});
export type SeerrNetworkMediaResponse = z.infer<typeof SeerrNetworkMediaResponseSchema>;

export const SeerrStudioSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  logoUrl: z.string().nullable(),
});
export type SeerrStudio = z.infer<typeof SeerrStudioSchema>;

export const SeerrStudiosResponseSchema = z.object({
  configured: z.boolean(),
  studios: z.array(SeerrStudioSchema),
});
export type SeerrStudiosResponse = z.infer<typeof SeerrStudiosResponseSchema>;

export const SeerrStudioMediaResponseSchema = z.object({
  studio: SeerrStudioSchema,
  page: z.number().int().min(1),
  totalPages: z.number().int().min(0),
  results: z.array(SeerrMediaItemSchema),
});
export type SeerrStudioMediaResponse = z.infer<typeof SeerrStudioMediaResponseSchema>;

export const SeerrIssueTypeSchema = z.enum(['video', 'audio', 'subtitle', 'other']);
export type SeerrIssueType = z.infer<typeof SeerrIssueTypeSchema>;

export const CreateSeerrIssueRequestSchema = z.object({
  mediaDbId: z.number().int().positive(),
  issueType: SeerrIssueTypeSchema,
  message: z.string().trim().min(3).max(500),
  problemSeason: z.number().int().nonnegative().optional(),
  problemEpisode: z.number().int().nonnegative().optional(),
});
export type CreateSeerrIssueRequest = z.infer<typeof CreateSeerrIssueRequestSchema>;

export const SeerrIssueRecordSchema = z.object({
  id: z.number().int().positive(),
  issueType: SeerrIssueTypeSchema,
  status: z.enum(['open', 'resolved']),
  message: z.string(),
  mediaType: MediaRequestTypeSchema.nullable(),
  mediaId: z.number().int().positive().nullable(),
  mediaTitle: z.string(),
  posterUrl: z.string().nullable().optional(),
  subtitle: z.string().nullable().optional(),
  createdAt: z.string(),
  /** Reporter name; only set on the admin all-users listing. */
  reportedBy: z.string().nullable().optional(),
});
export type SeerrIssueRecord = z.infer<typeof SeerrIssueRecordSchema>;

export const SeerrIssuesListResponseSchema = z.object({
  configured: z.boolean(),
  issues: z.array(SeerrIssueRecordSchema),
});
export type SeerrIssuesListResponse = z.infer<typeof SeerrIssuesListResponseSchema>;

export const SeerrDiscoverResponseSchema = z.object({
  configured: z.boolean(),
  feed: MediaFeedSchema,
  query: z.string(),
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  results: z.array(SeerrMediaItemSchema),
});
export type SeerrDiscoverResponse = z.infer<typeof SeerrDiscoverResponseSchema>;

export const CreateMediaRequestSchema = z.object({
  mediaType: MediaRequestTypeSchema,
  mediaId: z.number().int().positive(),
  seasons: z.union([z.literal('all'), z.array(z.number().int().positive()).min(1)]).optional(),
  is4k: z.boolean().optional(),
  serverId: z.number().int().nonnegative().optional(),
  profileId: z.number().int().nonnegative().optional(),
  rootFolder: z.string().min(1).max(512).optional(),
  languageProfileId: z.number().int().nonnegative().optional(),
  tags: z.array(z.number().int().nonnegative()).max(50).optional(),
  onBehalfOfSeerrUserId: z.number().int().positive().optional(),
  ignoreQuota: z.boolean().optional(),
});
export type CreateMediaRequest = z.infer<typeof CreateMediaRequestSchema>;

export const MediaRequestServerOptionSchema = z.object({
  id: z.number().int().nonnegative(),
  name: z.string(),
  is4k: z.boolean(),
  isDefault: z.boolean(),
});
export type MediaRequestServerOption = z.infer<typeof MediaRequestServerOptionSchema>;

export const MediaRequestProfileOptionSchema = z.object({
  id: z.number().int().nonnegative(),
  name: z.string(),
});
export type MediaRequestProfileOption = z.infer<typeof MediaRequestProfileOptionSchema>;

export const MediaRequestRootFolderOptionSchema = z.object({
  id: z.number().int().nonnegative(),
  path: z.string(),
  freeSpace: z.number().nonnegative().nullable(),
});
export type MediaRequestRootFolderOption = z.infer<typeof MediaRequestRootFolderOptionSchema>;

export const MediaRequestLanguageProfileOptionSchema = z.object({
  id: z.number().int().nonnegative(),
  name: z.string(),
});
export type MediaRequestLanguageProfileOption = z.infer<
  typeof MediaRequestLanguageProfileOptionSchema
>;

export const MediaRequestTagOptionSchema = z.object({
  id: z.number().int().nonnegative(),
  label: z.string(),
});
export type MediaRequestTagOption = z.infer<typeof MediaRequestTagOptionSchema>;

export const MediaRequestSelectedOptionsSchema = z.object({
  serverId: z.number().int().nonnegative().nullable(),
  profileId: z.number().int().nonnegative().nullable(),
  rootFolder: z.string().nullable(),
  languageProfileId: z.number().int().nonnegative().nullable(),
  tags: z.array(z.number().int().nonnegative()),
});
export type MediaRequestSelectedOptions = z.infer<typeof MediaRequestSelectedOptionsSchema>;

export const MediaRequestUserOptionSchema = z.object({
  id: z.number().int().positive(),
  displayName: z.string(),
  homeLobbyUserId: z.number().int().positive().nullable(),
  homeLobbyUsername: z.string().nullable(),
});
export type MediaRequestUserOption = z.infer<typeof MediaRequestUserOptionSchema>;

export const MediaRequestOptionsSchema = z.object({
  servers: z.array(MediaRequestServerOptionSchema),
  selected: MediaRequestSelectedOptionsSchema,
  profiles: z.array(MediaRequestProfileOptionSchema),
  rootFolders: z.array(MediaRequestRootFolderOptionSchema),
  languageProfiles: z.array(MediaRequestLanguageProfileOptionSchema),
  tags: z.array(MediaRequestTagOptionSchema),
  isAnime: z.boolean(),
  canAdvanced: z.boolean(),
  can4k: z.boolean(),
  canRequestAsOtherUser: z.boolean(),
  canBypassQuota: z.boolean(),
  users: z.array(MediaRequestUserOptionSchema),
});
export type MediaRequestOptions = z.infer<typeof MediaRequestOptionsSchema>;

const PositiveIntStringSchema = z
  .string()
  .regex(/^\d+$/)
  .transform((v) => Number.parseInt(v, 10))
  .pipe(z.number().int().positive());

const NonNegativeIntStringSchema = z
  .string()
  .regex(/^\d+$/)
  .transform((v) => Number.parseInt(v, 10))
  .pipe(z.number().int().nonnegative());

export const MediaRequestOptionsQuerySchema = z.object({
  mediaType: MediaRequestTypeSchema,
  tmdbId: PositiveIntStringSchema,
  serverId: NonNegativeIntStringSchema.optional(),
  is4k: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type MediaRequestOptionsQuery = z.infer<typeof MediaRequestOptionsQuerySchema>;

export const CreateMediaRequestResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.number().int().nonnegative().nullable(),
  status: MediaAvailabilityStatusSchema,
  /** The viewer's cancel rights on the request just created, from the same predicate DELETE uses. */
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
});
export type CreateMediaRequestResponse = z.infer<typeof CreateMediaRequestResponseSchema>;

/** What a cancel of a grouped request did: members cancelled, not cancellable, and failed upstream. */
export const RequestCancelSummarySchema = z.object({
  cancelled: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});
export type RequestCancelSummary = z.infer<typeof RequestCancelSummarySchema>;

export const SeerrRequestStatusSchema = z.enum([
  'pending',
  'approved',
  'declined',
  'failed',
  'completed',
]);
export type SeerrRequestStatus = z.infer<typeof SeerrRequestStatusSchema>;

export const RequestListScopeSchema = z.enum(['mine', 'all']);
export type RequestListScope = z.infer<typeof RequestListScopeSchema>;

export const SeerrRequestRecordSchema = z.object({
  id: z.number().int().positive(),
  mediaType: MediaRequestTypeSchema,
  mediaId: z.number().int().positive(),
  title: z.string().min(1),
  posterUrl: z.string().nullable(),
  releaseDate: z.string().nullable(),
  status: SeerrRequestStatusSchema,
  mediaStatus: MediaAvailabilityStatusSchema,
  is4k: z.boolean(),
  seasons: z.array(z.number().int().positive()),
  requestedBy: z.string().nullable(),
  requestedByViewer: z.boolean().optional(),
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
  createdAt: z.string(),
});
export type SeerrRequestRecord = z.infer<typeof SeerrRequestRecordSchema>;

export const UpdateSeerrRequestSeasonsSchema = z
  .object({ seasons: z.array(z.number().int().positive()).min(1).max(100) })
  .strict();
export type UpdateSeerrRequestSeasons = z.infer<typeof UpdateSeerrRequestSeasonsSchema>;

export const SeerrRequestsListResponseSchema = z.object({
  configured: z.boolean(),
  scope: RequestListScopeSchema,
  totalResults: z.number().int().nonnegative(),
  requests: z.array(SeerrRequestRecordSchema),
  hasMore: z.boolean().default(false),
  seerrUrl: z.string().nullable().optional().default(null),
});
export type SeerrRequestsListResponse = z.infer<typeof SeerrRequestsListResponseSchema>;

export const MediaBackendCapabilitiesSchema = z.object({
  editSeasons: z.boolean(),
  request4k: z.boolean(),
  cancelOwn: z.boolean(),
});
export type MediaBackendCapabilities = z.infer<typeof MediaBackendCapabilitiesSchema>;

export const MediaBackendViewerCapabilitiesSchema = z.object({
  request4kMovie: z.boolean(),
  request4kTv: z.boolean(),
});
export type MediaBackendViewerCapabilities = z.infer<typeof MediaBackendViewerCapabilitiesSchema>;

export const MediaBackendInfoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  capabilities: MediaBackendCapabilitiesSchema,
  viewer: MediaBackendViewerCapabilitiesSchema,
});
export type MediaBackendInfo = z.infer<typeof MediaBackendInfoSchema>;

// --- TrackSeerr (Music Requests) ---

export const MusicFeedSchema = z.enum(['trending', 'new_releases']);
export type MusicFeed = z.infer<typeof MusicFeedSchema>;

export const MusicItemTypeSchema = z.enum(['album', 'track', 'artist']);
export type MusicItemType = z.infer<typeof MusicItemTypeSchema>;

export const MusicDiscoveryItemSchema = z.object({
  id: z.string().min(1),
  itemType: MusicItemTypeSchema,
  title: z.string().min(1),
  artist: z.string(),
  album: z.string().nullable(),
  coverUrl: z.string().nullable(),
  releaseDate: z.string().nullable(),
  status: z.string().nullable(),
  requestStatus: z.string().nullable(),
  artistDiscoveryId: z.string().nullable().optional(),
  albumDiscoveryId: z.string().nullable().optional(),
  genres: z.array(z.string().max(100)).max(10).optional(),
});
export type MusicDiscoveryItem = z.infer<typeof MusicDiscoveryItemSchema>;

export const MusicDiscoverResponseSchema = z.object({
  configured: z.boolean(),
  feed: MusicFeedSchema,
  query: z.string(),
  items: z.array(MusicDiscoveryItemSchema),
});
export type MusicDiscoverResponse = z.infer<typeof MusicDiscoverResponseSchema>;

export const CreateMusicRequestSchema = z.object({
  itemType: MusicItemTypeSchema.default('album'),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  album: z.string().trim().max(200).nullable().optional().default(null),
  coverUrl: z.string().trim().max(500).nullable().optional().default(null),
  releaseDate: z.string().trim().max(64).nullable().optional().default(null),
  foreignId: z.string().trim().max(200).nullable().optional().default(null),
});
export type CreateMusicRequest = z.infer<typeof CreateMusicRequestSchema>;

export const CreateMusicBatchRequestSchema = z
  .object({
    requests: z.array(CreateMusicRequestSchema).min(1).max(50),
  })
  .strict();
export type CreateMusicBatchRequest = z.infer<typeof CreateMusicBatchRequestSchema>;

export const CreateMusicBatchResponseSchema = z.object({
  ok: z.literal(true),
  requested: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type CreateMusicBatchResponse = z.infer<typeof CreateMusicBatchResponseSchema>;

export const CreateMusicRequestResponseSchema = z.object({
  ok: z.literal(true),
  requestId: z.string().nullable(),
  status: z.string(),
  /** The viewer's cancel rights on the request just created, from the same predicate DELETE uses. */
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
});
export type CreateMusicRequestResponse = z.infer<typeof CreateMusicRequestResponseSchema>;

export const MusicDiscoveryRowSchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  kind: z.string().min(1),
  items: z.array(MusicDiscoveryItemSchema),
});
export type MusicDiscoveryRow = z.infer<typeof MusicDiscoveryRowSchema>;

export const MusicForMeRowPageSchema = MusicDiscoveryRowSchema.extend({
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type MusicForMeRowPage = z.infer<typeof MusicForMeRowPageSchema>;

export const MusicForMeSetupSchema = z.object({
  hasPicks: z.boolean(),
  hasListens: z.boolean(),
  listenbrainzConnected: z.boolean(),
});
export type MusicForMeSetup = z.infer<typeof MusicForMeSetupSchema>;

export const MusicForMeResponseSchema = z.object({
  configured: z.boolean(),
  rows: z.array(MusicDiscoveryRowSchema),
  setup: MusicForMeSetupSchema.nullable(),
});
export type MusicForMeResponse = z.infer<typeof MusicForMeResponseSchema>;

export const MusicDetailTrackSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  trackNumber: z.number().int().nonnegative().nullable(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  status: z.string().nullable(),
});
export type MusicDetailTrack = z.infer<typeof MusicDetailTrackSchema>;

export const MusicDetailResponseSchema = z.object({
  kind: z.enum(['album', 'artist']),
  id: z.string().min(1),
  title: z.string().min(1),
  artist: z.string().nullable(),
  coverUrl: z.string().nullable(),
  releaseDate: z.string().nullable(),
  status: z.string().nullable(),
  artistDiscoveryId: z.string().nullable().optional(),
  tracks: z.array(MusicDetailTrackSchema),
  albums: z.array(MusicDiscoveryItemSchema),
  viewerRequest: ViewerRequestSchema.nullable().optional(),
});
export type MusicDetailResponse = z.infer<typeof MusicDetailResponseSchema>;

export const RequestGroupSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.string().min(1).max(40),
  label: z.string().max(300).nullable(),
});
export type RequestGroup = z.infer<typeof RequestGroupSchema>;

export const MusicRequestRecordSchema = z.object({
  id: z.string().min(1),
  userId: z.string().nullable(),
  requestedBy: z.string().nullable().optional(),
  requestedByViewer: z.boolean().optional(),
  itemType: MusicItemTypeSchema,
  title: z.string().min(1),
  artist: z.string(),
  album: z.string().nullable(),
  /** Catalogue id the request was made from, when the source keeps one. */
  foreignId: z.string().nullable().optional(),
  coverUrl: z.string().nullable(),
  status: z.string(),
  currentQuality: z.string().nullable(),
  statusMessage: z.string().nullable(),
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
  createdAt: z.string(),
  group: RequestGroupSchema.nullable(),
});
export type MusicRequestRecord = z.infer<typeof MusicRequestRecordSchema>;

export const MusicRequestsListResponseSchema = z.object({
  configured: z.boolean(),
  scope: RequestListScopeSchema,
  requests: z.array(MusicRequestRecordSchema),
  total: z.number().int().nonnegative().nullable().default(null),
  hasMore: z.boolean().default(false),
  trackseerrUrl: z.string().nullable().optional().default(null),
});
export type MusicRequestsListResponse = z.infer<typeof MusicRequestsListResponseSchema>;

export const MusicPlaylistTrackAvailabilitySchema = z.enum([
  'available',
  'missing',
  'pending',
  'ignored',
]);
export type MusicPlaylistTrackAvailability = z.infer<typeof MusicPlaylistTrackAvailabilitySchema>;

export const MusicPlaylistTrackRequestStateSchema = z.enum([
  'requested',
  'downloading',
  'not_requested',
]);
export type MusicPlaylistTrackRequestState = z.infer<typeof MusicPlaylistTrackRequestStateSchema>;

export const MusicPlaylistTrackSchema = z.object({
  title: z.string().min(1),
  artist: z.string(),
  album: z.string().nullable(),
  position: z.number().int().nullable(),
  availability: MusicPlaylistTrackAvailabilitySchema,
  requestState: MusicPlaylistTrackRequestStateSchema.nullable(),
  requestable: z.boolean(),
});
export type MusicPlaylistTrack = z.infer<typeof MusicPlaylistTrackSchema>;

export const MusicPlaylistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  service: z.string(),
  description: z.string(),
  posterUrl: z.string().nullable(),
  enabled: z.boolean(),
  trackCount: z.number().int().nonnegative(),
  missingCount: z.number().int().nonnegative().nullable(),
  availableCount: z.number().int().nonnegative().nullable(),
});
export type MusicPlaylist = z.infer<typeof MusicPlaylistSchema>;

export const MusicPlaylistsResponseSchema = z.object({
  configured: z.boolean(),
  playlists: z.array(MusicPlaylistSchema),
  trackseerrUrl: z.string().nullable(),
});
export type MusicPlaylistsResponse = z.infer<typeof MusicPlaylistsResponseSchema>;

// --- TrackSeerr tailored mixes ---

export const MusicMixTypeSchema = z.enum(['discover_weekly', 'daily_blend', 'artist_radio']);
export type MusicMixType = z.infer<typeof MusicMixTypeSchema>;

export const MUSIC_MIX_MAX_COUNT = 10;

export const MusicMixSchema = z.object({
  id: z.string(),
  mixType: MusicMixTypeSchema,
  name: z.string(),
  seedArtist: z.string().nullable(),
  trackCount: z.number().int(),
  discoveryRatio: z.number(),
  seedWindowDays: z.number().int(),
  excludedGenres: z.array(z.string()),
  autoAcquireMissing: z.boolean(),
  maxWeeklyAcquisitions: z.number().int(),
  enabled: z.boolean(),
  lastGeneratedAt: z.string().nullable(),
});
export type MusicMix = z.infer<typeof MusicMixSchema>;

export const MusicMixesResponseSchema = z.object({
  configured: z.boolean(),
  mixes: z.array(MusicMixSchema),
  maxMixes: z.number().int(),
});
export type MusicMixesResponse = z.infer<typeof MusicMixesResponseSchema>;

export const CreateMusicMixRequestSchema = z
  .object({
    mixType: MusicMixTypeSchema,
    name: z.string().trim().min(1).max(120).optional(),
    seedArtist: z.string().trim().min(1).max(200).optional(),
    trackCount: z.number().int().min(5).max(100).default(30),
    discoveryRatio: z.number().min(0).max(1).default(0.7),
    seedWindowDays: z.number().int().min(1).max(90).default(14),
    excludedGenres: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    autoAcquireMissing: z.boolean().default(false),
    maxWeeklyAcquisitions: z.number().int().min(0).max(100).default(10),
    enabled: z.boolean().default(true),
  })
  .strict()
  .refine((v) => v.mixType !== 'artist_radio' || v.seedArtist !== undefined, {
    message: 'seedArtist is required for artist_radio',
    path: ['seedArtist'],
  });
export type CreateMusicMixRequest = z.infer<typeof CreateMusicMixRequestSchema>;

export const UpdateMusicMixRequestSchema = z
  .object({
    mixType: MusicMixTypeSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    seedArtist: z.string().trim().min(1).max(200).optional(),
    trackCount: z.number().int().min(5).max(100).optional(),
    discoveryRatio: z.number().min(0).max(1).optional(),
    seedWindowDays: z.number().int().min(1).max(90).optional(),
    excludedGenres: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    autoAcquireMissing: z.boolean().optional(),
    maxWeeklyAcquisitions: z.number().int().min(0).max(100).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'At least one field is required',
  });
export type UpdateMusicMixRequest = z.infer<typeof UpdateMusicMixRequestSchema>;

export const MusicMixTrackSchema = z.object({
  artist: z.string(),
  title: z.string(),
  album: z.string().nullable(),
  origin: z.string(),
  status: z.string().nullable(),
});
export type MusicMixTrack = z.infer<typeof MusicMixTrackSchema>;

export const MusicMixPreviewResponseSchema = z.object({
  tracks: z.array(MusicMixTrackSchema),
});
export type MusicMixPreviewResponse = z.infer<typeof MusicMixPreviewResponseSchema>;

export const MusicMixResultSchema = z.object({
  mixId: z.string(),
  generatedAt: z.string().nullable(),
  total: z.number().int(),
  available: z.number().int(),
  missing: z.number().int(),
  acquisitionsQueued: z.number().int(),
  quotaRemaining: z.number().int().nullable(),
  synced: z.boolean(),
  syncError: z.string().nullable(),
  tracks: z.array(MusicMixTrackSchema),
});
export type MusicMixResult = z.infer<typeof MusicMixResultSchema>;

export const MusicMixResultResponseSchema = z.object({
  result: MusicMixResultSchema.nullable(),
});
export type MusicMixResultResponse = z.infer<typeof MusicMixResultResponseSchema>;

export const MusicMixGenerateResponseSchema = z.object({ status: z.literal('queued') });
export type MusicMixGenerateResponse = z.infer<typeof MusicMixGenerateResponseSchema>;

export const MusicMixErrorCodeSchema = z.enum([
  'insufficient_history',
  'mix_limit',
  'already_running',
  'cooldown',
  'invalid',
  'music_unlinked',
]);
export type MusicMixErrorCode = z.infer<typeof MusicMixErrorCodeSchema>;

export const MusicPlaylistTracksResponseSchema = z.object({
  playlistId: z.string().min(1),
  tracks: z.array(MusicPlaylistTrackSchema),
  total: z.number().int().nonnegative().nullable(),
  missing: z.number().int().nonnegative().nullable(),
  synced: z.boolean().nullable(),
});
export type MusicPlaylistTracksResponse = z.infer<typeof MusicPlaylistTracksResponseSchema>;

export const PlexPlaylistSummarySchema = z.object({
  ratingKey: z.string().min(1),
  title: z.string(),
  kind: z.string(),
  trackCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  thumbUrl: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type PlexPlaylistSummary = z.infer<typeof PlexPlaylistSummarySchema>;

export const PlexPlaylistsResponseSchema = z.object({
  configured: z.boolean(),
  playlists: z.array(PlexPlaylistSummarySchema),
});
export type PlexPlaylistsResponse = z.infer<typeof PlexPlaylistsResponseSchema>;

export const PlexPlaylistItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  durationMs: z.number().int().nonnegative(),
});
export type PlexPlaylistItem = z.infer<typeof PlexPlaylistItemSchema>;

export const PlexPlaylistItemsResponseSchema = z.object({
  items: z.array(PlexPlaylistItemSchema),
});
export type PlexPlaylistItemsResponse = z.infer<typeof PlexPlaylistItemsResponseSchema>;

export const MusicAccountResponseSchema = z.object({
  configured: z.boolean(),
  trackseerrUrl: z.string().nullable(),
  username: z.string(),
  plexUserId: z.string().nullable(),
  accountApiAvailable: z.boolean(),
  totalRequests: z.number().int().nonnegative(),
  availableRequests: z.number().int().nonnegative(),
  pendingRequests: z.number().int().nonnegative(),
  playlistCount: z.number().int().nonnegative(),
});
export type MusicAccountResponse = z.infer<typeof MusicAccountResponseSchema>;

export const MusicLayoutRowSchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  hidden: z.boolean(),
});
export type MusicLayoutRow = z.infer<typeof MusicLayoutRowSchema>;

export const MusicLayoutResponseSchema = z.object({
  configured: z.boolean(),
  rows: z.array(MusicLayoutRowSchema),
});
export type MusicLayoutResponse = z.infer<typeof MusicLayoutResponseSchema>;

export const UpdateMusicLayoutRequestSchema = z.object({
  rows: z
    .array(z.object({ key: z.string().min(1), hidden: z.boolean() }))
    .min(1)
    .max(40),
});
export type UpdateMusicLayoutRequest = z.infer<typeof UpdateMusicLayoutRequestSchema>;

export const MusicUnifiedSearchResponseSchema = z.object({
  configured: z.boolean(),
  query: z.string(),
  artists: z.array(MusicDiscoveryItemSchema),
  albums: z.array(MusicDiscoveryItemSchema),
  tracks: z.array(MusicDiscoveryItemSchema),
});
export type MusicUnifiedSearchResponse = z.infer<typeof MusicUnifiedSearchResponseSchema>;

export const CreateMusicPlaylistRequestSchema = z.object({
  urlOrId: z.string().trim().min(1).max(500),
  service: z.enum(['spotify', 'deezer', 'youtube_music']).optional(),
});
export type CreateMusicPlaylistRequest = z.infer<typeof CreateMusicPlaylistRequestSchema>;

export const ToggleMusicPlaylistRequestSchema = z.object({
  enabled: z.boolean(),
});
export type ToggleMusicPlaylistRequest = z.infer<typeof ToggleMusicPlaylistRequestSchema>;

// --- Books & Audiobooks Requests (Home Lobby Approval Gate + Optional Shelfmark) ---

export const BookRequestKindSchema = z.enum(['ebook', 'audiobook']);
export type BookRequestKind = z.infer<typeof BookRequestKindSchema>;

export const BookRequestStatusSchema = z.enum([
  'pending',
  'approved',
  'available',
  'rejected',
]);
export type BookRequestStatus = z.infer<typeof BookRequestStatusSchema>;

export const BookSearchSortSchema = z.enum([
  'relevance',
  'popularity',
  'rating',
  'newest',
  'oldest',
  'series_order',
]);
export type BookSearchSort = z.infer<typeof BookSearchSortSchema>;

export const BookSearchResultSchema = z.object({
  externalId: z.string().min(1),
  title: z.string().min(1),
  authors: z.array(z.string()),
  publishYear: z.number().int().nullable(),
  isbn: z.string().nullable(),
  coverUrl: z.string().nullable(),
  description: z.string().nullable().optional(),
  seriesName: z.string().nullable().optional(),
  seriesPosition: z.number().nullable().optional(),
  rating: z.string().nullable().optional(),
  provider: z.string().nullable().optional(),
  sourceUrl: z.string().nullable().optional(),
});
export type BookSearchResult = z.infer<typeof BookSearchResultSchema>;

export const BookSearchResponseSchema = z.object({
  query: z.string(),
  source: z.enum(['shelfmark', 'openlibrary']),
  results: z.array(BookSearchResultSchema),
  /** False when no book service is configured, so search is disabled. Absent means available. */
  configured: z.boolean().optional(),
});
export type BookSearchResponse = z.infer<typeof BookSearchResponseSchema>;

export const BookDiscoverProviderSchema = z.enum(['hardcover', 'openlibrary']);
export type BookDiscoverProvider = z.infer<typeof BookDiscoverProviderSchema>;

export const BookDiscoverItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  authors: z.array(z.string()),
  year: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
  description: z.string().nullable(),
  rating: z.number().nullable(),
  isbn: z.string().nullable(),
  seriesName: z.string().nullable(),
  seriesPosition: z.number().nullable(),
  provider: BookDiscoverProviderSchema,
  genres: z.array(z.string().min(1).max(60)).max(12).default([]),
});
export type BookDiscoverItem = z.infer<typeof BookDiscoverItemSchema>;

export const BookDiscoverRowSchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  items: z.array(BookDiscoverItemSchema),
});
export type BookDiscoverRow = z.infer<typeof BookDiscoverRowSchema>;

export const BookDiscoverResponseSchema = z.object({
  configured: z.boolean(),
  provider: BookDiscoverProviderSchema,
  canRequest: z.boolean(),
  rows: z.array(BookDiscoverRowSchema),
  audiobookRows: z.array(BookDiscoverRowSchema).default([]),
});
export type BookDiscoverResponse = z.infer<typeof BookDiscoverResponseSchema>;

export const ShelfmarkQueueItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  author: z.string().nullable(),
  status: z.enum(['downloading', 'queued', 'locating', 'resolving', 'complete', 'error', 'cancelled']),
  progress: z.number().min(0).max(100).nullable(),
  format: z.string().nullable(),
  statusMessage: z.string().nullable(),
});
export type ShelfmarkQueueItem = z.infer<typeof ShelfmarkQueueItemSchema>;

export const ShelfmarkStatusResponseSchema = z.object({
  configured: z.boolean(),
  reachable: z.boolean(),
  activeCount: z.number().int().nonnegative(),
  completeCount: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  items: z.array(ShelfmarkQueueItemSchema),
});
export type ShelfmarkStatusResponse = z.infer<typeof ShelfmarkStatusResponseSchema>;

export const BookRequestRecordSchema = z.object({
  id: z.number().int().positive(),
  userId: z.number().int().positive(),
  username: z.string().min(1),
  requestedBy: z.string().nullable().optional(),
  requestedByViewer: z.boolean().optional(),
  kind: BookRequestKindSchema,
  externalId: z.string().nullable(),
  title: z.string().min(1),
  authors: z.array(z.string()),
  publishYear: z.number().int().nullable(),
  isbn: z.string().nullable(),
  coverUrl: z.string().nullable(),
  status: BookRequestStatusSchema,
  note: z.string(),
  download: z
    .object({
      status: ShelfmarkQueueItemSchema.shape.status,
      progress: z.number().min(0).max(100).nullable(),
      statusMessage: z.string().nullable(),
    })
    .nullable()
    .default(null),
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BookRequestRecord = z.infer<typeof BookRequestRecordSchema>;

/**
 * `GET /api/requests/books/detail`: one call per format, `kind` being ebook or audiobook. The book is
 * named by `externalId`, by `title` (with its first `author`) for library items that have no
 * catalogue id, or both.
 */
export const BookDetailQuerySchema = z
  .object({
    externalId: z.string().trim().min(1).max(200).optional(),
    title: z.string().trim().min(1).max(300).optional(),
    author: z.string().trim().min(1).max(300).optional(),
    kind: BookRequestKindSchema,
  })
  .refine((query) => query.externalId !== undefined || query.title !== undefined, {
    message: 'externalId or title is required',
  });
export type BookDetailQuery = z.infer<typeof BookDetailQuerySchema>;

export const BookDetailResponseSchema = z.object({
  viewerRequest: ViewerRequestSchema.nullable(),
});
export type BookDetailResponse = z.infer<typeof BookDetailResponseSchema>;

export const BookRequestsListResponseSchema = z.object({
  scope: RequestListScopeSchema.default('mine'),
  requests: z.array(BookRequestRecordSchema),
  hasMore: z.boolean().default(false),
  shelfmarkUrl: z.string().nullable(),
});
export type BookRequestsListResponse = z.infer<typeof BookRequestsListResponseSchema>;

export const CreateBookRequestSchema = z.object({
  kind: BookRequestKindSchema,
  externalId: z.string().trim().max(120).nullable().optional().default(null),
  title: z.string().trim().min(1).max(240),
  authors: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  publishYear: z.number().int().min(1000).max(2200).nullable().optional().default(null),
  isbn: z.string().trim().max(32).nullable().optional().default(null),
  coverUrl: z.string().trim().max(500).nullable().optional().default(null),
  provider: z.string().trim().max(64).nullable().optional().default(null),
  seriesName: z.string().trim().max(160).nullable().optional().default(null),
  seriesPosition: z.number().nullable().optional().default(null),
  sourceUrl: z.string().trim().max(500).nullable().optional().default(null),
  note: z.string().trim().max(300).optional().default(''),
});
export type CreateBookRequest = z.infer<typeof CreateBookRequestSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('homelobby'),
  appName: z.string().min(1).default('Home Lobby'),
  appLogoUrl: z.string().nullable().default(null),
  loginArtUrl: z.string().nullable().default(null),
  logoScale: z.number().min(0.5).max(2.5).default(1),
  landingPage: z.string().nullable().default(null),
  version: z.string(),
  timestamp: z.string(),
  readOnly: z.boolean().default(false),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const BrandingResponseSchema = z.object({
  logoUrl: z.string().nullable(),
  loginArtUrl: z.string().nullable(),
  logoScale: z.number().min(0.5).max(2.5).default(1),
});
export type BrandingResponse = z.infer<typeof BrandingResponseSchema>;

export const AuthUserSchema = z.object({
  id: z.number().int().positive(),
  plexUserId: z.string().min(1).nullable(),
  authProvider: z.string().min(1),
  /** Primary identity key `"<provider>:<externalId>"`; null when the user has no identity row. */
  subject: z.string().min(1).nullable(),
  username: z.string().min(1),
  email: z.string().nullable(),
  /** True only when the identity provider vouched for `email`; absent or false means display-only. */
  emailVerified: z.boolean().optional(),
  thumb: z.string().nullable(),
  role: UserRoleSchema,
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const AuthMeResponseSchema = z.discriminatedUnion('authenticated', [
  z.object({
    authenticated: z.literal(true),
    user: AuthUserSchema,
    csrfToken: z.string().min(1),
    /** True for an admin who must set up an authenticator app before using admin features. */
    mfaSetupRequired: z.boolean().default(false),
  }),
  z.object({
    authenticated: z.literal(false),
    user: z.null(),
  }),
]);
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const PlexPinStartRequestSchema = z.object({
  forwardUrl: HttpUrlSchema.optional(),
});
export type PlexPinStartRequest = z.infer<typeof PlexPinStartRequestSchema>;

export const PlexPinStartResponseSchema = z.object({
  pinId: z.number().int().positive(),
  code: z.string().min(1),
  authUrl: HttpUrlSchema,
});
export type PlexPinStartResponse = z.infer<typeof PlexPinStartResponseSchema>;

export const PlexPinPollRequestSchema = z.object({
  pinId: z.number().int().positive(),
});
export type PlexPinPollRequest = z.infer<typeof PlexPinPollRequestSchema>;

export const PlexPinPollResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
  }),
  /** The first factor passed; an authenticator or recovery code is needed at `/api/auth/mfa/verify`. */
  z.object({
    status: z.literal('mfa_required'),
  }),
  z.object({
    status: z.literal('authenticated'),
    user: AuthUserSchema,
    csrfToken: z.string().min(1),
  }),
]);
export type PlexPinPollResponse = z.infer<typeof PlexPinPollResponseSchema>;

export const AuthProviderKindSchema = z.enum(['redirect', 'credentials', 'code']);
export type AuthProviderKind = z.infer<typeof AuthProviderKindSchema>;

export const AuthProviderSummarySchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  label: z.string().min(1),
  kind: AuthProviderKindSchema,
});
export type AuthProviderSummary = z.infer<typeof AuthProviderSummarySchema>;

export const AuthProvidersResponseSchema = z.object({
  providers: z.array(AuthProviderSummarySchema),
});
export type AuthProvidersResponse = z.infer<typeof AuthProvidersResponseSchema>;

export const AuthStartRequestSchema = PlexPinStartRequestSchema;
export type AuthStartRequest = z.infer<typeof AuthStartRequestSchema>;

export const AuthStartResponseSchema = z
  .object({
    clientRef: z.string().min(1),
    /** Present for redirect providers; code providers answer with `code` instead. */
    authUrl: HttpUrlSchema.optional(),
    /** Present for code providers: the user enters it on an already signed-in device. */
    code: z.string().min(1).max(64).optional(),
    expiresInSeconds: z.number().int().positive().optional(),
    /** Short provider-written hint shown with the code. */
    instructions: z.string().min(1).max(300).optional(),
  })
  .catchall(z.union([z.string(), z.number()]));
export type AuthStartResponse = z.infer<typeof AuthStartResponseSchema>;

export const AuthCompleteRequestSchema = z.object({
  clientRef: z.string().min(1).max(200),
  input: z.unknown().optional(),
});
export type AuthCompleteRequest = z.infer<typeof AuthCompleteRequestSchema>;

export const AuthCredentialsRequestSchema = z.object({
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(1024),
});
export type AuthCredentialsRequest = z.infer<typeof AuthCredentialsRequestSchema>;

export const AuthCompleteResponseSchema = PlexPinPollResponseSchema;
export type AuthCompleteResponse = z.infer<typeof AuthCompleteResponseSchema>;

export const ServiceVisibilitySchema = z.enum(['all_users', 'admin_only', 'allowlist']);
export type ServiceVisibility = z.infer<typeof ServiceVisibilitySchema>;

export const ServiceExtraLinkSchema = z.object({
  label: z.string().trim().min(1).max(32),
  url: HttpUrlSchema,
});
export type ServiceExtraLink = z.infer<typeof ServiceExtraLinkSchema>;

export const LaunchLinkVisibilitySchema = z.enum(['auto', 'shown', 'hidden']);
export type LaunchLinkVisibility = z.infer<typeof LaunchLinkVisibilitySchema>;

/**
 * Whether regular users receive a service's launch link. `auto` shows it only
 * when the URL host is publicly reachable (LAN, Tailscale and single-label hosts are hidden).
 */
export function launchLinkVisibleToUsers(visibility: LaunchLinkVisibility, launchUrl: string): boolean {
  if (visibility === 'shown') {
    return true;
  }
  if (visibility === 'hidden') {
    return false;
  }
  return !isNonPublicUrl(launchUrl);
}

export const ServiceItemSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  category: ServiceCategorySchema,
  categories: z.array(ServiceCategorySchema).min(1),
  /** Null when the launch link is hidden from this viewer. */
  launchUrl: HttpUrlSchema.nullable(),
  /** Effective launch-link visibility for regular users. */
  launchLinkUsersCanSee: z.boolean(),
  actionLabel: z.string().trim().min(1).max(32),
  extraLinks: z.array(ServiceExtraLinkSchema).max(6),
  appLinks: z.array(ServiceAppLinkSchema).max(MAX_APP_LINKS),
  icon: ServiceIconSchema,
  visibility: ServiceVisibilitySchema,
  sortOrder: z.number().int(),
  enabled: z.boolean(),
});
export type ServiceItem = z.infer<typeof ServiceItemSchema>;

export const AdminServiceItemSchema = ServiceItemSchema.extend({
  launchUrl: HttpUrlSchema,
  launchLinkVisibility: LaunchLinkVisibilitySchema,
  healthProbeUrl: HttpUrlSchema.nullable(),
  /** Provider-qualified identities (`"<provider>:<externalId>"`) allowed to open an allowlist service. */
  allowedSubjects: z.array(z.string().min(1)),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminServiceItem = z.infer<typeof AdminServiceItemSchema>;

const ServiceSubjectSchema = z
  .string()
  .trim()
  .min(3)
  .max(250)
  .regex(/^[a-z][a-z0-9-]*:.+$/);

const ServiceBaseRequestSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).default(''),
  category: ServiceCategorySchema.optional(),
  categories: z.array(ServiceCategorySchema).min(1).max(7).optional(),
  launchUrl: HttpUrlSchema,
  launchLinkVisibility: LaunchLinkVisibilitySchema.default('auto'),
  actionLabel: z.string().trim().min(1).max(32).default('Open'),
  extraLinks: z.array(ServiceExtraLinkSchema).max(6).default([]),
  appLinks: z.array(ServiceAppLinkSchema).max(MAX_APP_LINKS).default([]),
  healthProbeUrl: HttpUrlSchema.nullable().optional().default(null),
  icon: ServiceIconSchema.default('globe'),
  visibility: ServiceVisibilitySchema.default('all_users'),
  allowedSubjects: z.array(ServiceSubjectSchema).max(500).default([]),
  sortOrder: z.number().int().min(0).max(9999).default(100),
  enabled: z.boolean().default(true),
});

export const CreateServiceRequestSchema = ServiceBaseRequestSchema.refine(
  (obj) =>
    obj.category !== undefined || (obj.categories !== undefined && obj.categories.length > 0),
  { message: 'At least one category must be provided', path: ['categories'] },
);
export type CreateServiceRequest = z.infer<typeof CreateServiceRequestSchema>;

export const UpdateServiceRequestSchema = partialWithoutDefaults(ServiceBaseRequestSchema).refine(
  (obj) => Object.keys(obj).length > 0,
  { message: 'At least one field must be provided' },
);
export type UpdateServiceRequest = z.infer<typeof UpdateServiceRequestSchema>;

export const ServicesListResponseSchema = z.object({
  services: z.array(ServiceItemSchema),
});
export type ServicesListResponse = z.infer<typeof ServicesListResponseSchema>;

export const AdminServicesListResponseSchema = z.object({
  services: z.array(AdminServiceItemSchema),
});
export type AdminServicesListResponse = z.infer<typeof AdminServicesListResponseSchema>;

export const EnvServiceSyncResponseSchema = z.object({
  created: z.array(AdminServiceItemSchema),
  skippedSlugs: z.array(z.string()),
});
export type EnvServiceSyncResponse = z.infer<typeof EnvServiceSyncResponseSchema>;

export const ServiceStatusEntrySchema = z.object({
  serviceId: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  category: ServiceCategorySchema,
  state: ServiceHealthStateSchema,
  latencyMs: z.number().int().nonnegative().nullable(),
  statusCode: z.number().int().nullable(),
  checkedAt: z.string().nullable(),
  uptime24h: z.number().min(0).max(100).nullable(),
});
export type ServiceStatusEntry = z.infer<typeof ServiceStatusEntrySchema>;

export const StatusSummarySchema = z.object({
  overall: ServiceHealthStateSchema,
  onlineCount: z.number().int().nonnegative(),
  degradedCount: z.number().int().nonnegative(),
  offlineCount: z.number().int().nonnegative(),
  unknownCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
});
export type StatusSummary = z.infer<typeof StatusSummarySchema>;

export const StatusIncidentSchema = z.object({
  title: z.string(),
  content: z.string(),
  style: z.string(),
  createdDate: z.string().nullable(),
});
export type StatusIncident = z.infer<typeof StatusIncidentSchema>;

export const StatusOverviewResponseSchema = z.object({
  summary: StatusSummarySchema,
  services: z.array(ServiceStatusEntrySchema),
  incident: StatusIncidentSchema.nullable(),
  /** Uptime sources that answered this run; empty means probes only. */
  uptimeProviders: z.array(z.object({ id: z.string(), name: z.string() })),
  updatedAt: z.string(),
});
export type StatusOverviewResponse = z.infer<typeof StatusOverviewResponseSchema>;

export const WatchTimeBucketSchema = z.object({
  queryDays: z.number().int().nonnegative(),
  totalPlays: z.number().int().nonnegative(),
  totalTimeSeconds: z.number().int().nonnegative(),
});
export type WatchTimeBucket = z.infer<typeof WatchTimeBucketSchema>;

export const PlayerStatSchema = z.object({
  playerName: z.string(),
  platform: z.string(),
  totalPlays: z.number().int().nonnegative(),
});
export type PlayerStat = z.infer<typeof PlayerStatSchema>;

export const RecentPlayItemSchema = z.object({
  title: z.string(),
  fullTitle: z.string(),
  mediaType: z.string(),
  year: z.number().int().nullable(),
  playedAt: z.string(),
  durationSeconds: z.number().int().nonnegative(),
  watchedStatus: z.number().min(0).max(1),
  player: z.string(),
});
export type RecentPlayItem = z.infer<typeof RecentPlayItemSchema>;

export const UserStatsResponseSchema = z.discriminatedUnion('configured', [
  z.object({
    configured: z.literal(false),
    reason: z.string(),
  }),
  z.object({
    configured: z.literal(true),
    username: z.string(),
    watchTime: z.array(WatchTimeBucketSchema),
    topPlayers: z.array(PlayerStatSchema),
    recentHistory: z.array(RecentPlayItemSchema),
    fetchedAt: z.string(),
  }),
]);
export type UserStatsResponse = z.infer<typeof UserStatsResponseSchema>;

export const WatchHistoryItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  mediaType: z.string(),
  date: z.string(),
  durationSeconds: z.number().int().nonnegative(),
  percentComplete: z.number().min(0).max(100),
});
export type WatchHistoryItem = z.infer<typeof WatchHistoryItemSchema>;

export const WatchHistoryResponseSchema = z.discriminatedUnion('configured', [
  z.object({
    configured: z.literal(false),
    reason: z.string(),
  }),
  z.object({
    configured: z.literal(true),
    items: z.array(WatchHistoryItemSchema),
    hasMore: z.boolean(),
  }),
]);
export type WatchHistoryResponse = z.infer<typeof WatchHistoryResponseSchema>;

// --- Unified Account, Concerts & TrackSeerr Issues ---

export const SeerrUserNotificationSettingsSchema = z.object({
  emailEnabled: z.boolean(),
  discordEnabled: z.boolean(),
  discordIds: z.string().nullable(),
  telegramEnabled: z.boolean(),
  webPushEnabled: z.boolean(),
  notificationTypes: z.record(z.string(), z.number()),
});
export type SeerrUserNotificationSettings = z.infer<typeof SeerrUserNotificationSettingsSchema>;

export const UpdateSeerrUserNotificationSettingsSchema = z.object({
  emailEnabled: z.boolean().optional(),
  discordEnabled: z.boolean().optional(),
  discordIds: z.string().max(500).nullable().optional(),
  telegramEnabled: z.boolean().optional(),
  webPushEnabled: z.boolean().optional(),
  notificationTypes: z.record(z.string(), z.number().int().nonnegative()).optional(),
});
export type UpdateSeerrUserNotificationSettings = z.infer<
  typeof UpdateSeerrUserNotificationSettingsSchema
>;

const SeerrDiscoverValueSchema = z.string().trim().min(1).max(100);
const SeerrDiscoverPatchValueSchema = z.string().trim().max(100);

export const SeerrDiscoverPrefsSchema = z.object({
  region: SeerrDiscoverValueSchema.nullable(),
  originalLanguage: SeerrDiscoverValueSchema.nullable(),
});
export type SeerrDiscoverPrefs = z.infer<typeof SeerrDiscoverPrefsSchema>;

export const UpdateSeerrDiscoverPrefsSchema = z
  .object({
    region: SeerrDiscoverPatchValueSchema.nullable().optional(),
    originalLanguage: SeerrDiscoverPatchValueSchema.nullable().optional(),
  })
  .strict();
export type UpdateSeerrDiscoverPrefs = z.infer<typeof UpdateSeerrDiscoverPrefsSchema>;

/** One usage window of a request quota; generic across Seerr, TrackSeerr and Home Lobby-local quotas. */
export const QuotaBucketSchema = z.object({
  limit: z.number().int().nonnegative().nullable(),
  days: z.number().int().nonnegative().nullable(),
  used: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative().nullable(),
  restricted: z.boolean(),
});
export type QuotaBucket = z.infer<typeof QuotaBucketSchema>;
/** @deprecated Use `QuotaBucket`. Kept only because the frontend still imports this name. */
export type SeerrQuotaBucket = QuotaBucket;

export const SeerrUserQuotaSummarySchema = z.object({
  seerrUserId: z.number().int().positive(),
  email: z.string().nullable(),
  requestCount: z.number().int().nonnegative(),
  movie: QuotaBucketSchema,
  tv: QuotaBucketSchema,
});
export type SeerrUserQuotaSummary = z.infer<typeof SeerrUserQuotaSummarySchema>;

export const TrackseerrQuotaSchema = z.object({
  tracks: z.number().int().nonnegative().nullable(),
  albums: z.number().int().nonnegative().nullable(),
  discographies: z.number().int().nonnegative().nullable(),
  windowDays: z.number().int().min(1),
  used: z.object({
    tracks: z.number().int().nonnegative(),
    albums: z.number().int().nonnegative(),
    discographies: z.number().int().nonnegative(),
  }),
});
export type TrackseerrQuota = z.infer<typeof TrackseerrQuotaSchema>;

export const TrackseerrAutoApproveSchema = z.object({
  tracks: z.boolean(),
  albums: z.boolean(),
  discographies: z.boolean(),
});
export type TrackseerrAutoApprove = z.infer<typeof TrackseerrAutoApproveSchema>;

export const FavoriteArtistSchema = z.object({
  name: z.string().min(1).max(200),
  deezerId: z.string().max(64),
  imageUrl: z.string().max(1000),
  rating: z.number().int().min(1).max(5),
});
export type FavoriteArtist = z.infer<typeof FavoriteArtistSchema>;

export const FavoriteArtistInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  deezerId: z.string().max(64).optional(),
  imageUrl: z
    .string()
    .max(1000)
    .refine((v) => v === '' || /^https:\/\//i.test(v), 'imageUrl must be empty or an https URL')
    .optional(),
  rating: z.number().int().min(1).max(5).optional(),
});
export type FavoriteArtistInput = z.infer<typeof FavoriteArtistInputSchema>;

export const FavoriteArtistsUpdateSchema = z.object({
  artists: z.array(FavoriteArtistInputSchema).min(1).max(50),
  shareRatings: z.boolean().optional(),
});
export type FavoriteArtistsUpdate = z.infer<typeof FavoriteArtistsUpdateSchema>;

export const RatingServerSchema = z.object({
  serverId: z.string(),
  name: z.string(),
  kind: z.string(),
  stars: z.boolean(),
});
export type RatingServer = z.infer<typeof RatingServerSchema>;

export const FavoriteArtistsResponseSchema = z.object({
  configured: z.boolean(),
  accountLinked: z.boolean(),
  artists: z.array(FavoriteArtistSchema),
  onboardingDone: z.boolean(),
  shareRatings: z.boolean(),
  ratingServers: z.array(RatingServerSchema),
});
export type FavoriteArtistsResponse = z.infer<typeof FavoriteArtistsResponseSchema>;

export const ArtistSuggestionSchema = z.object({
  name: z.string(),
  deezerId: z.string(),
  imageUrl: z.string(),
});
export type ArtistSuggestion = z.infer<typeof ArtistSuggestionSchema>;

export const ArtistSuggestionsResponseSchema = z.object({
  items: z.array(ArtistSuggestionSchema),
});
export type ArtistSuggestionsResponse = z.infer<typeof ArtistSuggestionsResponseSchema>;

export const FavoriteRatingStatusSchema = z.object({
  artistName: z.string(),
  serverId: z.string(),
  status: z.enum(['sent', 'not_on_server', 'no_account', 'failed']),
  detail: z.string(),
  rating: z.number().int(),
  updatedAt: z.string(),
});
export type FavoriteRatingStatus = z.infer<typeof FavoriteRatingStatusSchema>;

export const FavoriteRatingsResponseSchema = z.object({
  items: z.array(FavoriteRatingStatusSchema),
});
export type FavoriteRatingsResponse = z.infer<typeof FavoriteRatingsResponseSchema>;

export const TrackseerrScrobbleConfigSchema = z.object({
  scrobblingEnabled: z.boolean(),
  lastfmConnected: z.boolean(),
  lastfmUsername: z.string().nullable(),
  listenbrainzConnected: z.boolean(),
  listenbrainzUsername: z.string().nullable(),
});
export type TrackseerrScrobbleConfig = z.infer<typeof TrackseerrScrobbleConfigSchema>;

export const TrackseerrScrobbleConfigUpdateSchema = z.object({
  scrobblingEnabled: z.boolean().optional(),
  listenbrainzToken: z.string().trim().max(500).optional(),
  unlinkLastfm: z.boolean().optional(),
});
export type TrackseerrScrobbleConfigUpdate = z.infer<typeof TrackseerrScrobbleConfigUpdateSchema>;

export const TrackseerrListenSchema = z.object({
  id: z.string(),
  artist: z.string(),
  title: z.string(),
  album: z.string().nullable(),
  playedAt: z.string(),
  source: z.string(),
  lastfmStatus: z.string(),
  listenbrainzStatus: z.string(),
});
export type TrackseerrListen = z.infer<typeof TrackseerrListenSchema>;

export const TrackseerrListensResponseSchema = z.object({
  configured: z.boolean(),
  items: z.array(TrackseerrListenSchema),
  hasMore: z.boolean(),
});
export type TrackseerrListensResponse = z.infer<typeof TrackseerrListensResponseSchema>;

export const TrackseerrConcertLocationSchema = z.object({
  city: z.string().nullable(),
  region: z.string().nullable(),
  countryCode: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  radiusKm: z.number().nullable(),
  label: z.string().nullable(),
});
export type TrackseerrConcertLocation = z.infer<typeof TrackseerrConcertLocationSchema>;

export const UpdateTrackseerrConcertLocationSchema = z.object({
  city: z.string().trim().min(1).max(160),
  region: z.string().trim().max(160).nullable().optional(),
  countryCode: z.string().trim().max(16).nullable().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusKm: z.number().min(1).max(1000).optional(),
});
export type UpdateTrackseerrConcertLocation = z.infer<typeof UpdateTrackseerrConcertLocationSchema>;

export const TrackseerrPlaceSuggestionSchema = z.object({
  label: z.string(),
  city: z.string(),
  region: z.string().nullable(),
  countryCode: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
});
export type TrackseerrPlaceSuggestion = z.infer<typeof TrackseerrPlaceSuggestionSchema>;

export const TrackseerrNotificationInboxItemSchema = z.object({
  id: z.string(),
  event: z.string(),
  title: z.string(),
  message: z.string(),
  link: z.string().nullable(),
  createdAt: z.string(),
  readAt: z.string().nullable(),
});
export type TrackseerrNotificationInboxItem = z.infer<typeof TrackseerrNotificationInboxItemSchema>;

export const TrackseerrNotificationInboxResponseSchema = z.object({
  configured: z.boolean(),
  requiresUserAuth: z.boolean().optional(),
  items: z.array(TrackseerrNotificationInboxItemSchema),
  total: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
});
export type TrackseerrNotificationInboxResponse = z.infer<
  typeof TrackseerrNotificationInboxResponseSchema
>;

export const TrackseerrNotificationPrefItemSchema = z.object({
  event: z.string().min(1),
  inApp: z.boolean(),
  external: z.boolean(),
});
export type TrackseerrNotificationPrefItem = z.infer<typeof TrackseerrNotificationPrefItemSchema>;

export const TrackseerrNotificationChannelItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  enabled: z.boolean(),
  events: z.array(z.string()),
});
export type TrackseerrNotificationChannelItem = z.infer<
  typeof TrackseerrNotificationChannelItemSchema
>;

/**
 * Channel types TrackSeerr accepts for per-user channels (its ALLOWED_USER_CHANNEL_TYPES).
 * Each config is strict: unknown keys are rejected so nothing unvalidated reaches upstream.
 */
export const TRACKSEERR_USER_CHANNEL_TYPES = ['discord', 'telegram', 'pushover', 'webhook'] as const;
export type TrackseerrUserChannelType = (typeof TRACKSEERR_USER_CHANNEL_TYPES)[number];

const channelConfigText = (max: number) => z.string().trim().min(1).max(max);
const channelUrlText = z.string().trim().min(1).max(2048);

const DiscordChannelConfigSchema = z.object({ webhook_url: channelUrlText }).strict();
const WebhookChannelConfigSchema = z
  .object({
    webhook_url: channelUrlText,
    secret_header: channelConfigText(256).optional(),
    secret: channelConfigText(256).optional(),
  })
  .strict();
const TelegramChannelConfigSchema = z
  .object({
    bot_token: channelConfigText(256),
    chat_id: z.union([channelConfigText(64), z.number().int()]),
  })
  .strict();
const PushoverChannelConfigSchema = z
  .object({
    user_key: channelConfigText(128),
    app_token: channelConfigText(128).optional(),
    token: channelConfigText(128).optional(),
  })
  .strict()
  .refine((c) => c.app_token !== undefined || c.token !== undefined, {
    message: 'app_token is required',
  });

export const TrackseerrNotificationChannelConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('discord'), config: DiscordChannelConfigSchema }),
  z.object({ type: z.literal('webhook'), config: WebhookChannelConfigSchema }),
  z.object({ type: z.literal('telegram'), config: TelegramChannelConfigSchema }),
  z.object({ type: z.literal('pushover'), config: PushoverChannelConfigSchema }),
]);

const trackseerrChannelBase = {
  name: z.string().trim().min(1).max(100),
  events: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
};

export const CreateTrackseerrNotificationChannelSchema = z.discriminatedUnion('type', [
  z.object({
    ...trackseerrChannelBase,
    type: z.literal('discord'),
    config: DiscordChannelConfigSchema,
  }),
  z.object({
    ...trackseerrChannelBase,
    type: z.literal('webhook'),
    config: WebhookChannelConfigSchema,
  }),
  z.object({
    ...trackseerrChannelBase,
    type: z.literal('telegram'),
    config: TelegramChannelConfigSchema,
  }),
  z.object({
    ...trackseerrChannelBase,
    type: z.literal('pushover'),
    config: PushoverChannelConfigSchema,
  }),
]);
export type CreateTrackseerrNotificationChannel = z.infer<
  typeof CreateTrackseerrNotificationChannelSchema
>;

export const TestTrackseerrNotificationChannelSchema = TrackseerrNotificationChannelConfigSchema;
export type TestTrackseerrNotificationChannel = z.infer<
  typeof TestTrackseerrNotificationChannelSchema
>;

export const TrackseerrConcertShowSchema = z.object({
  id: z.string(),
  name: z.string(),
  artistName: z.string().nullable(),
  localDate: z.string().nullable(),
  startsAt: z.string().nullable(),
  venueName: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  countryCode: z.string().nullable(),
  distanceKm: z.number().nullable(),
  ticketUrl: HttpUrlSchema.nullable(),
  imageUrl: z.string().nullable(),
  saved: z.boolean(),
});
export type TrackseerrConcertShow = z.infer<typeof TrackseerrConcertShowSchema>;

export const TrackseerrConcertsResponseSchema = z.object({
  configured: z.boolean(),
  items: z.array(TrackseerrConcertShowSchema),
  locationConfigured: z.boolean().optional(),
});
export type TrackseerrConcertsResponse = z.infer<typeof TrackseerrConcertsResponseSchema>;

export const TrackseerrStoreLinkSchema = z.object({
  store: z.string(),
  label: z.string(),
  url: z
    .string()
    .trim()
    .url()
    .refine(
      (value) => {
        try {
          return new URL(value).protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'URL must use https' },
    ),
  kind: z.enum(['direct', 'search']),
  /** True when the link plays the music (a streaming service) rather than buying it. */
  listen: z.boolean().default(false),
});
export type TrackseerrStoreLink = z.infer<typeof TrackseerrStoreLinkSchema>;

export const TrackseerrStoreLinksResponseSchema = z.object({
  links: z.array(TrackseerrStoreLinkSchema),
});
export type TrackseerrStoreLinksResponse = z.infer<typeof TrackseerrStoreLinksResponseSchema>;

export const TrackseerrIssueTypeSchema = z.enum([
  'audio_quality',
  'corrupted_file',
  'wrong_release',
  'missing_tracks',
  'incorrect_tags',
  'request_stuck',
  'playlist_match',
  'other',
]);
export type TrackseerrIssueType = z.infer<typeof TrackseerrIssueTypeSchema>;

export const TrackseerrIssueItemSchema = z.object({
  id: z.string(),
  issueType: z.string(),
  status: z.string(),
  title: z.string(),
  message: z.string(),
  artistName: z.string().nullable(),
  albumTitle: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
  commentCount: z.number().int().nonnegative().default(0),
  unread: z.boolean().default(false),
  lastActivityAt: z.string().nullable().default(null),
  reporterName: z.string().nullable().default(null),
  itemType: z.enum(['album', 'track']).nullable().default(null),
  discoveryId: z.string().nullable().default(null),
  requestId: z.string().nullable().default(null),
});
export type TrackseerrIssueItem = z.infer<typeof TrackseerrIssueItemSchema>;

export const TrackseerrIssuesResponseSchema = z.object({
  configured: z.boolean(),
  items: z.array(TrackseerrIssueItemSchema),
});
export type TrackseerrIssuesResponse = z.infer<typeof TrackseerrIssuesResponseSchema>;

export const CreateTrackseerrIssueSchema = z
  .object({
    issueType: TrackseerrIssueTypeSchema,
    message: z.string().trim().min(3).max(2000),
    mediaTitle: z.string().trim().min(1).max(300),
    artist: z.string().trim().min(1).max(300),
    requestId: z.string().trim().min(1).max(200).optional(),
    discoveryId: z.string().trim().min(1).max(200).optional(),
    itemType: z.enum(['album', 'track']).optional(),
  })
  .refine((v) => (v.discoveryId === undefined) === (v.itemType === undefined), {
    message: 'discoveryId and itemType go together',
  });
export type CreateTrackseerrIssue = z.infer<typeof CreateTrackseerrIssueSchema>;

export const IssueCommentSchema = z.object({
  id: z.string().min(1),
  body: z.string(),
  authorName: z.string().nullable(),
  isStaff: z.boolean(),
  mine: z.boolean(),
  createdAt: z.string(),
});
export type IssueComment = z.infer<typeof IssueCommentSchema>;

export const IssueThreadResponseSchema = z.object({
  issueId: z.string().min(1),
  status: z.string(),
  comments: z.array(IssueCommentSchema),
  canReopen: z.boolean(),
  canClose: z.boolean(),
});
export type IssueThreadResponse = z.infer<typeof IssueThreadResponseSchema>;

export const AddIssueCommentRequestSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type AddIssueCommentRequest = z.infer<typeof AddIssueCommentRequestSchema>;

export const UpdateIssueStatusRequestSchema = z.object({
  status: z.enum(['open', 'resolved']),
});
export type UpdateIssueStatusRequest = z.infer<typeof UpdateIssueStatusRequestSchema>;

const IssueSlugSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export const IssueTargetSchema = z.object({
  kind: IssueSlugSchema,
  id: z.string().trim().min(1).max(200),
  /** Item inside the target to highlight (e.g. the reported track when the target is its album). */
  focusId: z.string().trim().min(1).max(200).optional(),
});
export type IssueTarget = z.infer<typeof IssueTargetSchema>;

export const IssueSummaryStatusSchema = z.enum(['open', 'resolved']);
export type IssueSummaryStatus = z.infer<typeof IssueSummaryStatusSchema>;

/** One issue from any provider, in the provider-neutral shape the issues list renders. */
export const IssueSummarySchema = z.object({
  provider: IssueSlugSchema,
  /** Provider-local id; opaque to clients. Empty only when an upstream accepted a create without returning one. */
  id: z.string(),
  /** Title of the item the issue is about. */
  title: z.string(),
  issueType: z.string(),
  status: IssueSummaryStatusSchema,
  message: z.string(),
  reportedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
  commentCount: z.number().int().nonnegative().nullable(),
  unread: z.boolean().nullable(),
  target: IssueTargetSchema.nullable(),
  /** Secondary label for the item (author, artist). */
  subtitle: z.string().nullable().optional(),
  /** Staff note attached to the issue, where the source has one. */
  adminNote: z.string().nullable().optional(),
  /** Poster/cover thumbnail URL for the item, where the source has one. */
  posterUrl: z.string().nullable().optional(),
});
export type IssueSummary = z.infer<typeof IssueSummarySchema>;

export const IssueProviderCapabilitiesSchema = z.object({
  create: z.boolean(),
  threads: z.boolean(),
  comment: z.boolean(),
  setStatus: z.boolean(),
  unread: z.boolean(),
});
export type IssueProviderCapabilities = z.infer<typeof IssueProviderCapabilitiesSchema>;

/** An extra input a provider accepts on create (e.g. a TV season), rendered generically by the report modal. */
export const IssueDetailFieldSchema = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/),
  label: z.string().min(1),
  type: z.enum(['number', 'text', 'season', 'episode']),
  /** Target kinds the field applies to; omitted means all. */
  appliesTo: z.array(z.string()).optional(),
  /** Key of the field this input depends on (e.g. an episode picker depends on the season field). */
  dependsOn: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/).optional(),
  min: z.number().int().optional(),
});
export type IssueDetailField = z.infer<typeof IssueDetailFieldSchema>;

export const IssueProviderInfoSchema = z.object({
  id: IssueSlugSchema,
  label: z.string().min(1),
  domain: IssueSlugSchema,
  /** Optional per-target-kind domain mapping for multi-kind providers; omitted by single-domain providers. */
  kindDomains: z.record(IssueSlugSchema, IssueSlugSchema).optional(),
  capabilities: IssueProviderCapabilitiesSchema,
  issueTypes: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })),
  detailFields: z.array(IssueDetailFieldSchema).default([]),
  /** Longest message the provider accepts on create. */
  maxMessageLength: z.number().int().positive(),
});
export type IssueProviderInfo = z.infer<typeof IssueProviderInfoSchema>;

export const IssueListResponseSchema = z.object({
  items: z.array(IssueSummarySchema),
  providers: z.array(IssueProviderInfoSchema),
});
export type IssueListResponse = z.infer<typeof IssueListResponseSchema>;

/** One path segment of a cover route: letters, digits, `_-:~` or a %XX escape that is not a dot or slash. */
const COVER_SEGMENT = String.raw`(?:[A-Za-z0-9_\-:~]|%(?![2][EeFf])[0-9A-Fa-f]{2})+`;
/** A query-string value (percent-encoded); query values are not path-normalised, so %2F/%2E are fine here. */
const COVER_QUERY_VALUE = String.raw`(?:[A-Za-z0-9_\-~.]|%[0-9A-Fa-f]{2})+`;
/** The only same-origin cover routes an issue may point at. */
export const ISSUE_POSTER_PATH_RE = new RegExp(
  [
    String.raw`^/api/books/${COVER_SEGMENT}/cover(?:\?size=[a-z]+)?$`,
    String.raw`^/api/audiobooks/${COVER_SEGMENT}/cover$`,
    String.raw`^/api/comics/${COVER_SEGMENT}/${COVER_SEGMENT}/cover$`,
    String.raw`^/api/podcasts/${COVER_SEGMENT}/${COVER_SEGMENT}/cover$`,
    String.raw`^/api/music-library/${COVER_SEGMENT}/cover/${COVER_SEGMENT}$`,
    String.raw`^/api/requests/books/cover\?path=${COVER_QUERY_VALUE}$`,
    String.raw`^/api/requests/music/cover\?path=${COVER_QUERY_VALUE}$`,
  ].join('|'),
);
/** True for a same-origin cover route issues may store (see ISSUE_POSTER_PATH_RE). */
export function isIssuePosterPath(value: string): boolean {
  return value.length <= 500 && !value.includes('..') && ISSUE_POSTER_PATH_RE.test(value);
}
/** True for a poster an issue row may render: an allowed cover route or a TMDB image. */
export function isRenderableIssuePoster(value: string): boolean {
  return isIssuePosterPath(value) || /^https:\/\/image\.tmdb\.org\/t\/p\/[A-Za-z0-9_(),]+\/[A-Za-z0-9_\-]+\.(?:jpg|jpeg|png|webp)$/.test(value);
}
export const IssuePosterPathSchema = z.string().max(500).refine(isIssuePosterPath, { message: 'Invalid posterUrl' });

export const CreateIssueRequestSchema = z.object({
  target: z.object({
    kind: IssueSlugSchema,
    id: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(300).optional(),
    /** Secondary label for the target (artist, author); providers that need one read it. */
    subtitle: z.string().trim().min(1).max(300).optional(),
    /** Same-origin cover route the reporter saw (see ISSUE_POSTER_PATH_RE); sources that store issues keep it. */
    posterUrl: IssuePosterPathSchema.optional(),
    /** The item this target belongs to (e.g. a track's album); Home Lobby keeps it so the issue can open it. */
    parent: z.object({ kind: IssueSlugSchema, id: z.string().trim().min(1).max(200) }).optional(),
  }),
  issueType: z.string().trim().min(1).max(60),
  message: z.string().trim().min(1).max(2000),
  /** Provider-declared extra fields (see `IssueProviderInfo.detailFields`); unknown keys are rejected by the provider. */
  details: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/),
      z.union([z.string().max(200), z.number().int()]),
    )
    .refine((d) => Object.keys(d).length <= 10, { message: 'Too many detail fields' })
    .optional(),
});
export type CreateIssueRequest = z.infer<typeof CreateIssueRequestSchema>;

export const LocalMediaIssueDomainSchema = z.enum([
  'book',
  'audiobook',
  'comic',
  'podcast',
  'music_library_item',
]);
export type LocalMediaIssueDomain = z.infer<typeof LocalMediaIssueDomainSchema>;

export const LocalMediaIssueTypeSchema = z.enum([
  'corrupt_file',
  'wrong_book',
  'missing_chapters',
  'audio_quality',
  'metadata',
  'other',
]);
export type LocalMediaIssueType = z.infer<typeof LocalMediaIssueTypeSchema>;

export const LocalMediaIssueStatusSchema = z.enum(['open', 'resolved']);
export type LocalMediaIssueStatus = z.infer<typeof LocalMediaIssueStatusSchema>;

export const LocalMediaIssueRecordSchema = z.object({
  id: z.number().int().positive(),
  userId: z.number().int().positive(),
  username: z.string(),
  domain: LocalMediaIssueDomainSchema,
  mediaId: z.string().nullable(),
  title: z.string().min(1),
  author: z.string().nullable(),
  issueType: LocalMediaIssueTypeSchema,
  message: z.string().min(1),
  status: LocalMediaIssueStatusSchema,
  adminNote: z.string().nullable(),
  posterUrl: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LocalMediaIssueRecord = z.infer<typeof LocalMediaIssueRecordSchema>;

export const CreateLocalMediaIssueRequestSchema = z.object({
  domain: LocalMediaIssueDomainSchema,
  mediaId: z.string().trim().max(200).nullable().optional().default(null),
  title: z.string().trim().min(1).max(300),
  author: z.string().trim().max(200).nullable().optional().default(null),
  posterUrl: IssuePosterPathSchema.nullable().optional(),
  issueType: LocalMediaIssueTypeSchema,
  message: z.string().trim().min(3).max(2000),
});
export type CreateLocalMediaIssueRequest = z.infer<typeof CreateLocalMediaIssueRequestSchema>;

export const UpdateLocalMediaIssueRequestSchema = z.object({
  status: LocalMediaIssueStatusSchema,
  adminNote: z.string().trim().max(1000).nullable().optional(),
});
export type UpdateLocalMediaIssueRequest = z.infer<typeof UpdateLocalMediaIssueRequestSchema>;

export const LocalMediaIssuesResponseSchema = z.object({
  issues: z.array(LocalMediaIssueRecordSchema),
});
export type LocalMediaIssuesResponse = z.infer<typeof LocalMediaIssuesResponseSchema>;

/** One integration's quota buckets, native (upstream-owned) or local (Home Lobby-enforced). */
export const QuotaGroupSchema = z.object({
  integration: z.string().min(1),
  label: z.string().min(1),
  source: z.enum(['native', 'local']),
  /** Icon for the group's heading; the client falls back to a generic gauge. */
  icon: ServiceIconSchema.optional(),
  buckets: z.array(
    z.object({
      kind: z.string().min(1),
      label: z.string().min(1),
      bucket: QuotaBucketSchema,
      note: z.string().min(1).optional(),
    }),
  ),
});
export type QuotaGroup = z.infer<typeof QuotaGroupSchema>;

/** What Seerr contributes to the account summary (`integrations.seerr`). */
export const SeerrAccountDataSchema = z.object({
  quota: SeerrUserQuotaSummarySchema.nullable(),
  notifications: SeerrUserNotificationSettingsSchema.nullable(),
});
export type SeerrAccountData = z.infer<typeof SeerrAccountDataSchema>;

/** What TrackSeerr contributes to the account summary (`integrations.trackseerr`). */
export const TrackseerrAccountDataSchema = z.object({
  requiresUserAuth: z.boolean(),
  accountLinked: z.boolean(),
  username: z.string().nullable(),
  role: z.string().nullable(),
  quota: TrackseerrQuotaSchema.nullable(),
  autoApprove: TrackseerrAutoApproveSchema.nullable(),
  scrobbles: TrackseerrScrobbleConfigSchema.nullable(),
  location: TrackseerrConcertLocationSchema.nullable(),
});
export type TrackseerrAccountData = z.infer<typeof TrackseerrAccountDataSchema>;

export const AccountSummaryResponseSchema = z.object({
  user: z.object({
    id: z.number().int().positive(),
    plexId: z.string().min(1).nullable(),
    username: z.string().min(1),
    email: z.string().nullable(),
    thumb: z.string().nullable(),
    role: UserRoleSchema,
  }),
  /** Native groups first, then local groups. */
  quotas: z.array(QuotaGroupSchema).default([]),
  /**
   * Each configured, visible integration's own account data, keyed by its slug. An absent slug
   * means the integration is not configured (or is switched off). The payload shape belongs to
   * the integration; its panel parses it with its own schema.
   */
  integrations: z.record(z.string().min(1), z.unknown()).default({}),
});
export type AccountSummaryResponse = z.infer<typeof AccountSummaryResponseSchema>;

// --- Unified Discover Layout & Recently Requested Feed ---

export const DiscoverLayoutRowPrefSchema = z.object({
  key: z.string().trim().min(1).max(64),
  hidden: z.boolean(),
});
export type DiscoverLayoutRowPref = z.infer<typeof DiscoverLayoutRowPrefSchema>;

export const DiscoverLayoutResponseSchema = z.object({
  rows: z.array(DiscoverLayoutRowPrefSchema),
});
export type DiscoverLayoutResponse = z.infer<typeof DiscoverLayoutResponseSchema>;

export const UpdateDiscoverLayoutRequestSchema = z.object({
  rows: z.array(DiscoverLayoutRowPrefSchema).max(200),
});
export type UpdateDiscoverLayoutRequest = z.infer<typeof UpdateDiscoverLayoutRequestSchema>;

export const UiDensitySchema = z.enum(['comfortable', 'compact']);
export type UiDensity = z.infer<typeof UiDensitySchema>;
export const NotificationSourceSlugSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
/** An Apprise tag an admin exposes. Letters, digits, `_` and `-` only, so a tag can never carry separators. */
export const AppriseTagSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
export type AppriseTag = z.infer<typeof AppriseTagSchema>;
export const UserPreferencesSchema = z.object({
  density: UiDensitySchema,
  hiddenServices: z.array(z.string().trim().min(1).max(100)).max(100),
  /** Per-source email opt-in/out; a missing key means the source's own default. */
  notificationEmail: z
    .record(NotificationSourceSlugSchema, z.boolean())
    .refine((v) => Object.keys(v).length <= 50, { message: 'Too many notification sources' })
    .default({}),
  /** Per-source personal-webhook opt-in; a missing key means off. */
  notificationWebhook: z
    .record(NotificationSourceSlugSchema, z.boolean())
    .refine((v) => Object.keys(v).length <= 50, { message: 'Too many notification sources' })
    .default({}),
  /** Per-source Apprise opt-in; a missing key means off. */
  notificationApprise: z
    .record(NotificationSourceSlugSchema, z.boolean())
    .refine((v) => Object.keys(v).length <= 50, { message: 'Too many notification sources' })
    .default({}),
  /** The admin-exposed Apprise tags this user routes to. Written only through the Apprise settings route. */
  appriseTags: z.array(AppriseTagSchema).max(50).default([]),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;
// Zod 4 applies `.default()` inside `.partial()`, so unset keys must be re-declared without defaults.
const NotificationOptInMapSchema = z
  .record(NotificationSourceSlugSchema, z.boolean())
  .refine((v) => Object.keys(v).length <= 50, { message: 'Too many notification sources' });
export const UpdateUserPreferencesRequestSchema = UserPreferencesSchema.omit({ appriseTags: true })
  .partial()
  .extend({
    notificationEmail: NotificationOptInMapSchema.optional(),
    notificationWebhook: NotificationOptInMapSchema.optional(),
    notificationApprise: NotificationOptInMapSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UpdateUserPreferencesRequest = z.infer<typeof UpdateUserPreferencesRequestSchema>;
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  density: 'comfortable',
  hiddenServices: [],
  notificationEmail: {},
  notificationWebhook: {},
  notificationApprise: {},
  appriseTags: [],
};

export const AppriseTagOptionSchema = z.object({
  tag: AppriseTagSchema,
  /** Only administrators see and can pick admin-only tags. */
  adminOnly: z.boolean(),
});
export type AppriseTagOption = z.infer<typeof AppriseTagOptionSchema>;

export const AppriseSettingsResponseSchema = z.object({
  /** False when Apprise is not configured on this server; the page then shows nothing. */
  available: z.boolean(),
  /** The tags this user may pick, never any address or URL. */
  tags: z.array(AppriseTagOptionSchema),
  selected: z.array(AppriseTagSchema),
});
export type AppriseSettingsResponse = z.infer<typeof AppriseSettingsResponseSchema>;

export const UpdateAppriseTagsRequestSchema = z.object({
  tags: z.array(AppriseTagSchema).max(50),
});
export type UpdateAppriseTagsRequest = z.infer<typeof UpdateAppriseTagsRequestSchema>;

// --- Home Lobby-owned notifications (integrations without native notifications) ---

export const LocalNotificationItemSchema = z.object({
  id: z.number().int().positive(),
  source: z.string(),
  sourceLabel: z.string(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
  createdAt: z.string(),
  readAt: z.string().nullable(),
});
export type LocalNotificationItem = z.infer<typeof LocalNotificationItemSchema>;

export const LocalNotificationInboxQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.coerce.number().int().positive().optional(),
});
export type LocalNotificationInboxQuery = z.infer<typeof LocalNotificationInboxQuerySchema>;

export const LocalNotificationInboxResponseSchema = z.object({
  items: z.array(LocalNotificationItemSchema),
  unread: z.number().int().nonnegative(),
  /** Pass the last item's id as `before` to fetch the next page. */
  hasMore: z.boolean(),
});
export type LocalNotificationInboxResponse = z.infer<typeof LocalNotificationInboxResponseSchema>;

export const LocalNotificationUnreadCountResponseSchema = z.object({
  unread: z.number().int().nonnegative(),
});
export type LocalNotificationUnreadCountResponse = z.infer<
  typeof LocalNotificationUnreadCountResponseSchema
>;

export const LocalNotificationReadResponseSchema = z.object({
  updated: z.number().int().nonnegative(),
});
export type LocalNotificationReadResponse = z.infer<typeof LocalNotificationReadResponseSchema>;

export const LocalNotificationSourceItemSchema = z.object({
  source: z.string(),
  label: z.string(),
  emailDefault: z.boolean(),
  /** The user's effective email setting (their override, else the source default). */
  emailEnabled: z.boolean(),
  /** The user's effective setting per delivery channel id (see `channels` on the response). */
  channels: z.record(z.string(), z.boolean()).optional(),
});
export type LocalNotificationSourceItem = z.infer<typeof LocalNotificationSourceItemSchema>;

/** Preference field that stores a channel's per-source toggles. */
export const NotificationChannelPrefKeySchema = z.enum([
  'notificationEmail',
  'notificationWebhook',
  'notificationApprise',
]);
export type NotificationChannelPrefKey = z.infer<typeof NotificationChannelPrefKeySchema>;

export const LocalNotificationChannelItemSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  label: z.string(),
  /** False when the channel cannot deliver right now, so its toggles can be disabled. */
  available: z.boolean(),
  prefKey: NotificationChannelPrefKeySchema,
});
export type LocalNotificationChannelItem = z.infer<typeof LocalNotificationChannelItemSchema>;

export const LocalNotificationSourcesResponseSchema = z.object({
  /** False when SMTP is not configured, so toggles can be disabled in the UI. */
  emailAvailable: z.boolean(),
  /** False when personal webhooks are switched off on this server. */
  webhookAvailable: z.boolean().default(false),
  /** One toggle column per channel. */
  channels: z.array(LocalNotificationChannelItemSchema).default([]),
  sources: z.array(LocalNotificationSourceItemSchema),
});
export type LocalNotificationSourcesResponse = z.infer<
  typeof LocalNotificationSourcesResponseSchema
>;

/** Domain slug contributed by a request source; new integrations may add their own. */
export const RecentRequestDomainSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
export type RecentRequestDomain = z.infer<typeof RecentRequestDomainSchema>;

/** The built-in request domains. */
export const REQUEST_DOMAINS = { media: 'media', music: 'music', books: 'books' } as const;

/** Media type slug; the built-in values are listed in REQUEST_MEDIA_TYPES. */
export const RecentRequestMediaTypeSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
export const REQUEST_MEDIA_TYPES = [
  'movie',
  'tv',
  'album',
  'artist',
  'track',
  'book',
  'audiobook',
] as const;
export type RecentRequestMediaType = z.infer<typeof RecentRequestMediaTypeSchema>;

export const RecentRequestStatusSchema = RequestStatusSchema;
export type RecentRequestStatus = RequestStatus;

export const RecentRequestGroupSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.string().min(1).max(40),
  label: z.string().max(300).nullable(),
  count: z.number().int().min(2),
  availableCount: z.number().int().nonnegative(),
});
export type RecentRequestGroup = z.infer<typeof RecentRequestGroupSchema>;

export const RecentRequestBookSchema = z.object({
  requestId: z.number().int().positive(),
  kind: BookRequestKindSchema,
  authors: z.array(z.string()),
  publishYear: z.number().int().nullable(),
  isbn: z.string().nullable(),
});
export type RecentRequestBook = z.infer<typeof RecentRequestBookSchema>;

export const RecentRequestItemSchema = z.object({
  id: z.string().min(1),
  /** Id of the request source (registry id) that produced the item; keys its detail resolver. */
  sourceId: z.string().min(1),
  domain: RecentRequestDomainSchema,
  mediaType: RecentRequestMediaTypeSchema,
  externalId: z.string().nullable(),
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  imageUrl: z.string().nullable(),
  status: RecentRequestStatusSchema,
  requestedBy: z.string().nullable(),
  requestedByViewer: z.boolean().optional(),
  canCancel: z.boolean().default(false),
  cancelRemovesRecordOnly: z.boolean().default(false),
  createdAt: z.string(),
  group: RecentRequestGroupSchema.nullable().default(null),
  book: RecentRequestBookSchema.nullable().default(null),
});
export type RecentRequestItem = z.infer<typeof RecentRequestItemSchema>;

export const RecentRequestsQuerySchema = z.object({
  domain: RecentRequestDomainSchema.optional(),
  mediaType: RecentRequestMediaTypeSchema.optional(),
});
export type RecentRequestsQuery = z.infer<typeof RecentRequestsQuerySchema>;

export const RecentRequestsResponseSchema = z.object({
  items: z.array(RecentRequestItemSchema),
});
export type RecentRequestsResponse = z.infer<typeof RecentRequestsResponseSchema>;

// --- Audiobookshelf (Read-Only Audiobook Library) ---

export const AudiobookSortSchema = z.enum(['newest', 'title', 'author']);
export type AudiobookSort = z.infer<typeof AudiobookSortSchema>;

export const AudiobookItemSchema = z.object({
  id: z.string().min(1),
  libraryId: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  authors: z.array(z.string()),
  narrators: z.array(z.string()),
  seriesName: z.string().nullable(),
  publishedYear: z.string().nullable(),
  description: z.string().nullable(),
  genres: z.array(z.string()),
  durationSeconds: z.number().nullable(),
  numChapters: z.number().int().nullable(),
  addedAt: z.string().nullable(),
  coverUrl: z.string().min(1),
  downloadUrl: z.string().min(1),
  hasEbook: z.boolean().optional(),
  libraryMatches: z.array(LibraryFormatMatchSchema).optional(),
});
export type AudiobookItem = z.infer<typeof AudiobookItemSchema>;

// A future library format adds one union member here plus one registered item resolver.
export const LibraryItemResponseSchema = z.discriminatedUnion('format', [
  z.object({ format: z.literal('ebook'), sourceId: z.string().min(1), item: BookItemSchema }),
  z.object({ format: z.literal('audiobook'), sourceId: z.string().min(1), item: AudiobookItemSchema }),
  z.object({ format: z.literal('comic'), sourceId: z.string().min(1), item: ComicItemSchema }),
]);
export type LibraryItemResponse = z.infer<typeof LibraryItemResponseSchema>;

export const AudiobooksResponseSchema = z.object({
  configured: z.boolean(),
  items: z.array(AudiobookItemSchema),
  total: z.number().int().nonnegative(),
});
export type AudiobooksResponse = z.infer<typeof AudiobooksResponseSchema>;

export const AudiobookCollectionKindSchema = z.enum(['collection', 'series']);
export type AudiobookCollectionKind = z.infer<typeof AudiobookCollectionKindSchema>;

export const AudiobookCollectionSchema = z.object({
  id: z.string().min(1),
  kind: AudiobookCollectionKindSchema,
  name: z.string().min(1),
  description: z.string().nullable(),
  itemCount: z.number().int().nonnegative(),
  items: z.array(AudiobookItemSchema),
});
export type AudiobookCollection = z.infer<typeof AudiobookCollectionSchema>;

export const AudiobookCollectionsResponseSchema = z.object({
  configured: z.boolean(),
  collections: z.array(AudiobookCollectionSchema),
  series: z.array(AudiobookCollectionSchema),
});
export type AudiobookCollectionsResponse = z.infer<typeof AudiobookCollectionsResponseSchema>;

// --- Personal outbound webhooks (allowlisted public hosts only) ---

export const WEBHOOK_FORMATS = ['discord', 'slack', 'ntfy', 'json'] as const;
export const WebhookFormatSchema = z.enum(WEBHOOK_FORMATS);
export type WebhookFormat = z.infer<typeof WebhookFormatSchema>;
export const MAX_WEBHOOKS_PER_USER = 3;

export const CreateUserWebhookRequestSchema = z.object({
  label: z.string().trim().min(1).max(60),
  format: WebhookFormatSchema,
  url: z.string().trim().min(1).max(2048),
});
export type CreateUserWebhookRequest = z.infer<typeof CreateUserWebhookRequestSchema>;

/** The URL is a secret: only the host and a masked path are ever returned. */
export const UserWebhookItemSchema = z.object({
  id: z.number().int().positive(),
  label: z.string(),
  format: WebhookFormatSchema,
  target: z.string(),
  lastStatus: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  disabled: z.boolean(),
  createdAt: z.string(),
});
export type UserWebhookItem = z.infer<typeof UserWebhookItemSchema>;

export const UserWebhooksResponseSchema = z.object({
  available: z.boolean(),
  max: z.number().int().positive(),
  allowedHosts: z.array(z.string()),
  webhooks: z.array(UserWebhookItemSchema),
});
export type UserWebhooksResponse = z.infer<typeof UserWebhooksResponseSchema>;

export const UserWebhookTestResponseSchema = z.object({
  ok: z.boolean(),
  status: z.string(),
});
export type UserWebhookTestResponse = z.infer<typeof UserWebhookTestResponseSchema>;

// --- Onboarding templates (admin-toggled, per-user dismissible cards) ---
export const ONBOARDING_TITLE_MAX = 80;
export const ONBOARDING_BODY_MAX = 600;

export const OnboardingTemplateIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/);

/** e.g. 'discover', 'discover:music', 'music', 'books', 'requests', 'services'. */
export const OnboardingPlacementSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/);
export type OnboardingPlacement = z.infer<typeof OnboardingPlacementSchema>;

export const ONBOARDING_PLACEMENTS_MAX = 4;

export const ONBOARDING_PLACEMENTS: readonly OnboardingPlacement[] = [
  'discover',
  'discover:movies',
  'discover:tv',
  'discover:music',
  'discover:books',
  'music',
  'music-library',
  'books',
  'audiobooks',
  'podcasts',
  'comics',
  'requests',
  'services',
  'profile',
  'notifications',
] as const;

export const OnboardingActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('flow'), flow: z.string().min(1).max(80) }),
  z.object({ type: z.literal('route'), route: z.string().min(3).max(200).startsWith('#/') }),
  z.object({ type: z.literal('guide'), guide: z.string().min(1).max(80) }),
  z.object({ type: z.literal('link'), url: z.string().url().max(500).startsWith('https://') }),
]);
export type OnboardingAction = z.infer<typeof OnboardingActionSchema>;

export const OnboardingExtraLinkSchema = z.object({
  label: z.string().trim().min(1).max(60),
  url: z.string().trim().min(1).max(500),
});
export type OnboardingExtraLink = z.infer<typeof OnboardingExtraLinkSchema>;

export const OnboardingCardSchema = z.object({
  id: OnboardingTemplateIdSchema,
  serviceSlug: z.string().min(1).max(80),
  placement: OnboardingPlacementSchema,
  title: z.string().min(1).max(ONBOARDING_TITLE_MAX),
  /** Limited markdown: paragraphs, **bold**, *italic*, "- " lists, [text](url). */
  body: z.string().min(1).max(ONBOARDING_BODY_MAX),
  actionLabel: z.string().min(1).max(60),
  action: OnboardingActionSchema,
  extraLinks: z.array(OnboardingExtraLinkSchema).max(6).optional(),
  dismissible: z.boolean(),
});
export type OnboardingCard = z.infer<typeof OnboardingCardSchema>;

export const OnboardingCardsResponseSchema = z.object({
  cards: z.array(OnboardingCardSchema),
});
export type OnboardingCardsResponse = z.infer<typeof OnboardingCardsResponseSchema>;

export const OnboardingAdminTemplateSchema = z.object({
  id: OnboardingTemplateIdSchema,
  placements: z.array(OnboardingPlacementSchema).min(1),
  defaultPlacements: z.array(OnboardingPlacementSchema).min(1).optional(),
  placementsOverridden: z.boolean().optional(),
  title: z.string(),
  defaultTitle: z.string(),
  body: z.string(),
  defaultBody: z.string(),
  enabled: z.boolean(),
  enabledByDefault: z.boolean(),
  titleOverridden: z.boolean(),
  bodyOverridden: z.boolean(),
  actionLabel: z.string(),
  defaultActionLabel: z.string(),
  action: OnboardingActionSchema,
  defaultAction: OnboardingActionSchema,
  actionOverridden: z.boolean(),
  extraLinks: z.array(OnboardingExtraLinkSchema),
  defaultExtraLinks: z.array(OnboardingExtraLinkSchema),
  extraLinksOverridden: z.boolean(),
  custom: z.boolean(),
  /** False when the owning service is not configured; still listed for admins. */
  applicable: z.boolean(),
});
export type OnboardingAdminTemplate = z.infer<typeof OnboardingAdminTemplateSchema>;

export const OnboardingAdminResponseSchema = z.object({
  services: z.array(
    z.object({
      serviceSlug: z.string(),
      templates: z.array(OnboardingAdminTemplateSchema),
    }),
  ),
});
export type OnboardingAdminResponse = z.infer<typeof OnboardingAdminResponseSchema>;

/** null resets to the built-in default. */
export const OnboardingTemplateUpdateSchema = z
  .object({
    enabled: z.boolean().nullable().optional(),
    title: z.string().trim().min(1).max(ONBOARDING_TITLE_MAX).nullable().optional(),
    body: z.string().trim().min(1).max(ONBOARDING_BODY_MAX).nullable().optional(),
    actionLabel: z.string().trim().min(1).max(60).nullable().optional(),
    action: OnboardingActionSchema.nullable().optional(),
    extraLinks: z.array(OnboardingExtraLinkSchema).max(6).nullable().optional(),
    placements: z.array(OnboardingPlacementSchema).min(1).max(ONBOARDING_PLACEMENTS_MAX).nullable().optional(),
  })
  .strict();
export type OnboardingTemplateUpdate = z.infer<typeof OnboardingTemplateUpdateSchema>;

export const OnboardingBulkUpdateSchema = z
  .object({
    templateIds: z.array(OnboardingTemplateIdSchema).min(1).max(200),
    enabled: z.boolean().optional(),
    addPlacements: z.array(OnboardingPlacementSchema).max(8).optional(),
    removePlacements: z.array(OnboardingPlacementSchema).max(8).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.enabled !== undefined ||
      (data.addPlacements !== undefined && data.addPlacements.length > 0) ||
      (data.removePlacements !== undefined && data.removePlacements.length > 0),
    { message: 'At least one change is required' },
  );
export type OnboardingBulkUpdate = z.infer<typeof OnboardingBulkUpdateSchema>;

export const OnboardingCreateSchema = z
  .object({
    id: OnboardingTemplateIdSchema,
    serviceSlug: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-]*$/),
    placements: z.array(OnboardingPlacementSchema).min(1).max(ONBOARDING_PLACEMENTS_MAX),
    title: z.string().trim().min(1).max(ONBOARDING_TITLE_MAX),
    body: z.string().trim().min(1).max(ONBOARDING_BODY_MAX),
    actionLabel: z.string().trim().min(1).max(60),
    action: OnboardingActionSchema,
    extraLinks: z.array(OnboardingExtraLinkSchema).max(6).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
export type OnboardingCreate = z.infer<typeof OnboardingCreateSchema>;

export const OnboardingDeleteResponseSchema = z.object({ ok: z.literal(true) });
export type OnboardingDeleteResponse = z.infer<typeof OnboardingDeleteResponseSchema>;

export const OnboardingDismissResponseSchema = z.object({ ok: z.literal(true) });
export type OnboardingDismissResponse = z.infer<typeof OnboardingDismissResponseSchema>;

// --- Admin User Directory ---

export const DirectoryUserEntrySchema = z.object({
  externalId: z.string().min(1),
  username: z.string().min(1),
  email: z.string().nullable(),
  thumb: z.string().nullable(),
  source: z.string().min(1),
  signedIn: z.boolean(),
  role: UserRoleSchema.nullable(),
});
export type DirectoryUserEntry = z.infer<typeof DirectoryUserEntrySchema>;

export const AdminUserDirectoryResponseSchema = z.object({
  users: z.array(DirectoryUserEntrySchema),
});
export type AdminUserDirectoryResponse = z.infer<typeof AdminUserDirectoryResponseSchema>;

// --- Route Request / Query Schemas ---

export const StatsQuerySchema = z.object({
  refresh: z.string().optional(),
});
export type StatsQuery = z.infer<typeof StatsQuerySchema>;

export const HistoryQuerySchema = z.object({
  start: z.coerce.number().int().min(0).max(100_000).optional().default(0),
  length: z.coerce.number().int().min(1).max(50).optional().default(25),
});
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

export const LogoScaleRequestSchema = z.object({
  scale: z.number().min(0.5).max(2.5),
});
export type LogoScaleRequest = z.infer<typeof LogoScaleRequestSchema>;

export const UpdateTrackseerrNotificationPrefsRequestSchema = z.object({
  prefs: z.array(TrackseerrNotificationPrefItemSchema).max(100),
});
export type UpdateTrackseerrNotificationPrefsRequest = z.infer<
  typeof UpdateTrackseerrNotificationPrefsRequestSchema
>;
