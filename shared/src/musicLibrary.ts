import { z } from 'zod';

/** Registry-safe source id; also a literal URL path segment. */
export const MusicLibrarySourceIdSchema = z.string().min(1).max(40).regex(/^[a-z][a-z0-9-]*$/);
/** Upstream album/artist/cover ids are opaque to HomeLobby; the charset is what keeps them path-safe. */
export const MusicLibraryExternalIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const MusicLibraryAlbumSortSchema = z.enum(['recent', 'name']);
export type MusicLibraryAlbumSort = z.infer<typeof MusicLibraryAlbumSortSchema>;

export const MusicLibraryAlbumSchema = z.object({
  sourceId: MusicLibrarySourceIdSchema,
  id: MusicLibraryExternalIdSchema,
  title: z.string().min(1),
  artist: z.string().nullable(),
  artistId: MusicLibraryExternalIdSchema.nullable(),
  year: z.number().int().nullable(),
  genres: z.array(z.string()),
  trackCount: z.number().int().nonnegative(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  /** MusicBrainz release id when the library has tagged one. */
  musicBrainzId: z.string().nullable(),
  /** HomeLobby cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
});
export type MusicLibraryAlbum = z.infer<typeof MusicLibraryAlbumSchema>;

export const MusicLibraryArtistSchema = z.object({
  sourceId: MusicLibrarySourceIdSchema,
  id: MusicLibraryExternalIdSchema,
  name: z.string().min(1),
  albumCount: z.number().int().nonnegative(),
  musicBrainzId: z.string().nullable(),
  /** HomeLobby cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
});
export type MusicLibraryArtist = z.infer<typeof MusicLibraryArtistSchema>;

export const MusicLibraryTrackSchema = z.object({
  id: MusicLibraryExternalIdSchema,
  title: z.string().min(1),
  trackNumber: z.number().int().nonnegative().nullable(),
  discNumber: z.number().int().nonnegative().nullable(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  artist: z.string().nullable(),
});
export type MusicLibraryTrack = z.infer<typeof MusicLibraryTrackSchema>;

export const MusicLibraryAlbumsResponseSchema = z.object({
  /** True when at least one music library source is registered and available. */
  configured: z.boolean(),
  items: z.array(MusicLibraryAlbumSchema),
  hasMore: z.boolean(),
});
export type MusicLibraryAlbumsResponse = z.infer<typeof MusicLibraryAlbumsResponseSchema>;

export const MusicLibraryArtistsResponseSchema = z.object({
  configured: z.boolean(),
  items: z.array(MusicLibraryArtistSchema),
  hasMore: z.boolean(),
});
export type MusicLibraryArtistsResponse = z.infer<typeof MusicLibraryArtistsResponseSchema>;

export const MusicLibraryAlbumDetailResponseSchema = z.object({
  album: MusicLibraryAlbumSchema,
  tracks: z.array(MusicLibraryTrackSchema),
});
export type MusicLibraryAlbumDetailResponse = z.infer<typeof MusicLibraryAlbumDetailResponseSchema>;

export const MusicLibraryArtistDetailResponseSchema = z.object({
  artist: MusicLibraryArtistSchema,
  albums: z.array(MusicLibraryAlbumSchema),
});
export type MusicLibraryArtistDetailResponse = z.infer<typeof MusicLibraryArtistDetailResponseSchema>;
