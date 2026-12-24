import { createHash } from 'node:crypto';
import { validateServiceUrl } from '../security/ssrf.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import {
  MediaBrowserAuthenticationResultSchema,
  MediaBrowserSystemInfoSchema,
  normalizeMediaBrowserId,
  parseMediaBrowserLibraryPage,
  parseMediaBrowserUserList,
  toMediaBrowserUser,
  validatePageWindow,
  type MediaBrowserLibraryItem,
  type MediaBrowserLibraryItemType,
  type MediaBrowserLibraryPage,
  type MediaBrowserLogger,
  type MediaBrowserSession,
  type MediaBrowserSystemInfo,
  type MediaBrowserUser,
} from './mediaBrowser.js';

const API_TIMEOUT_MS = 10_000;
const CLIENT_NAME = 'HomeLobby';
const SERVICE_DEVICE_ID = 'homelobby-service';
/** Emby documents its REST API under `/emby`; 4.10 also answers without it, older servers may not. */
const API_PREFIX = '/emby';

export type EmbyLogger = MediaBrowserLogger;
export type EmbyLibraryItemType = MediaBrowserLibraryItemType;
export type EmbyLibraryItem = MediaBrowserLibraryItem;
export type EmbyLibraryPage = MediaBrowserLibraryPage;
export type EmbyUser = MediaBrowserUser;
export type EmbySession = MediaBrowserSession;
export type EmbySystemInfo = MediaBrowserSystemInfo;

export type EmbyAuthResult =
  | { readonly status: 'ok'; readonly session: EmbySession }
  | { readonly status: 'invalid' };

export interface EmbyClient {
  /** Sign-in needs only the URL. The API key is needed for the user directory and the library index. */
  isConfigured(): boolean;
  hasApiKey(): boolean;
  authenticateByName(username: string, password: string): Promise<EmbyAuthResult>;
  /** Best effort: resolves false (and logs) when Emby did not confirm the logout. */
  logoutSession(accessToken: string, username: string): Promise<boolean>;
  listUsers(): Promise<EmbyUser[]>;
  getSystemInfo(): Promise<EmbySystemInfo>;
  /** One page of library items of the given types, with their provider ids. Needs the API key. */
  listLibraryItemsPage(options: {
    readonly startIndex: number;
    readonly limit: number;
    readonly types: readonly EmbyLibraryItemType[];
  }): Promise<EmbyLibraryPage>;
}

export interface CreateEmbyClientOptions {
  readonly env: IntegrationEnv;
  readonly version: string;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: EmbyLogger;
}

/** `<ServerId>:<UserId>`, the identity key shared by sign-in and the directory. */
export function embyExternalId(serverId: string, userId: string): string {
  return `${normalizeMediaBrowserId(serverId)}:${normalizeMediaBrowserId(userId)}`;
}

/**
 * Builds the `X-Emby-Authorization: MediaBrowser ...` value. Values are URL-encoded and double-quoted;
 * `Token` is omitted for the login call.
 */
export function buildEmbyAuthHeader(options: {
  readonly deviceId: string;
  readonly version: string;
  readonly token?: string;
}): string {
  const parts = [
    `Client="${encodeURIComponent(CLIENT_NAME)}"`,
    `Device="${encodeURIComponent(CLIENT_NAME)}"`,
    `DeviceId="${encodeURIComponent(options.deviceId)}"`,
    `Version="${encodeURIComponent(options.version)}"`,
  ];
  if (options.token !== undefined) {
    parts.push(`Token="${encodeURIComponent(options.token)}"`);
  }
  return `MediaBrowser ${parts.join(', ')}`;
}

/** One device id per user: Emby keeps one token per device, so concurrent sign-ins must not evict each other. */
export function embyDeviceId(username: string): string {
  const digest = createHash('sha256').update(username.toLowerCase()).digest('hex');
  return `homelobby-${digest.slice(0, 16)}`;
}

