import { z } from 'zod';

/**
 * Requester-safe artist profile (top tracks + grouped discography). This is a whitelist DTO: the upstream
 * profile also carries admin-only library fields and track previews, none of which belong here.
 */
export const MusicProfileArtistSchema = z.object({
  name: z.string().min(1),
  imageUrl: z.string().nullable(),
  /** Attribution to show with the photo (for example Wikimedia Commons), computed from the upstream image URL. */
  imageCredit: z.string().nullable(),
  discoveryId: z.string().nullable(),
});
export type MusicProfileArtist = z.infer<typeof MusicProfileArtistSchema>;

export const MusicProfileTrackSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  album: z.string().nullable(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  status: z.string(),
  requestId: z.string().nullable(),
  requestStatus: z.string().nullable(),
});
export type MusicProfileTrack = z.infer<typeof MusicProfileTrackSchema>;

export const MusicProfileAlbumSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  artist: z.string(),
  coverUrl: z.string().nullable(),
  releaseDate: z.string().nullable(),
  recordType: z.string().nullable(),
  status: z.string(),
  requestId: z.string().nullable(),
  requestStatus: z.string().nullable(),
  haveTracks: z.number().int().nonnegative().nullable(),
  totalTracks: z.number().int().nonnegative().nullable(),
  artistDiscoveryId: z.string().nullable(),
});
export type MusicProfileAlbum = z.infer<typeof MusicProfileAlbumSchema>;

/** A release the user's library holds that the catalogue did not list. Display-only: no id, no links. */
export const MusicProfileLibraryOnlySchema = z.object({
  title: z.string().min(1),
  year: z.number().int().nullable(),
  status: z.string(),
  haveTracks: z.number().int().nonnegative().nullable(),
  totalTracks: z.number().int().nonnegative().nullable(),
});
export type MusicProfileLibraryOnly = z.infer<typeof MusicProfileLibraryOnlySchema>;

export const MusicProfileDiscographySchema = z.object({
  albums: z.array(MusicProfileAlbumSchema),
  singlesEps: z.array(MusicProfileAlbumSchema),
  compilations: z.array(MusicProfileAlbumSchema),
  libraryOnly: z.array(MusicProfileLibraryOnlySchema),
});
export type MusicProfileDiscography = z.infer<typeof MusicProfileDiscographySchema>;

export const MusicArtistProfileSchema = z.object({
  artist: MusicProfileArtistSchema,
  topTracks: z.array(MusicProfileTrackSchema),
  discography: MusicProfileDiscographySchema,
});
export type MusicArtistProfile = z.infer<typeof MusicArtistProfileSchema>;
