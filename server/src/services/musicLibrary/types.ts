import type {
  MusicLibraryAlbum,
  MusicLibraryAlbumSort,
  MusicLibraryArtist,
  MusicLibraryTrack,
} from '@homelobby/shared';

export interface MusicLibraryCover {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export interface MusicLibraryPage<T> {
  readonly items: T[];
  readonly hasMore: boolean;
}

/**
 * One music library backend (Navidrome, or any OpenSubsonic or similar server). Sources return
 * HomeLobby-shaped DTOs (route URLs, no upstream URLs, tokens or file paths); the routes, the
 * library index and the Music Library page render whatever is registered. Browse only: no
 * streaming, no playlists, no per-user state.
 */
export interface MusicLibrarySource {
  /** Lowercase slug; also the literal path segment in `/api/music-library/<sourceId>/...`. */
  readonly sourceId: string;
  /** True when the integration is set up. */
  isAvailable(): boolean;
  listAlbums(params: {
    readonly q: string;
    readonly sort: MusicLibraryAlbumSort;
    readonly page: number;
    readonly limit: number;
  }): Promise<MusicLibraryPage<MusicLibraryAlbum>>;
  listArtists(params: {
    readonly q: string;
    readonly page: number;
    readonly limit: number;
  }): Promise<MusicLibraryPage<MusicLibraryArtist>>;
  getAlbum(albumId: string): Promise<{ album: MusicLibraryAlbum; tracks: MusicLibraryTrack[] } | null>;
  getArtist(artistId: string): Promise<{ artist: MusicLibraryArtist; albums: MusicLibraryAlbum[] } | null>;
  fetchCover(coverId: string): Promise<MusicLibraryCover | null>;
}

export interface MusicLibrarySourceRegistry {
  register(source: MusicLibrarySource): void;
  get(sourceId: string): MusicLibrarySource | undefined;
  list(): MusicLibrarySource[];
  /** Whether any registered source is available right now (drives the `music_library` feature). */
  anyAvailable(): boolean;
}
