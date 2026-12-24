import { embyExternalId, type EmbyClient } from '../../providers/emby.js';
import { jellyfinExternalId, type JellyfinClient } from '../../providers/jellyfin.js';
import type { PlexAuthClient } from '../plexAuth.js';
import type {
  DirectoryUser,
  UserDirectoryAdapter,
  UserDirectoryLogger,
  UserDirectoryRegistry,
} from './types.js';

export type {
  DirectoryUser,
  UserDirectoryAdapter,
  UserDirectoryLogger,
  UserDirectoryRegistry,
} from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

export function createUserDirectory(
  initial: readonly UserDirectoryAdapter[] = [],
  logger?: UserDirectoryLogger,
): UserDirectoryRegistry {
  const adapters = new Map<string, UserDirectoryAdapter>();

  const registry: UserDirectoryRegistry = {
    register(adapter) {
      if (!SOURCE_ID.test(adapter.source)) {
        throw new Error(`Invalid user directory source: ${adapter.source}`);
      }
      if (adapters.has(adapter.source)) {
        throw new Error(`Duplicate user directory source: ${adapter.source}`);
      }
      adapters.set(adapter.source, adapter);
    },
    listAdapters: () => [...adapters.values()],
    async listUsers(): Promise<DirectoryUser[]> {
      const registered = [...adapters.values()];
      const settled = await Promise.allSettled(
        registered.map(async (adapter) => ({
          source: adapter.source,
          users: await adapter.listUsers(),
        })),
      );

      const results: DirectoryUser[] = [];
      for (let i = 0; i < settled.length; i++) {
        const outcome = settled[i];
        const adapter = registered[i];
        if (!outcome || !adapter) continue;
        if (outcome.status === 'fulfilled') {
          results.push(...outcome.value.users);
        } else {
          const message =
            outcome.reason instanceof Error ? outcome.reason.message : 'Unknown error';
          if (logger) {
            logger.warn(
              { source: adapter.source, err: message },
              'User directory adapter failed',
            );
          } else {
            throw outcome.reason;
          }
        }
      }
      return results;
    },
  };

  for (const adapter of initial) {
    registry.register(adapter);
  }

  return registry;
}

export function createPlexUserDirectoryAdapter(plexAuth: PlexAuthClient): UserDirectoryAdapter {
  return {
    source: 'plex',
    async listUsers(): Promise<DirectoryUser[]> {
      const profiles = await plexAuth.listDirectoryUsers();
      return profiles.map((profile) => ({
        externalId: profile.plexUserId,
        username: profile.username,
        email: profile.email,
        thumb: profile.thumb,
        source: 'plex',
      }));
    },
  };
}

/**
 * Lists Jellyfin users through the dashboard API key. The id matches the sign-in identity
 * (`<ServerId>:<UserId>`), so per-user pre-grants apply before the first sign-in. Disabled users
 * are skipped; hidden users are listed because hiding only affects Jellyfin's login screen.
 */
export function createJellyfinUserDirectoryAdapter(client: JellyfinClient): UserDirectoryAdapter {
  return {
    source: 'jellyfin',
    async listUsers(): Promise<DirectoryUser[]> {
      if (!client.isConfigured() || !client.hasApiKey()) {
        return [];
      }
      const [info, users] = await Promise.all([client.getSystemInfo(), client.listUsers()]);
      return users
        .filter((user) => !user.isDisabled)
        .map((user) => ({
          externalId: jellyfinExternalId(info.serverId, user.id),
          username: user.name,
          email: null,
          thumb: null,
          source: 'jellyfin',
        }));
    },
  };
}

/**
 * Lists Emby users through the API key. The id matches the sign-in identity (`<ServerId>:<UserId>`), so
 * per-user pre-grants apply before the first sign-in. Disabled users are skipped.
 */
export function createEmbyUserDirectoryAdapter(client: EmbyClient): UserDirectoryAdapter {
  return {
    source: 'emby',
    async listUsers(): Promise<DirectoryUser[]> {
      if (!client.isConfigured() || !client.hasApiKey()) {
        return [];
      }
      const [info, users] = await Promise.all([client.getSystemInfo(), client.listUsers()]);
      return users
        .filter((user) => !user.isDisabled)
        .map((user) => ({
          externalId: embyExternalId(info.serverId, user.id),
          username: user.name,
          email: null,
          thumb: null,
          source: 'emby',
        }));
    },
  };
}
