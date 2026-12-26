import type {
  AuthUser,
  CreateMediaRequest,
  MediaRequestLanguageProfileOption,
  MediaRequestOptions,
  MediaRequestProfileOption,
  MediaRequestRootFolderOption,
  MediaRequestSelectedOptions,
  MediaRequestServerOption,
  MediaRequestTagOption,
  MediaRequestType,
  MediaRequestUserOption,
} from '@homelobby/shared';
import { createSwrCache } from '../../lib/swrCache.js';
import { MediaBackendRefusal } from '../../services/mediaBackends/types.js';
import {
  SEERR_ADVANCED_PERMISSION_MASK,
  SEERR_BYPASS_QUOTA_MASK,
  SEERR_PERMISSION,
  SEERR_REQUEST_AS_OTHER_USER_MASK,
  hasSeerrPermission,
} from './permissions.js';
import type { SeerrTransport } from './transport.js';
import type {
  RawSeerrDetailPayload,
  RawSeerrKeyword,
  RawSeerrServiceDetails,
  RawSeerrServiceServer,
  RawSeerrUser,
  SeerrRequestOptionsInput,
} from './types.js';
import { findMatchingHomeLobbyUser } from './users.js';

/**
 * TMDB keyword ID that Seerr uses to classify anime titles.
 * Source: `seerr-team/seerr` (`server/api/themoviedb/constants.ts`, `server/lib/serviceDefaults.ts`,
 * `src/components/RequestModal/TvRequestModal.tsx`).
 */
export const SEERR_ANIME_KEYWORD_ID = 210024;

const SERVICE_LIST_FRESH_MS = 60 * 1000;
const SERVICE_LIST_STALE_MS = 2 * 60 * 1000;
const SERVICE_DETAIL_FRESH_MS = 60 * 1000;
const SERVICE_DETAIL_STALE_MS = 2 * 60 * 1000;
const SERVICE_DETAIL_MAX_ENTRIES = 32;
const ANIME_FRESH_MS = 10 * 60 * 1000;
const ANIME_STALE_MS = 20 * 60 * 1000;
const ANIME_MAX_ENTRIES = 256;

interface NormalizedServiceServer {
  readonly id: number;
  readonly name: string;
  readonly is4k: boolean;
  readonly isDefault: boolean;
  readonly activeDirectory: string | null;
  readonly activeProfileId: number | null;
  readonly activeAnimeProfileId: number | null;
  readonly activeAnimeDirectory: string | null;
  readonly activeLanguageProfileId: number | null;
  readonly activeAnimeLanguageProfileId: number | null;
  readonly activeTags: readonly number[];
  readonly activeAnimeTags: readonly number[];
}

interface NormalizedServiceDetails {
  readonly server: NormalizedServiceServer;
  readonly profiles: readonly MediaRequestProfileOption[];
  readonly rootFolders: readonly MediaRequestRootFolderOption[];
  readonly languageProfiles: readonly MediaRequestLanguageProfileOption[];
  readonly tags: readonly MediaRequestTagOption[];
}

export interface ValidatedCreateOptions {
  readonly is4k: boolean;
  readonly serverId?: number;
  readonly profileId?: number;
  readonly rootFolder?: string;
  readonly languageProfileId?: number;
  readonly tags?: readonly number[];
}

