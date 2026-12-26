import type { AuthUser, MediaBackendViewerCapabilities } from '@homelobby/shared';
import { createSwrCache } from '../../lib/swrCache.js';
import type { SeerrTransport } from './transport.js';
import type { RawSeerrArrServer } from './types.js';
import type { SeerrUsers } from './users.js';

const SERVERS_4K_FRESH_MS = 10 * 60 * 1000;
const SERVERS_4K_STALE_MS = 20 * 60 * 1000;
const VIEWER_PERM_FRESH_MS = 60 * 1000;
const VIEWER_PERM_STALE_MS = 2 * 60 * 1000;
const VIEWER_PERM_MAX_ENTRIES = 256;

/**
 * Seerr / Overseerr / Jellyseerr permission bitmask values.
 * Source: `seerr-team/seerr` (`server/lib/permissions.ts`).
 * `ADMIN` grants all permissions per Seerr's `hasPermission` semantics.
 */
export const SEERR_PERMISSION = {
  NONE: 0,
  ADMIN: 2,
  MANAGE_USERS: 8,
  MANAGE_REQUESTS: 16,
  REQUEST_4K: 1024,
  REQUEST_4K_MOVIE: 2048,
  REQUEST_4K_TV: 4096,
  REQUEST_ADVANCED: 8192,
} as const;

export const SEERR_ADVANCED_PERMISSION_MASK =
  SEERR_PERMISSION.REQUEST_ADVANCED | SEERR_PERMISSION.MANAGE_REQUESTS;

export const SEERR_REQUEST_AS_OTHER_USER_MASK =
  SEERR_PERMISSION.MANAGE_USERS | SEERR_PERMISSION.MANAGE_REQUESTS;

export const SEERR_BYPASS_QUOTA_MASK = SEERR_PERMISSION.MANAGE_USERS;

export function hasSeerrPermission(permissions: number, requiredAnyMask: number): boolean {
  if (!Number.isFinite(permissions) || permissions <= 0) {
    return false;
  }
  if ((permissions & SEERR_PERMISSION.ADMIN) !== 0) {
    return true;
  }
  return (permissions & requiredAnyMask) !== 0;
}

export interface SeerrCapabilities {
  getViewerPermissions(user: AuthUser): Promise<number | null>;
  getViewer4kCapabilities(user: AuthUser): Promise<MediaBackendViewerCapabilities>;
}

export function createSeerrCapabilities(
  ctx: SeerrTransport,
  deps: { readonly resolveSeerrUser: SeerrUsers['resolveSeerrUser'] },
): SeerrCapabilities {
  const logger = { warn: ctx.logWarn };
  const servers4kCache = createSwrCache<boolean>({
    freshMs: SERVERS_4K_FRESH_MS,
    staleMs: SERVERS_4K_STALE_MS,
    maxEntries: 4,
    logger,
    name: 'seerr:4k-servers',
  });
  const viewerPermCache = createSwrCache<number | null>({
    freshMs: VIEWER_PERM_FRESH_MS,
    staleMs: VIEWER_PERM_STALE_MS,
    maxEntries: VIEWER_PERM_MAX_ENTRIES,
    logger,
    name: 'seerr:viewer-permissions',
  });

  async function has4kServer(kind: 'radarr' | 'sonarr'): Promise<boolean> {
    try {
      return await servers4kCache.get(kind, async () => {
        const servers = await ctx.requestJson<RawSeerrArrServer[]>(`/api/v1/settings/${kind}`);
        return Array.isArray(servers) && servers.some((entry) => entry?.is4k === true);
      });
    } catch (err) {
      ctx.logWarn(
        { kind, err: err instanceof Error ? err.message : String(err) },
        'Failed to check Seerr 4K server configuration',
      );
      return false;
    }
  }

  async function getViewerPermissions(user: AuthUser): Promise<number | null> {
    try {
      return await viewerPermCache.get(String(user.id), async () => {
        const seerrUser = await deps.resolveSeerrUser(user);
        if (!seerrUser) {
          return null;
        }
        return typeof seerrUser.permissions === 'number' && Number.isFinite(seerrUser.permissions)
          ? seerrUser.permissions
          : 0;
      });
    } catch (err) {
      ctx.logWarn(
        { userId: user.id, err: err instanceof Error ? err.message : String(err) },
        'Failed to resolve Seerr viewer permissions',
      );
      return null;
    }
  }

  async function getViewer4kCapabilities(
    user: AuthUser,
  ): Promise<MediaBackendViewerCapabilities> {
    if (!ctx.isConfigured) {
      return { request4kMovie: false, request4kTv: false };
    }
    const [has4kRadarr, has4kSonarr, permissions] = await Promise.all([
      has4kServer('radarr'),
      has4kServer('sonarr'),
      getViewerPermissions(user),
    ]);
    if (permissions === null) {
      return { request4kMovie: false, request4kTv: false };
    }
    return {
      request4kMovie:
        has4kRadarr &&
        hasSeerrPermission(
          permissions,
          SEERR_PERMISSION.REQUEST_4K | SEERR_PERMISSION.REQUEST_4K_MOVIE,
        ),
      request4kTv:
        has4kSonarr &&
        hasSeerrPermission(
          permissions,
          SEERR_PERMISSION.REQUEST_4K | SEERR_PERMISSION.REQUEST_4K_TV,
        ),
    };
  }

  return {
    getViewerPermissions,
    getViewer4kCapabilities,
  };
}
