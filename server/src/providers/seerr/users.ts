import type { AuthUser } from '@homelobby/shared';
import type { AccountLinkResult } from '../types.js';
import { SEERR_USERS_PATH, type SeerrTransport } from './transport.js';
import type { RawSeerrUser } from './types.js';

const USER_CACHE_TTL_MS = 5 * 60 * 1000;

export interface SeerrUsers {
  resolveSeerrUser(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<RawSeerrUser | undefined>;
  resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
  resolveSeerrUserIdStrict(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
  listSeerrUsers(opts?: { readonly forceRefresh?: boolean }): Promise<ReadonlyArray<RawSeerrUser>>;
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
}

/**
 * The media-server user id from a `jellyfin:<ServerId>:<UserId>` or `emby:<ServerId>:<UserId>` subject,
 * normalised; else null. Seerr keeps both Jellyfin and Emby user ids in `jellyfinUserId`.
 */
function jellyfinUserIdOf(user: AuthUser): string | null {
  if ((user.authProvider !== 'jellyfin' && user.authProvider !== 'emby') || !user.subject) {
    return null;
  }
  const id = user.subject.split(':')[2];
  return id ? id.replace(/-/g, '').toLowerCase() : null;
}

function findMatchingSeerrUser(
  users: ReadonlyArray<RawSeerrUser>,
  user: AuthUser,
): RawSeerrUser | undefined {
  const matchByPlexId = users.find(
    (entry) =>
      entry.plexId !== undefined &&
      entry.plexId !== null &&
      String(entry.plexId) === user.plexUserId,
  );
  if (matchByPlexId?.id) {
    return matchByPlexId;
  }

  const jellyfinUserId = jellyfinUserIdOf(user);
  if (jellyfinUserId !== null) {
    const matchByJellyfinId = users.find(
      (entry) =>
        typeof entry.jellyfinUserId === 'string' &&
        entry.jellyfinUserId.replace(/-/g, '').toLowerCase() === jellyfinUserId,
    );
    if (matchByJellyfinId?.id) {
      return matchByJellyfinId;
    }
  }

  if (user.email && user.emailVerified === true) {
    const lowerEmail = user.email.toLowerCase();
    const matchByEmail = users.find(
      (entry) => typeof entry.email === 'string' && entry.email.toLowerCase() === lowerEmail,
    );
    if (matchByEmail?.id) {
      return matchByEmail;
    }
  }

  // A Plex username must never claim a Seerr account for someone who signed in elsewhere.
  if (user.plexUserId === null) {
    return undefined;
  }
  const lowerName = user.username.toLowerCase();
  const matchByUsername = users.find(
    (entry) =>
      typeof entry.plexUsername === 'string' && entry.plexUsername.toLowerCase() === lowerName,
  );
  return matchByUsername?.id ? matchByUsername : undefined;
}

export function findMatchingHomeLobbyUser(
  rawUser: RawSeerrUser,
  homeLobbyUsers: ReadonlyArray<AuthUser>,
): AuthUser | undefined {
  if (rawUser.plexId !== undefined && rawUser.plexId !== null) {
    const plexIdStr = String(rawUser.plexId);
    const byPlexId = homeLobbyUsers.find((u) => u.plexUserId === plexIdStr);
    if (byPlexId) {
      return byPlexId;
    }
  }

  if (typeof rawUser.jellyfinUserId === 'string' && rawUser.jellyfinUserId.length > 0) {
    const normalized = rawUser.jellyfinUserId.replace(/-/g, '').toLowerCase();
    const byJellyfin = homeLobbyUsers.find((u) => jellyfinUserIdOf(u) === normalized);
    if (byJellyfin) {
      return byJellyfin;
    }
  }

  if (typeof rawUser.email === 'string' && rawUser.email.length > 0) {
    const lowerEmail = rawUser.email.toLowerCase();
    const byEmail = homeLobbyUsers.find(
      (u) => u.emailVerified === true && u.email !== null && u.email.toLowerCase() === lowerEmail,
    );
    if (byEmail) {
      return byEmail;
    }
  }

  if (typeof rawUser.plexUsername === 'string' && rawUser.plexUsername.length > 0) {
    const lowerName = rawUser.plexUsername.toLowerCase();
    return homeLobbyUsers.find(
      (u) => u.plexUserId !== null && u.username.toLowerCase() === lowerName,
    );
  }

  return undefined;
}

export function createSeerrUsers(ctx: SeerrTransport): SeerrUsers {
  let cachedUsers: RawSeerrUser[] | null = null;
  let cachedUsersAtMs = 0;

  async function fetchSeerrUsers(forceRefresh: boolean): Promise<ReadonlyArray<RawSeerrUser>> {
    const now = Date.now();
    if (!forceRefresh && cachedUsers && now - cachedUsersAtMs <= USER_CACHE_TTL_MS) {
      return cachedUsers;
    }
    const payload = await ctx.requestJson<{ results?: RawSeerrUser[] }>(SEERR_USERS_PATH, {
      searchParams: { take: '1000' },
    });
    cachedUsers = Array.isArray(payload.results) ? payload.results : [];
    cachedUsersAtMs = now;
    return cachedUsers;
  }

  async function loadSeerrUsers(forceRefresh: boolean): Promise<ReadonlyArray<RawSeerrUser> | null> {
    try {
      return await fetchSeerrUsers(forceRefresh);
    } catch (error) {
      ctx.logWarn(
        { error: error instanceof Error ? error.message : String(error) },
        'Failed to load Seerr users',
      );
      return null;
    }
  }

  async function importFromPlex(user: AuthUser): Promise<RawSeerrUser | undefined> {
    const plexUserId = user.plexUserId;
    if (!plexUserId || plexUserId.trim().length === 0) {
      return undefined;
    }
    try {
      const imported = await ctx.requestJson<RawSeerrUser[] | { results?: RawSeerrUser[] }>(
        '/api/v1/user/import-from-plex',
        {
          method: 'POST',
          body: { plexIds: [plexUserId] },
        },
      );
      cachedUsers = null;
      cachedUsersAtMs = 0;

      const importedList = Array.isArray(imported)
        ? imported
        : Array.isArray(imported?.results)
          ? imported.results
          : [];
      const importedMatch = findMatchingSeerrUser(importedList, user);
      if (importedMatch !== undefined) {
        return importedMatch;
      }

      const reloaded = await loadSeerrUsers(true);
      if (reloaded) {
        return findMatchingSeerrUser(reloaded, user);
      }
    } catch (error) {
      ctx.logWarn(
        {
          plexUserId,
          error: error instanceof Error ? error.message : String(error),
        },
        'Seerr import-from-plex failed',
      );
    }
    return undefined;
  }

  async function resolveSeerrUser(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<RawSeerrUser | undefined> {
    const wasFresh = cachedUsers === null || Date.now() - cachedUsersAtMs > USER_CACHE_TTL_MS;
    const users = await loadSeerrUsers(false);
    if (!users) {
      return undefined;
    }

    const initialMatch = findMatchingSeerrUser(users, user);
    if (initialMatch !== undefined) {
      return initialMatch;
    }

    // If the cache wasn't just fetched, force-refresh once in case the user was recently added.
    if (!wasFresh) {
      const refreshed = await loadSeerrUsers(true);
      if (refreshed) {
        const refreshedMatch = findMatchingSeerrUser(refreshed, user);
        if (refreshedMatch !== undefined) {
          return refreshedMatch;
        }
      }
    }

    // Auto-import verified Plex server members into Seerr on demand so requests/issues
    // are attributed to the actual user instead of falling back to the admin API key owner.
    if (opts?.autoImport === true) {
      return importFromPlex(user);
    }

    return undefined;
  }

  async function resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined> {
    const match = await resolveSeerrUser(user, opts);
    return match?.id;
  }

  async function resolveSeerrUserIdStrict(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined> {
    const wasFresh = cachedUsers === null || Date.now() - cachedUsersAtMs > USER_CACHE_TTL_MS;
    const users = await fetchSeerrUsers(false);
    const initialMatch = findMatchingSeerrUser(users, user);
    if (initialMatch?.id !== undefined) {
      return initialMatch.id;
    }

    if (!wasFresh) {
      const refreshed = await fetchSeerrUsers(true);
      const refreshedMatch = findMatchingSeerrUser(refreshed, user);
      if (refreshedMatch?.id !== undefined) {
        return refreshedMatch.id;
      }
    }

    if (opts?.autoImport === true) {
      const imported = await importFromPlex(user);
      return imported?.id;
    }

    return undefined;
  }

  function seerrIdentity(seerrUserId: number): NonNullable<AccountLinkResult['identity']> {
    const raw = cachedUsers?.find((entry) => entry.id === seerrUserId);
    const username = raw?.plexUsername ?? raw?.username ?? raw?.displayName ?? undefined;
    const email = raw?.email ?? undefined;
    return {
      externalId: String(seerrUserId),
      ...(username ? { username } : {}),
      ...(email ? { email } : {}),
    };
  }

  async function ensureAccount(user: AuthUser): Promise<AccountLinkResult> {
    if (!ctx.isConfigured) {
      return { service: 'seerr', status: 'unavailable' };
    }
    try {
      const existing = await resolveSeerrUserId(user);
      if (existing !== undefined) {
        return { service: 'seerr', status: 'linked', identity: seerrIdentity(existing) };
      }
      const imported = await importFromPlex(user);
      if (imported?.id !== undefined) {
        return { service: 'seerr', status: 'created', identity: seerrIdentity(imported.id) };
      }
      return {
        service: 'seerr',
        status: 'failed',
        detail: 'Seerr did not return the imported user',
      };
    } catch (error) {
      return {
        service: 'seerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function listSeerrUsers(
    opts?: { readonly forceRefresh?: boolean },
  ): Promise<ReadonlyArray<RawSeerrUser>> {
    const users = await loadSeerrUsers(opts?.forceRefresh === true);
    return users ?? [];
  }

  return {
    resolveSeerrUser,
    resolveSeerrUserId,
    resolveSeerrUserIdStrict,
    listSeerrUsers,
    ensureAccount,
  };
}
