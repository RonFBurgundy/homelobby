import {
  MusicLibraryAlbumDetailResponseSchema,
  MusicLibraryAlbumsResponseSchema,
  MusicLibraryArtistDetailResponseSchema,
  MusicLibraryArtistsResponseSchema,
  type MusicLibraryAlbumDetailResponse,
  type MusicLibraryAlbumSort,
  type MusicLibraryAlbumsResponse,
  type MusicLibraryArtistDetailResponse,
  type MusicLibraryArtistsResponse,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

export interface FetchMusicLibraryParams {
  readonly q?: string;
  /** Zero-based page index. */
  readonly page?: number;
  readonly limit?: number;
}

function query(params: FetchMusicLibraryParams, extra: Record<string, string> = {}): string {
  const search = new URLSearchParams(extra);
  if (params.q && params.q.trim().length > 0) search.set('q', params.q.trim());
  if (params.page && params.page > 0) search.set('page', String(params.page));
  if (params.limit && params.limit > 0) search.set('limit', String(params.limit));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchMusicLibraryAlbums(
  params: FetchMusicLibraryParams & { readonly sort?: MusicLibraryAlbumSort } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLibraryAlbumsResponse> {
  const extra: Record<string, string> = params.sort ? { sort: params.sort } : {};
  const data = await requestJson(`/api/music-library/albums${query(params, extra)}`, { method: 'GET' }, fetchImpl);
  return MusicLibraryAlbumsResponseSchema.parse(data);
}

export async function fetchMusicLibraryArtists(
  params: FetchMusicLibraryParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLibraryArtistsResponse> {
  const data = await requestJson(`/api/music-library/artists${query(params)}`, { method: 'GET' }, fetchImpl);
  return MusicLibraryArtistsResponseSchema.parse(data);
}

export async function fetchMusicLibraryAlbum(
  sourceId: string,
  albumId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLibraryAlbumDetailResponse> {
  const data = await requestJson(
    `/api/music-library/${encodeURIComponent(sourceId)}/albums/${encodeURIComponent(albumId)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicLibraryAlbumDetailResponseSchema.parse(data);
}

export async function fetchMusicLibraryArtist(
  sourceId: string,
  artistId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLibraryArtistDetailResponse> {
  const data = await requestJson(
    `/api/music-library/${encodeURIComponent(sourceId)}/artists/${encodeURIComponent(artistId)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicLibraryArtistDetailResponseSchema.parse(data);
}