export interface SeerrRequestOptionsService {
  getRequestOptions(user: AuthUser, input: SeerrRequestOptionsInput): Promise<MediaRequestOptions>;
  validateAndResolveCreateOptions(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<ValidatedCreateOptions>;
}

const EMPTY_SELECTED: MediaRequestSelectedOptions = {
  serverId: null,
  profileId: null,
  rootFolder: null,
  languageProfileId: null,
  tags: [],
};

function emptyOptions(flags: {
  readonly isAnime: boolean;
  readonly canAdvanced: boolean;
  readonly can4k: boolean;
  readonly canRequestAsOtherUser?: boolean;
  readonly canBypassQuota?: boolean;
  readonly users?: readonly MediaRequestUserOption[];
}): MediaRequestOptions {
  return {
    servers: [],
    selected: { ...EMPTY_SELECTED, tags: [] },
    profiles: [],
    rootFolders: [],
    languageProfiles: [],
    tags: [],
    isAnime: flags.isAnime,
    canAdvanced: flags.canAdvanced,
    can4k: flags.can4k,
    canRequestAsOtherUser: flags.canRequestAsOtherUser ?? false,
    canBypassQuota: flags.canBypassQuota ?? false,
    users: flags.users ? [...flags.users] : [],
  };
}

function formatSeerrUserDisplayName(raw: RawSeerrUser, id: number): string {
  for (const candidate of [raw.displayName, raw.plexUsername, raw.username]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return `User #${id}`;
}

function normalizeIntId(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function normalizePositiveId(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeTagIds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    const id = normalizeIntId(item);
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function normalizeServer(raw: RawSeerrServiceServer | null | undefined): NormalizedServiceServer | null {
  if (!raw) {
    return null;
  }
  const id = normalizeIntId(raw.id);
  if (id === null) {
    return null;
  }
  const name = normalizeNonEmptyString(raw.name) ?? `Server #${id}`;
  return {
    id,
    name,
    is4k: raw.is4k === true,
    isDefault: raw.isDefault === true,
    activeDirectory: normalizeNonEmptyString(raw.activeDirectory),
    activeProfileId: normalizePositiveId(raw.activeProfileId),
    activeAnimeProfileId: normalizePositiveId(raw.activeAnimeProfileId),
    activeAnimeDirectory: normalizeNonEmptyString(raw.activeAnimeDirectory),
    activeLanguageProfileId: normalizePositiveId(raw.activeLanguageProfileId),
    activeAnimeLanguageProfileId: normalizePositiveId(raw.activeAnimeLanguageProfileId),
    activeTags: normalizeTagIds(raw.activeTags),
    activeAnimeTags: normalizeTagIds(raw.activeAnimeTags),
  };
}

function normalizeServiceDetails(
  raw: RawSeerrServiceDetails,
  fallbackServer: NormalizedServiceServer,
): NormalizedServiceDetails {
  const server = normalizeServer(raw.server) ?? fallbackServer;
  const profiles: MediaRequestProfileOption[] = [];
  if (Array.isArray(raw.profiles)) {
    for (const p of raw.profiles) {
      const id = normalizeIntId(p?.id);
      const name = normalizeNonEmptyString(p?.name);
      if (id !== null && name !== null) {
        profiles.push({ id, name });
      }
    }
  }

  const rootFolders: MediaRequestRootFolderOption[] = [];
  if (Array.isArray(raw.rootFolders)) {
    for (const f of raw.rootFolders) {
      const id = normalizeIntId(f?.id);
      const path = normalizeNonEmptyString(f?.path);
      if (id !== null && path !== null) {
        const freeSpace =
          typeof f.freeSpace === 'number' && Number.isFinite(f.freeSpace) && f.freeSpace >= 0
            ? f.freeSpace
            : null;
        rootFolders.push({ id, path, freeSpace });
      }
    }
  }

  const languageProfiles: MediaRequestLanguageProfileOption[] = [];
  if (Array.isArray(raw.languageProfiles)) {
    for (const lp of raw.languageProfiles) {
      const id = normalizeIntId(lp?.id);
      const name = normalizeNonEmptyString(lp?.name);
      if (id !== null && name !== null) {
        languageProfiles.push({ id, name });
      }
    }
  }

  const tags: MediaRequestTagOption[] = [];
  if (Array.isArray(raw.tags)) {
    for (const t of raw.tags) {
      const id = normalizeIntId(t?.id);
      const label = normalizeNonEmptyString(t?.label);
      if (id !== null && label !== null) {
        tags.push({ id, label });
      }
    }
  }

  return { server, profiles, rootFolders, languageProfiles, tags };
}

function extractKeywords(payload: RawSeerrDetailPayload): readonly RawSeerrKeyword[] {
  if (!payload.keywords) {
    return [];
  }
  if (Array.isArray(payload.keywords)) {
    return payload.keywords;
  }
  if (Array.isArray(payload.keywords.results)) {
    return payload.keywords.results;
  }
  if (Array.isArray(payload.keywords.keywords)) {
    return payload.keywords.keywords;
  }
  return [];
}

/**
 * Resolves Seerr's default profile, root folder, language profile, and tags for a server.
 * Mirrors `resolveServiceDefaults` (`seerr-team/seerr`: `server/lib/serviceDefaults.ts`) and
 * `AdvancedRequester` (`src/components/RequestModal/AdvancedRequester/index.tsx`).
 */
function resolveSelectedDefaults(
  mediaType: MediaRequestType,
  details: NormalizedServiceDetails,
  isAnime: boolean,
): MediaRequestSelectedOptions {
  const { server, profiles, rootFolders, languageProfiles, tags } = details;
  const useAnime = mediaType === 'tv' && isAnime;

  const preferredProfileId =
    useAnime && server.activeAnimeProfileId !== null
      ? server.activeAnimeProfileId
      : server.activeProfileId;
  const profileId =
    profiles.find((p) => p.id === preferredProfileId)?.id ??
    profiles.find((p) => p.id === server.activeProfileId)?.id ??
    profiles[0]?.id ??
    null;

  const preferredRootFolder =
    useAnime && server.activeAnimeDirectory !== null
      ? server.activeAnimeDirectory
      : server.activeDirectory;
  const rootFolder =
    rootFolders.find((f) => f.path === preferredRootFolder)?.path ??
    rootFolders.find((f) => f.path === server.activeDirectory)?.path ??
    rootFolders[0]?.path ??
    null;

  let languageProfileId: number | null = null;
  if (mediaType === 'tv' && languageProfiles.length > 0) {
    const preferredLanguageId =
      useAnime && server.activeAnimeLanguageProfileId !== null
        ? server.activeAnimeLanguageProfileId
        : server.activeLanguageProfileId;
    languageProfileId =
      languageProfiles.find((lp) => lp.id === preferredLanguageId)?.id ??
      languageProfiles.find((lp) => lp.id === server.activeLanguageProfileId)?.id ??
      languageProfiles[0]?.id ??
      null;
  }

  const validTagIds = new Set(tags.map((t) => t.id));
  const rawDefaultTags = useAnime ? server.activeAnimeTags : server.activeTags;
  const selectedTags = rawDefaultTags.filter((id) => validTagIds.has(id));

  return {
    serverId: server.id,
    profileId,
    rootFolder,
    languageProfileId,
    tags: selectedTags,
  };
}

function serviceKindFor(mediaType: MediaRequestType): 'radarr' | 'sonarr' {
  return mediaType === 'movie' ? 'radarr' : 'sonarr';
}

function fourKMaskFor(mediaType: MediaRequestType): number {
  return (
    SEERR_PERMISSION.REQUEST_4K |
    (mediaType === 'movie' ? SEERR_PERMISSION.REQUEST_4K_MOVIE : SEERR_PERMISSION.REQUEST_4K_TV)
  );
}

function toPublicServer(server: NormalizedServiceServer): MediaRequestServerOption {
  return {
    id: server.id,
    name: server.name,
    is4k: server.is4k,
    isDefault: server.isDefault,
  };
}

export function createSeerrRequestOptions(
  ctx: SeerrTransport,
  deps: {
    readonly getViewerPermissions: (user: AuthUser) => Promise<number | null>;
    readonly listSeerrUsers?: () => Promise<ReadonlyArray<RawSeerrUser>>;
  },
): SeerrRequestOptionsService {
  const logger = { warn: ctx.logWarn };

  // Brief SWR caches for Seerr's `GET /api/v1/service/{radarr,sonarr}` endpoints
  // (`seerr-team/seerr`: `server/routes/service.ts`).
  const serviceListCache = createSwrCache<readonly NormalizedServiceServer[]>({
    freshMs: SERVICE_LIST_FRESH_MS,
    staleMs: SERVICE_LIST_STALE_MS,
    maxEntries: 4,
    logger,
    name: 'seerr:service-list',
  });

  const serviceDetailCache = createSwrCache<NormalizedServiceDetails>({
    freshMs: SERVICE_DETAIL_FRESH_MS,
    staleMs: SERVICE_DETAIL_STALE_MS,
    maxEntries: SERVICE_DETAIL_MAX_ENTRIES,
    logger,
    name: 'seerr:service-detail',
  });

  const animeCache = createSwrCache<boolean>({
    freshMs: ANIME_FRESH_MS,
    staleMs: ANIME_STALE_MS,
    maxEntries: ANIME_MAX_ENTRIES,
    logger,
    name: 'seerr:anime-flag',
  });

  async function listServices(kind: 'radarr' | 'sonarr'): Promise<readonly NormalizedServiceServer[]> {
    return serviceListCache.get(kind, async () => {
      const raw = await ctx.requestJson<RawSeerrServiceServer[]>(`/api/v1/service/${kind}`);
      if (!Array.isArray(raw)) {
        return [];
      }
      const normalized: NormalizedServiceServer[] = [];
      for (const entry of raw) {
        const parsed = normalizeServer(entry);
        if (parsed !== null) {
          normalized.push(parsed);
        }
      }
      return normalized;
    });
  }

  async function getServiceDetails(
    kind: 'radarr' | 'sonarr',
    server: NormalizedServiceServer,
  ): Promise<NormalizedServiceDetails> {
    return serviceDetailCache.get(`${kind}:${server.id}`, async () => {
      const raw = await ctx.requestJson<RawSeerrServiceDetails>(
        `/api/v1/service/${kind}/${server.id}`,
      );
      return normalizeServiceDetails(raw, server);
    });
  }

  async function detectIsAnime(mediaType: MediaRequestType, tmdbId: number): Promise<boolean> {
    try {
      return await animeCache.get(`${mediaType}:${tmdbId}`, async () => {
        const detail = await ctx.requestJson<RawSeerrDetailPayload>(
          `/api/v1/${mediaType}/${tmdbId}`,
        );
        return extractKeywords(detail).some((kw) => kw?.id === SEERR_ANIME_KEYWORD_ID);
      });
    } catch (err) {
      ctx.logWarn(
        { mediaType, tmdbId, err: err instanceof Error ? err.message : String(err) },
        'Failed to inspect Seerr keywords for anime detection',
      );
      return false;
    }
  }

  async function getRequestOptions(
    user: AuthUser,
    input: SeerrRequestOptionsInput,
  ): Promise<MediaRequestOptions> {
    if (!ctx.isConfigured) {
      return emptyOptions({ isAnime: false, canAdvanced: false, can4k: false });
    }

    const permissions = await deps.getViewerPermissions(user);
    if (permissions === null) {
      return emptyOptions({ isAnime: false, canAdvanced: false, can4k: false });
    }

    // Mirrors `seerr-team/seerr` (`MovieRequestModal.tsx`, `TvRequestModal.tsx`, `MediaRequest.ts`,
    // `AdvancedRequester/index.tsx`):
    // - `REQUEST_ADVANCED` or `MANAGE_REQUESTS` (or `ADMIN`) enables advanced request options.
    // - `MANAGE_USERS` or `MANAGE_REQUESTS` (or `ADMIN`) enables requesting on behalf of another user.
    // - `MANAGE_USERS` (or `ADMIN`) enables bypassing user quota (`ignoreQuota`).
    const canAdvanced = hasSeerrPermission(permissions, SEERR_ADVANCED_PERMISSION_MASK);
    const canRequestAsOtherUser = hasSeerrPermission(
      permissions,
      SEERR_REQUEST_AS_OTHER_USER_MASK,
    );
    const canBypassQuota = hasSeerrPermission(permissions, SEERR_BYPASS_QUOTA_MASK);
    const has4kPerm = hasSeerrPermission(permissions, fourKMaskFor(input.mediaType));
    const kind = serviceKindFor(input.mediaType);

    const [allServers, isAnime, rawUsers] = await Promise.all([
      listServices(kind),
      detectIsAnime(input.mediaType, input.tmdbId),
      canRequestAsOtherUser && deps.listSeerrUsers ? deps.listSeerrUsers() : Promise.resolve([]),
    ]);

    const homeLobbyUsers = input.homeLobbyUsers ?? [];
    const users: MediaRequestUserOption[] = [];
    if (canRequestAsOtherUser) {
      for (const rawUser of rawUsers) {
        const id = normalizePositiveId(rawUser.id);
        if (id === null) {
          continue;
        }
        const matched =
          homeLobbyUsers.length > 0 ? findMatchingHomeLobbyUser(rawUser, homeLobbyUsers) : undefined;
        users.push({
          id,
          displayName: formatSeerrUserDisplayName(rawUser, id),
          homeLobbyUserId: matched?.id ?? null,
          homeLobbyUsername: matched?.username ?? null,
        });
      }
      users.sort((a, b) =>
        a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }),
      );
    }

    const can4k = has4kPerm && allServers.some((s) => s.is4k);

    if (!canAdvanced) {
      return emptyOptions({
        isAnime,
        canAdvanced: false,
        can4k,
        canRequestAsOtherUser,
        canBypassQuota,
        users,
      });
    }

    const visibleServers = allServers.filter((s) => !s.is4k || can4k);
    if (visibleServers.length === 0) {
      return emptyOptions({
        isAnime,
        canAdvanced: true,
        can4k,
        canRequestAsOtherUser,
        canBypassQuota,
        users,
      });
    }

    let chosenServer: NormalizedServiceServer | undefined;
    if (input.serverId !== undefined) {
      chosenServer = visibleServers.find((s) => s.id === input.serverId);
      if (!chosenServer) {
        const existsAs4k = allServers.some((s) => s.id === input.serverId && s.is4k);
        if (existsAs4k && !can4k) {
          throw new MediaBackendRefusal(403, 'forbidden', 'You cannot request 4K');
        }
        throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid server selection');
      }
    } else if (input.is4k !== undefined) {
      chosenServer =
        visibleServers.find((s) => s.isDefault && s.is4k === input.is4k) ??
        visibleServers.find((s) => s.is4k === input.is4k) ??
        visibleServers[0];
    } else {
      chosenServer =
        visibleServers.find((s) => s.isDefault && !s.is4k) ??
        visibleServers.find((s) => !s.is4k) ??
        visibleServers.find((s) => s.isDefault) ??
        visibleServers[0];
    }

    if (!chosenServer) {
      return emptyOptions({
        isAnime,
        canAdvanced: true,
        can4k,
        canRequestAsOtherUser,
        canBypassQuota,
        users,
      });
    }

    const details = await getServiceDetails(kind, chosenServer);
    const selected = resolveSelectedDefaults(input.mediaType, details, isAnime);

    return {
      servers: visibleServers.map(toPublicServer),
      selected,
      profiles: [...details.profiles],
      rootFolders: [...details.rootFolders],
      languageProfiles: [...details.languageProfiles],
      tags: [...details.tags],
      isAnime,
      canAdvanced: true,
      can4k,
      canRequestAsOtherUser,
      canBypassQuota,
      users,
    };
  }

  async function validateAndResolveCreateOptions(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<ValidatedCreateOptions> {
    const hasAdvancedFields =
      input.serverId !== undefined ||
      input.profileId !== undefined ||
      input.rootFolder !== undefined ||
      input.languageProfileId !== undefined ||
      input.tags !== undefined;

    if (!hasAdvancedFields) {
      return { is4k: input.is4k === true };
    }

    const permissions = await deps.getViewerPermissions(user);
    const canAdvanced =
      permissions !== null && hasSeerrPermission(permissions, SEERR_ADVANCED_PERMISSION_MASK);

    // Non-advanced viewers have all override fields stripped, mirroring Seerr's `MediaRequest.ts`
    // where `useRequestedOptions` is gated on `REQUEST_ADVANCED | MANAGE_REQUESTS`.
    if (!canAdvanced) {
      return { is4k: input.is4k === true };
    }

    const kind = serviceKindFor(input.mediaType);
    const has4kPerm = hasSeerrPermission(permissions, fourKMaskFor(input.mediaType));
    const allServers = await listServices(kind);

    let targetServer: NormalizedServiceServer | undefined;
    let effectiveIs4k: boolean;

    if (input.serverId !== undefined) {
      const matched = allServers.find((s) => s.id === input.serverId);
      if (!matched) {
        throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid server selection');
      }
      if (matched.is4k && !has4kPerm) {
        throw new MediaBackendRefusal(403, 'forbidden', 'You cannot request 4K');
      }
      if (input.is4k !== undefined && input.is4k !== matched.is4k) {
        throw new MediaBackendRefusal(
          400,
          'invalid_request_options',
          'Selected server does not match 4K setting',
        );
      }
      targetServer = matched;
      effectiveIs4k = matched.is4k;
    } else {
      effectiveIs4k = input.is4k === true;
      targetServer =
        allServers.find((s) => s.isDefault && s.is4k === effectiveIs4k) ??
        allServers.find((s) => s.is4k === effectiveIs4k);
      if (!targetServer) {
        throw new MediaBackendRefusal(
          400,
          'invalid_request_options',
          'No matching server configured',
        );
      }
    }

    const needsDetails =
      input.profileId !== undefined ||
      input.rootFolder !== undefined ||
      (input.mediaType === 'tv' && input.languageProfileId !== undefined) ||
      input.tags !== undefined;

    let validatedTags: number[] | undefined;

    if (needsDetails) {
      const details = await getServiceDetails(kind, targetServer);

      if (
        input.profileId !== undefined &&
        !details.profiles.some((p) => p.id === input.profileId)
      ) {
        throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid quality profile');
      }

      if (
        input.rootFolder !== undefined &&
        !details.rootFolders.some((f) => f.path === input.rootFolder)
      ) {
        throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid root folder');
      }

      if (
        input.mediaType === 'tv' &&
        input.languageProfileId !== undefined &&
        !details.languageProfiles.some((lp) => lp.id === input.languageProfileId)
      ) {
        throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid language profile');
      }

      if (input.tags !== undefined) {
        const validTagIds = new Set(details.tags.map((t) => t.id));
        const deduped: number[] = [];
        const seen = new Set<number>();
        for (const tagId of input.tags) {
          if (!validTagIds.has(tagId)) {
            throw new MediaBackendRefusal(400, 'invalid_request_options', 'Invalid tag selection');
          }
          if (!seen.has(tagId)) {
            seen.add(tagId);
            deduped.push(tagId);
          }
        }
        validatedTags = deduped;
      }
    }

    return {
      is4k: effectiveIs4k,
      ...(input.serverId !== undefined ? { serverId: input.serverId } : {}),
      ...(input.profileId !== undefined ? { profileId: input.profileId } : {}),
      ...(input.rootFolder !== undefined ? { rootFolder: input.rootFolder } : {}),
      ...(input.mediaType === 'tv' && input.languageProfileId !== undefined
        ? { languageProfileId: input.languageProfileId }
        : {}),
      ...(validatedTags !== undefined ? { tags: validatedTags } : {}),
    };
  }

  return {
    getRequestOptions,
    validateAndResolveCreateOptions,
  };
}