export function createEmbyClient(options: CreateEmbyClientOptions): EmbyClient {
  const { env, version, fetchImpl = fetch, logger } = options;

  function hasApiKey(): boolean {
    return env.isSet('EMBY_API_KEY');
  }

  function isConfigured(): boolean {
    return env.isSet('EMBY_URL');
  }

  function baseUrl(): string {
    const raw = env.get('EMBY_URL').replace(/\/+$/, '');
    const validation = validateServiceUrl(raw);
    if (!validation.ok) {
      throw new Error(`Invalid EMBY_URL: ${validation.reason}`);
    }
    return raw;
  }

  async function send(
    path: string,
    init: {
      readonly method: 'GET' | 'POST';
      readonly authorization: string;
      /** Sent as `X-Emby-Token` (API key or a user's own token). */
      readonly token?: string;
      readonly body?: unknown;
    },
  ): Promise<Response> {
    const headers: Record<string, string> = {
      'X-Emby-Authorization': init.authorization,
      Accept: 'application/json',
    };
    if (init.token !== undefined) {
      headers['X-Emby-Token'] = init.token;
    }
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetchImpl(`${baseUrl()}${API_PREFIX}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  }

  function anonymousHeader(deviceId: string): string {
    return buildEmbyAuthHeader({ deviceId, version });
  }

  return {
    isConfigured,
    hasApiKey,

    async authenticateByName(username, password) {
      const response = await send('/Users/AuthenticateByName', {
        method: 'POST',
        authorization: anonymousHeader(embyDeviceId(username)),
        body: { Username: username, Pw: password },
      });
      // Emby answers a wrong password, an unknown user and a user with no local password with 401.
      if (response.status === 401 || response.status === 403) {
        return { status: 'invalid' };
      }
      if (!response.ok) {
        throw new Error(`Emby responded with status ${response.status}`);
      }
      const parsed = MediaBrowserAuthenticationResultSchema.safeParse(await response.json());
      if (!parsed.success) {
        throw new Error('Emby returned an unexpected sign-in response');
      }
      return {
        status: 'ok',
        session: {
          user: toMediaBrowserUser(parsed.data.User),
          accessToken: parsed.data.AccessToken,
          serverId: normalizeMediaBrowserId(parsed.data.ServerId),
        },
      };
    },

    async logoutSession(accessToken, username) {
      try {
        const response = await send('/Sessions/Logout', {
          method: 'POST',
          authorization: buildEmbyAuthHeader({ deviceId: embyDeviceId(username), version }),
          token: accessToken,
        });
        if (!response.ok) {
          logger?.warn({ status: response.status }, 'Emby session logout was not confirmed');
          return false;
        }
        return true;
      } catch (error) {
        logger?.warn(
          { err: error instanceof Error ? error.message : 'Unknown error' },
          'Emby session logout failed',
        );
        return false;
      }
    },

    async listUsers() {
      if (!hasApiKey()) {
        return [];
      }
      const response = await send('/Users', {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
        token: env.get('EMBY_API_KEY'),
      });
      if (!response.ok) {
        throw new Error(`Emby responded with status ${response.status}`);
      }
      return parseMediaBrowserUserList(await response.json(), 'Emby', logger);
    },

    async getSystemInfo() {
      const response = await send('/System/Info/Public', {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (!response.ok) {
        throw new Error(`Emby responded with status ${response.status}`);
      }
      const parsed = MediaBrowserSystemInfoSchema.safeParse(await response.json());
      if (!parsed.success) {
        throw new Error('Emby returned an unexpected system info response');
      }
      return {
        serverId: normalizeMediaBrowserId(parsed.data.Id),
        serverName: parsed.data.ServerName ?? null,
        version: parsed.data.Version ?? null,
      };
    },

    async listLibraryItemsPage({ startIndex, limit, types }) {
      if (!hasApiKey()) {
        throw new Error('Emby library listing needs EMBY_API_KEY');
      }
      validatePageWindow(startIndex, limit, 'Emby');
      const query = new URLSearchParams({
        Recursive: 'true',
        IncludeItemTypes: types.join(','),
        Fields: 'ProviderIds',
        EnableImages: 'false',
        EnableUserData: 'false',
        StartIndex: String(startIndex),
        Limit: String(limit),
      });
      const response = await send(`/Items?${query.toString()}`, {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
        token: env.get('EMBY_API_KEY'),
      });
      if (!response.ok) {
        throw new Error(`Emby responded with status ${response.status}`);
      }
      return parseMediaBrowserLibraryPage(await response.json(), 'Emby', logger);
    },
  };
}
