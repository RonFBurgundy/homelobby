import type {
  MediaRequestType,
  SeerrCastMember,
  SeerrCollection,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrPersonDetail,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import type {
  MediaBackendPersonCastCredit,
  MediaBackendPersonCredits,
  MediaBackendPersonCrewCredit,
  MediaBackendPersonSearchHit,
  SeerrRecommendation,
} from '../types.js';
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
  type RawSeerrCrewEntry,
  type RawSeerrDetailPayload,
  type RawSeerrDiscoverPayload,
  type RawSeerrMediaInfo,
  type RawSeerrPersonPayload,
  type RawSeerrRelatedVideo,
  type RawSeerrSearchPerson,
} from './types.js';

const DETAIL_CACHE_TTL_MS = 10 * 60 * 1000;
const DETAIL_CACHE_MAX = 200;
const SUMMARY_CACHE_MAX = 1000;
/** Only bridges a detail read and the viewer-request lookup that follows it. */
const MEDIA_INFO_TTL_MS = 10_000;
const PERSON_CREDITS_CAP = 40;
const PERSON_CREW_CAP = 40;
const SEARCH_PEOPLE_CAP = 8;
const SEARCH_PEOPLE_KNOWN_FOR_CAP = 3;

const CREW_JOB_MAP: Readonly<Record<string, 'director' | 'writer'>> = {
  director: 'director',
  writer: 'writer',
  screenplay: 'writer',
  creator: 'writer',
  novel: 'writer',
  story: 'writer',
};

function mapCrewJob(job: string | undefined): 'director' | 'writer' | null {
  if (typeof job !== 'string') return null;
  return CREW_JOB_MAP[job.trim().toLowerCase()] ?? null;
}

