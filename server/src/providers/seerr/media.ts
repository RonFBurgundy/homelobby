import type {
  MediaRequestType,
  SeerrCastMember,
  SeerrCollection,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrPersonDetail,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import type { SeerrRecommendation } from '../types.js';
import {
  TMDB_BACKDROP_BASE,
  TMDB_POSTER_BASE,
  TMDB_PROFILE_BASE,
  YOUTUBE_KEY_REGEX,
  mapSeerrStatus,
  normalizeMediaItems,
  nullableText,
  resolveTmdbImageUrl,
} from './normalize/common.js';
import type { SeerrTransport } from './transport.js';
import {
  SeerrHttpError,
  type RawSeerrCollectionPayload,
  type RawSeerrCombinedCredits,
  type RawSeerrCreditEntry,
  type RawSeerrDetailPayload,
  type RawSeerrDiscoverPayload,
  type RawSeerrPersonPayload,
  type RawSeerrRelatedVideo,
} from './types.js';

const DETAIL_CACHE_TTL_MS = 10 * 60 * 1000;
const DETAIL_CACHE_MAX = 200;
const SUMMARY_CACHE_MAX = 1000;
const PERSON_CREDITS_CAP = 40;

export interface SeerrMedia {
  fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null>;
  getMediaDetail(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  getMediaSummary(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  listRecommendations(
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrRecommendation[]>;
  getPersonDetail(personId: number): Promise<SeerrPersonDetail | null>;
  getCollection(collectionId: number): Promise<SeerrCollection | null>;
}

function setCached<K, V>(
  cache: Map<K, { readonly atMs: number; readonly value: V }>,
  key: K,
  value: V,
  maxSize = DETAIL_CACHE_MAX,
): void {
  if (cache.size >= maxSize && !cache.has(key)) {
    const oldest = cache.keys().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
  cache.set(key, { atMs: Date.now(), value });
}

export function createSeerrMedia(ctx: SeerrTransport): SeerrMedia {
  const personCache = new Map<number, { readonly atMs: number; readonly value: SeerrPersonDetail }>();
  const collectionCache = new Map<
    number,
    { readonly atMs: number; readonly value: SeerrCollection }
  >();
  const summaryCache = new Map<
    string,
    { readonly atMs: number; readonly value: SeerrMediaDetail }
  >();

  async function listRecommendations(
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrRecommendation[]> {
    if (!ctx.isConfigured) {
      return [];
    }
    const payload = await ctx.requestJson<RawSeerrDiscoverPayload>(
      `/api/v1/${mediaType}/${tmdbId}/recommendations`,
      { searchParams: { page: '1' } },
    );
    const raw = Array.isArray(payload.results) ? payload.results : [];
    const items = normalizeMediaItems(raw, mediaType);
    const popularityById = new Map<number, number>();
    for (const entry of raw) {
      if (
        typeof entry.id === 'number' &&
        typeof entry.popularity === 'number' &&
        Number.isFinite(entry.popularity)
      ) {
        popularityById.set(entry.id, entry.popularity);
      }
    }
    return items.map((item) => ({ item, popularity: popularityById.get(item.id) ?? 0 }));
  }

  async function fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null> {
    if (!ctx.isConfigured) {
      return null;
    }

    const detailPromise = ctx.requestJson<RawSeerrDetailPayload>(`/api/v1/${mediaType}/${mediaId}`);
    const recPromise = includeExtras
      ? ctx.requestJson<RawSeerrDiscoverPayload>(`/api/v1/${mediaType}/${mediaId}/recommendations`, {
          searchParams: { page: '1' },
        })
      : Promise.resolve<RawSeerrDiscoverPayload | null>(null);

    const [detailResult, recResult] = await Promise.allSettled([detailPromise, recPromise]);

    if (detailResult.status === 'rejected') {
      const err: unknown = detailResult.reason;
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }
    const payload = detailResult.value;

    const resolvedId =
      typeof payload.id === 'number' && Number.isInteger(payload.id) && payload.id > 0
        ? payload.id
        : mediaId;
    const rawTitle = (payload.title ?? payload.name ?? '').trim();
    const title =
      rawTitle.length > 0
        ? rawTitle
        : `${mediaType === 'movie' ? 'Movie' : 'TV'} #${resolvedId}`;

    const seasonStatusByNumber = new Map<number, number | undefined>();
    if (Array.isArray(payload.mediaInfo?.seasons)) {
      for (const entry of payload.mediaInfo.seasons) {
        if (typeof entry.seasonNumber === 'number') {
          seasonStatusByNumber.set(entry.seasonNumber, entry.status);
        }
      }
    }

    const seasons: SeerrSeasonInfo[] = [];
    if (mediaType === 'tv' && Array.isArray(payload.seasons)) {
      for (const s of payload.seasons) {
        if (
          typeof s.seasonNumber !== 'number' ||
          !Number.isInteger(s.seasonNumber) ||
          s.seasonNumber <= 0
        ) {
          continue;
        }
        const sName =
          typeof s.name === 'string' && s.name.trim().length > 0
            ? s.name.trim()
            : `Season ${s.seasonNumber}`;
        const episodeCount =
          typeof s.episodeCount === 'number' &&
          Number.isInteger(s.episodeCount) &&
          s.episodeCount >= 0
            ? s.episodeCount
            : 0;
        seasons.push({
          seasonNumber: s.seasonNumber,
          name: sName,
          episodeCount,
          airDate: typeof s.airDate === 'string' && s.airDate.length > 0 ? s.airDate : null,
          status: mapSeerrStatus(seasonStatusByNumber.get(s.seasonNumber)),
        });
      }
    }

    const genres = Array.isArray(payload.genres)
      ? payload.genres
          .map((g) => (typeof g.name === 'string' ? g.name.trim() : ''))
          .filter((name) => name.length > 0)
      : [];

    const mediaDbId =
      typeof payload.mediaInfo?.id === 'number' &&
      Number.isInteger(payload.mediaInfo.id) &&
      payload.mediaInfo.id > 0
        ? payload.mediaInfo.id
        : null;

    const cast: SeerrCastMember[] = [];
    if (Array.isArray(payload.credits?.cast)) {
      for (const member of payload.credits.cast) {
        if (cast.length >= 10) {
          break;
        }
        const name = typeof member.name === 'string' ? member.name.trim() : '';
        if (
          typeof member.id !== 'number' ||
          !Number.isInteger(member.id) ||
          member.id <= 0 ||
          name.length === 0
        ) {
          continue;
        }
        cast.push({
          id: member.id,
          name,
          character:
            typeof member.character === 'string' && member.character.trim().length > 0
              ? member.character.trim()
              : null,
          profileUrl: resolveTmdbImageUrl(member.profilePath, TMDB_PROFILE_BASE),
        });
      }
    }

    let trailerUrl: string | null = null;
    if (Array.isArray(payload.relatedVideos)) {
      const youtubeVideos = payload.relatedVideos.filter(
        (v): v is RawSeerrRelatedVideo & { readonly key: string } =>
          v.site === 'YouTube' && typeof v.key === 'string' && YOUTUBE_KEY_REGEX.test(v.key),
      );
      const preferred = youtubeVideos.find((v) => v.type === 'Trailer') ?? youtubeVideos[0];
      if (preferred) {
        trailerUrl = `https://www.youtube.com/watch?v=${preferred.key}`;
      }
    }

    const recommendations: SeerrMediaItem[] =
      recResult.status === 'fulfilled' &&
      recResult.value !== null &&
      Array.isArray(recResult.value.results)
        ? normalizeMediaItems(recResult.value.results, mediaType).slice(0, 12)
        : [];

    return {
      id: resolvedId,
      mediaType,
      title,
      tagline:
        typeof payload.tagline === 'string' && payload.tagline.trim().length > 0
          ? payload.tagline.trim()
          : null,
      overview: typeof payload.overview === 'string' ? payload.overview.trim() : '',
      releaseDate:
        (typeof payload.releaseDate === 'string' && payload.releaseDate) ||
        (typeof payload.firstAirDate === 'string' && payload.firstAirDate) ||
        null,
      runtime:
        typeof payload.runtime === 'number' &&
        Number.isInteger(payload.runtime) &&
        payload.runtime > 0
          ? payload.runtime
          : null,
      voteAverage:
        typeof payload.voteAverage === 'number' && Number.isFinite(payload.voteAverage)
          ? Math.round(payload.voteAverage * 10) / 10
          : null,
      posterUrl: resolveTmdbImageUrl(payload.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(payload.backdropPath, TMDB_BACKDROP_BASE),
      genres,
      status: mapSeerrStatus(payload.mediaInfo?.status),
      status4k: mapSeerrStatus(payload.mediaInfo?.status4k),
      releaseStatus:
        typeof payload.status === 'string' && payload.status.trim().length > 0
          ? payload.status.trim()
          : null,
      seasons,
      mediaDbId,
      trailerUrl,
      cast,
      recommendations,
      collection:
        typeof payload.collection?.id === 'number' &&
        Number.isInteger(payload.collection.id) &&
        payload.collection.id > 0 &&
        typeof payload.collection.name === 'string' &&
        payload.collection.name.trim().length > 0
          ? { id: payload.collection.id, name: payload.collection.name.trim() }
          : null,
    };
  }

  async function getPersonDetail(personId: number): Promise<SeerrPersonDetail | null> {
    if (!ctx.isConfigured) {
      return null;
    }
    const cached = personCache.get(personId);
    if (cached && Date.now() - cached.atMs <= DETAIL_CACHE_TTL_MS) {
      return cached.value;
    }

    let person: RawSeerrPersonPayload;
    let credits: RawSeerrCombinedCredits;
    try {
      [person, credits] = await Promise.all([
        ctx.requestJson<RawSeerrPersonPayload>(`/api/v1/person/${personId}`),
        ctx.requestJson<RawSeerrCombinedCredits>(`/api/v1/person/${personId}/combined_credits`),
      ]);
    } catch (err) {
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }

    const name = (person.name ?? '').trim();
    if (name.length === 0) {
      return null;
    }

    const seen = new Set<string>();
    const unique: RawSeerrCreditEntry[] = [];
    for (const entry of Array.isArray(credits.cast) ? credits.cast : []) {
      if (
        (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
        typeof entry.id !== 'number'
      ) {
        continue;
      }
      const key = `${entry.mediaType}:${entry.id}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      unique.push(entry);
    }
    const dateOf = (entry: RawSeerrCreditEntry): string =>
      entry.releaseDate || entry.firstAirDate || '';
    unique.sort((a, b) => {
      const byPopularity = (b.popularity ?? 0) - (a.popularity ?? 0);
      if (byPopularity !== 0) {
        return byPopularity;
      }
      const byVote = (b.voteAverage ?? 0) - (a.voteAverage ?? 0);
      if (byVote !== 0) {
        return byVote;
      }
      return dateOf(b).localeCompare(dateOf(a));
    });

    const result: SeerrPersonDetail = {
      id: typeof person.id === 'number' && person.id > 0 ? person.id : personId,
      name,
      biography: typeof person.biography === 'string' ? person.biography.trim() : '',
      birthday: nullableText(person.birthday),
      deathday: nullableText(person.deathday),
      placeOfBirth: nullableText(person.placeOfBirth),
      knownForDepartment: nullableText(person.knownForDepartment),
      profileUrl: resolveTmdbImageUrl(person.profilePath, TMDB_PROFILE_BASE),
      credits: normalizeMediaItems(unique.slice(0, PERSON_CREDITS_CAP), null),
    };
    setCached(personCache, personId, result);
    return result;
  }

  async function getCollection(collectionId: number): Promise<SeerrCollection | null> {
    if (!ctx.isConfigured) {
      return null;
    }
    const cached = collectionCache.get(collectionId);
    if (cached && Date.now() - cached.atMs <= DETAIL_CACHE_TTL_MS) {
      return cached.value;
    }

    let payload: RawSeerrCollectionPayload;
    try {
      payload = await ctx.requestJson<RawSeerrCollectionPayload>(
        `/api/v1/collection/${collectionId}`,
      );
    } catch (err) {
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }

    const name = (payload.name ?? '').trim();
    if (name.length === 0) {
      return null;
    }
    const parts = normalizeMediaItems(
      Array.isArray(payload.parts) ? payload.parts : [],
      'movie',
    ).sort((a, b) => {
      // Undated parts sort last.
      if (!a.releaseDate && !b.releaseDate) return 0;
      if (!a.releaseDate) return 1;
      if (!b.releaseDate) return -1;
      return a.releaseDate.localeCompare(b.releaseDate);
    });

    const result: SeerrCollection = {
      id: typeof payload.id === 'number' && payload.id > 0 ? payload.id : collectionId,
      name,
      overview: typeof payload.overview === 'string' ? payload.overview.trim() : '',
      posterUrl: resolveTmdbImageUrl(payload.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(payload.backdropPath, TMDB_BACKDROP_BASE),
      parts,
    };
    setCached(collectionCache, collectionId, result);
    return result;
  }

  async function getMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrMediaDetail | null> {
    return fetchMediaDetail(mediaType, mediaId, true);
  }

  async function getMediaSummary(
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrMediaDetail | null> {
    if (!ctx.isConfigured) {
      return null;
    }
    const key = `${mediaType}:${mediaId}`;
    const cached = summaryCache.get(key);
    if (cached && Date.now() - cached.atMs <= DETAIL_CACHE_TTL_MS) {
      return cached.value;
    }
    const detail = await fetchMediaDetail(mediaType, mediaId, false);
    if (detail !== null) {
      setCached(summaryCache, key, detail, SUMMARY_CACHE_MAX);
    } else if (cached) {
      summaryCache.delete(key);
    }
    return detail;
  }

  return {
    fetchMediaDetail,
    getMediaDetail,
    getMediaSummary,
    listRecommendations,
    getPersonDetail,
    getCollection,
  };
}
