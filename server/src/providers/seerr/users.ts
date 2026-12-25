import type { AuthUser } from '@homelobby/shared';
import type { AccountLinkResult } from '../types.js';
import { SEERR_USERS_PATH, type SeerrTransport } from './transport.js';
import type { RawSeerrUser } from './types.js';

const USER_CACHE_TTL_MS = 5 * 60 * 1000;

export interface SeerrUsers {
  resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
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

function findMatchingSeerrUserId(
  users: ReadonlyArray<RawSeerrUser>,
  user: AuthUser,
): number | undefined {
  const matchByPlexId = users.find(
    (entry) =>
      entry.plexId !== undefined &&
      entry.plexId !== null &&
      String(entry.plexId) === user.plexUserId,
  );
  if (matchByPlexId?.id) {
    return matchByPlexId.id;
  }

  const jellyfinUserId = jellyfinUserIdOf(user);
  if (jellyfinUserId !== null) {
    const matchByJellyfinId = users.find(
      (entry) =>
        typeof entry.jellyfinUserId === 'string' &&
        entry.jellyfinUserId.replace(/-/g, '').toLowerCase() === jellyfinUserId,
    );
    if (matchByJellyfinId?.id) {
      return matchByJellyfinId.id;
    }
  }

  if (user.email && user.emailVerified === true) {
    const lowerEmail = user.email.toLowerCase();
    const matchByEmail = users.find(
      (entry) => typeof entry.email === 'string' && entry.email.toLowerCase() === lowerEmail,
    );
    if (matchByEmail?.id) {
      return matchByEmail.id;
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
  return matchByUsername?.id;
}

export function createSeerrUsers(ctx: SeerrTransport): SeerrUsers {
  let cachedUsers: RawSeerrUser[] | null = null;
  let cachedUsersAtMs = 0;

  async function loadSeerrUsers(forceRefresh: boolean): Promise<ReadonlyArray<RawSeerrUser> | null> {
    const now = Date.now();
    if (!forceRefresh && cachedUsers && now - cachedUsersAtMs <= USER_CACHE_TTL_MS) {
      return cachedUsers;
    }
    try {
      const payload = await ctx.requestJson<{ results?: RawSeerrUser[] }>(SEERR_USERS_PATH, {
        searchParams: { take: '1000' },
      });
      cachedUsers = Array.isArray(payload.results) ? payload.results : [];
      cachedUsersAtMs = now;
      return cachedUsers;
    } catch (error) {
      ctx.logWarn(
        { error: error instanceof Error ? error.message : String(error) },
        'Failed to load Seerr users',
      );
      return null;
    }
  }

  async function importFromPlex(user: AuthUser): Promise<number | undefined> {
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
      const importedMatch = findMatchingSeerrUserId(importedList, user);
      if (importedMatch !== undefined) {
        return importedMatch;
      }

      const reloaded = await loadSeerrUsers(true);
      if (reloaded) {
        return findMatchingSeerrUserId(reloaded, user);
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

  async function resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined> {
    const wasFresh = cachedUsers === null || Date.now() - cachedUsersAtMs > USER_CACHE_TTL_MS;
    const users = await loadSeerrUsers(false);
    if (!users) {
      return undefined;
    }

    const initialMatch = findMatchingSeerrUserId(users, user);
    if (initialMatch !== undefined) {
      return initialMatch;
    }

    // If the cache wasn't just fetched, force-refresh once in case the user was recently added.
    if (!wasFresh) {
      const refreshed = await loadSeerrUsers(true);
      if (refreshed) {
        const refreshedMatch = findMatchingSeerrUserId(refreshed, user);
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
      if (imported !== undefined) {
        return { service: 'seerr', status: 'created', identity: seerrIdentity(imported) };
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

  return {
    resolveSeerrUserId,
    ensureAccount,
  };
}