export interface SeerrMedia {
  fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null>;
  getMediaDetail(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  getMediaSummary(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  getMediaInfo(mediaType: MediaRequestType, mediaId: number): Promise<RawSeerrMediaInfo | null>;
  listRecommendations(
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrRecommendation[]>;
  getPersonDetail(personId: number): Promise<SeerrPersonDetail | null>;
  getPersonCredits(personId: number): Promise<MediaBackendPersonCredits | null>;
  searchPeople(query: string): Promise<MediaBackendPersonSearchHit[]>;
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
  const personCache = new Map<
    number,
    { readonly atMs: number; readonly value: MediaBackendPersonCredits }
  >();
  const collectionCache = new Map<
    number,
    { readonly atMs: number; readonly value: SeerrCollection }
  >();
  const summaryCache = new Map<
    string,
    { readonly atMs: number; readonly value: SeerrMediaDetail }
  >();

  /** `mediaInfo` of titles just read, so the viewer's request needs no second upstream call. */
  const mediaInfoCache = new Map<
    string,
    { readonly atMs: number; readonly value: RawSeerrMediaInfo | null }
  >();

  async function getMediaInfo(
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<RawSeerrMediaInfo | null> {
    const key = `${mediaType}:${mediaId}`;
    const cached = mediaInfoCache.get(key);
    if (cached && Date.now() - cached.atMs <= MEDIA_INFO_TTL_MS) {
      return cached.value;
    }
    await fetchMediaDetail(mediaType, mediaId, false);
    return mediaInfoCache.get(key)?.value ?? null;
  }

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
    setCached(
      mediaInfoCache,
      `${mediaType}:${mediaId}`,
      payload.mediaInfo ?? null,
      SUMMARY_CACHE_MAX,
    );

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

  async function getPersonCredits(personId: number): Promise<MediaBackendPersonCredits | null> {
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

    const dateOf = (entry: RawSeerrCreditEntry): string =>
      entry.releaseDate || entry.firstAirDate || '';
    const compareCredits = (a: RawSeerrCreditEntry, b: RawSeerrCreditEntry): number => {
      const byPopularity = (b.popularity ?? 0) - (a.popularity ?? 0);
      if (byPopularity !== 0) {
        return byPopularity;
      }
      const byVote = (b.voteAverage ?? 0) - (a.voteAverage ?? 0);
      if (byVote !== 0) {
        return byVote;
      }
      return dateOf(b).localeCompare(dateOf(a));
    };

    const seenCast = new Set<string>();
    const uniqueCast: RawSeerrCreditEntry[] = [];
    for (const entry of Array.isArray(credits.cast) ? credits.cast : []) {
      if (
        (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
        typeof entry.id !== 'number'
      ) {
        continue;
      }
      const key = `${entry.mediaType}:${entry.id}`;
      if (seenCast.has(key)) {
        continue;
      }
      seenCast.add(key);
      uniqueCast.push(entry);
    }
    uniqueCast.sort(compareCredits);

    const cappedCast = uniqueCast.slice(0, PERSON_CREDITS_CAP);
    const castItems: SeerrMediaItem[] = [];
    const cast: MediaBackendPersonCastCredit[] = [];
    for (const entry of cappedCast) {
      const normalized = normalizeMediaItems([entry], null)[0];
      if (!normalized) continue;
      castItems.push(normalized);
      cast.push({
        ...normalized,
        character: nullableText(entry.character),
      });
    }

    const seenCrew = new Set<string>();
    const uniqueCrew: Array<{ readonly entry: RawSeerrCrewEntry; readonly job: 'director' | 'writer' }> = [];
    for (const entry of Array.isArray(credits.crew) ? credits.crew : []) {
      if (
        (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
        typeof entry.id !== 'number'
      ) {
        continue;
      }
      const mappedJob = mapCrewJob(entry.job);
      if (mappedJob === null) {
        continue;
      }
      const key = `${entry.mediaType}:${entry.id}:${mappedJob}`;
      if (seenCrew.has(key)) {
        continue;
      }
      seenCrew.add(key);
      uniqueCrew.push({ entry, job: mappedJob });
    }
    uniqueCrew.sort((a, b) => compareCredits(a.entry, b.entry));

    const crew: MediaBackendPersonCrewCredit[] = [];
    for (const { entry, job } of uniqueCrew.slice(0, PERSON_CREW_CAP)) {
      const normalized = normalizeMediaItems([entry], null)[0];
      if (!normalized) continue;
      crew.push({
        ...normalized,
        job,
        jobTitle: nullableText(entry.job),
      });
    }

    const personDetail: SeerrPersonDetail = {
      id: typeof person.id === 'number' && person.id > 0 ? person.id : personId,
      name,
      biography: typeof person.biography === 'string' ? person.biography.trim() : '',
      birthday: nullableText(person.birthday),
      deathday: nullableText(person.deathday),
      placeOfBirth: nullableText(person.placeOfBirth),
      knownForDepartment: nullableText(person.knownForDepartment),
      profileUrl: resolveTmdbImageUrl(person.profilePath, TMDB_PROFILE_BASE),
      credits: castItems,
    };

    const result: MediaBackendPersonCredits = {
      person: personDetail,
      cast,
      crew,
    };
    setCached(personCache, personId, result);
    return result;
  }

  async function getPersonDetail(personId: number): Promise<SeerrPersonDetail | null> {
    const data = await getPersonCredits(personId);
    return data?.person ?? null;
  }

  async function searchPeople(query: string): Promise<MediaBackendPersonSearchHit[]> {
    if (!ctx.isConfigured) {
      return [];
    }
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return [];
    }
    const payload = await ctx.requestJson<{ readonly results?: RawSeerrSearchPerson[] }>(
      '/api/v1/search',
      { searchParams: { query: trimmed, page: '1' } },
    );
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const seen = new Set<number>();
    const hits: MediaBackendPersonSearchHit[] = [];
    for (const entry of rawResults) {
      if (hits.length >= SEARCH_PEOPLE_CAP) break;
      if (
        entry.mediaType !== 'person' ||
        typeof entry.id !== 'number' ||
        !Number.isInteger(entry.id) ||
        entry.id <= 0
      ) {
        continue;
      }
      const name = (entry.name ?? '').trim();
      if (name.length === 0 || seen.has(entry.id)) {
        continue;
      }
      seen.add(entry.id);
      const knownFor: string[] = [];
      for (const item of Array.isArray(entry.knownFor) ? entry.knownFor : []) {
        if (knownFor.length >= SEARCH_PEOPLE_KNOWN_FOR_CAP) break;
        const title = (item.title ?? item.name ?? '').trim();
        if (title.length > 0) {
          knownFor.push(title);
        }
      }
      hits.push({
        id: entry.id,
        name,
        profileUrl: resolveTmdbImageUrl(entry.profilePath, TMDB_PROFILE_BASE),
        knownForDepartment: nullableText(entry.knownForDepartment),
        knownFor,
      });
    }
    return hits;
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
    getMediaInfo,
    getMediaSummary,
    listRecommendations,
    getPersonDetail,
    getPersonCredits,
    searchPeople,
    getCollection,
  };
}
