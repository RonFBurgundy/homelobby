import { createHash } from 'node:crypto';
import { z } from 'zod';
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
import { validateServiceUrl } from '../security/ssrf.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';

const API_TIMEOUT_MS = 10_000;
const CLIENT_NAME = 'HomeLobby';
const SERVICE_DEVICE_ID = 'homelobby-service';

export type JellyfinLogger = MediaBrowserLogger;

const QuickConnectInitiateSchema = z.object({
  Code: z.string().min(1).max(32),
  Secret: z.string().min(1).max(256),
});

const QuickConnectStateSchema = z.object({
  Authenticated: z.boolean(),
});

export type JellyfinLibraryItemType = MediaBrowserLibraryItemType;
export type JellyfinLibraryItem = MediaBrowserLibraryItem;
export type JellyfinLibraryPage = MediaBrowserLibraryPage;
export type JellyfinUser = MediaBrowserUser;
export type JellyfinSession = MediaBrowserSession;

export type JellyfinAuthResult =
  | { readonly status: 'ok'; readonly session: JellyfinSession }
  | { readonly status: 'invalid' };

export type JellyfinSystemInfo = MediaBrowserSystemInfo;

export interface JellyfinQuickConnectStart {
  readonly code: string;
  /** Server-side only: it redeems the approved Quick Connect. */
  readonly secret: string;
}

export interface JellyfinClient {
  /** Sign-in needs only the URL. The API key is needed for the user directory. */
  isConfigured(): boolean;
  hasApiKey(): boolean;
  authenticateByName(username: string, password: string): Promise<JellyfinAuthResult>;
  /** Best effort: resolves false (and logs) when Jellyfin did not confirm the logout. */
  logoutSession(accessToken: string, username: string): Promise<boolean>;
  listUsers(): Promise<JellyfinUser[]>;
  getSystemInfo(): Promise<JellyfinSystemInfo>;
  quickConnectEnabled(): Promise<boolean>;
  initiateQuickConnect(): Promise<JellyfinQuickConnectStart>;
  /** True once a signed-in Jellyfin device approved the code. */
  connectQuickConnect(secret: string): Promise<boolean>;
  authenticateWithQuickConnect(secret: string): Promise<JellyfinAuthResult>;
  /** One page of library items of the given types, with their provider ids. Needs the API key. */
  listLibraryItemsPage(options: {
    readonly startIndex: number;
    readonly limit: number;
    readonly types: readonly JellyfinLibraryItemType[];
  }): Promise<JellyfinLibraryPage>;
  /** The named items with their provider ids (unknown ids are simply absent). Needs the API key. */
  listItemsByIds(ids: readonly string[]): Promise<JellyfinLibraryItem[]>;
}

export interface CreateJellyfinClientOptions {
  readonly env: IntegrationEnv;
  readonly version: string;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: JellyfinLogger;
}

/** Jellyfin ids are GUIDs; some endpoints dash them and others do not. */
export function normalizeJellyfinId(id: string): string {
  return normalizeMediaBrowserId(id);
}

/** `<ServerId>:<UserId>`, the identity key shared by sign-in and the directory. */
export function jellyfinExternalId(serverId: string, userId: string): string {
  return `${normalizeJellyfinId(serverId)}:${normalizeJellyfinId(userId)}`;
}

/**
 * Builds the `Authorization: MediaBrowser ...` header. Values are URL-encoded and double-quoted;
 * `Token` is omitted for the login call.
 */
export function buildJellyfinAuthHeader(options: {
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

/** One device id per user so concurrent sign-ins do not evict each other's token. */
export function jellyfinDeviceId(username: string): string {
  const digest = createHash('sha256').update(username.toLowerCase()).digest('hex');
  return `homelobby-${digest.slice(0, 16)}`;
}

export function createJellyfinClient(options: CreateJellyfinClientOptions): JellyfinClient {
  const { env, version, fetchImpl = fetch, logger } = options;

  function hasApiKey(): boolean {
    return env.isSet('JELLYFIN_API_KEY');
  }

  function isConfigured(): boolean {
    return env.isSet('JELLYFIN_URL');
  }

  function baseUrl(): string {
    const raw = env.get('JELLYFIN_URL').replace(/\/+$/, '');
    const validation = validateServiceUrl(raw);
    if (!validation.ok) {
      throw new Error(`Invalid JELLYFIN_URL: ${validation.reason}`);
    }
    return raw;
  }

  async function send(
    path: string,
    init: { readonly method: 'GET' | 'POST'; readonly authorization: string; readonly body?: unknown },
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: init.authorization,
      Accept: 'application/json',
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return fetchImpl(`${baseUrl()}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  }

  function anonymousHeader(deviceId: string): string {
    return buildJellyfinAuthHeader({ deviceId, version });
  }

  function apiKeyHeader(): string {
    return buildJellyfinAuthHeader({
      deviceId: SERVICE_DEVICE_ID,
      version,
      token: env.get('JELLYFIN_API_KEY'),
    });
  }

  async function readAuthResult(response: Response): Promise<JellyfinAuthResult> {
    if (response.status === 401 || response.status === 403) {
      return { status: 'invalid' };
    }
    if (!response.ok) {
      throw new Error(`Jellyfin responded with status ${response.status}`);
    }
    const parsed = MediaBrowserAuthenticationResultSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error('Jellyfin returned an unexpected sign-in response');
    }
    return {
      status: 'ok',
      session: {
        user: toMediaBrowserUser(parsed.data.User),
        accessToken: parsed.data.AccessToken,
        serverId: normalizeJellyfinId(parsed.data.ServerId),
      },
    };
  }

  return {
    isConfigured,
    hasApiKey,

    async authenticateByName(username, password) {
      const response = await send('/Users/AuthenticateByName', {
        method: 'POST',
        authorization: anonymousHeader(jellyfinDeviceId(username)),
        body: { Username: username, Pw: password },
      });
      return readAuthResult(response);
    },

    async logoutSession(accessToken, username) {
      try {
        const response = await send('/Sessions/Logout', {
          method: 'POST',
          authorization: buildJellyfinAuthHeader({
            deviceId: jellyfinDeviceId(username),
            version,
            token: accessToken,
          }),
        });
        if (!response.ok) {
          logger?.warn({ status: response.status }, 'Jellyfin session logout was not confirmed');
          return false;
        }
        return true;
      } catch (error) {
        logger?.warn(
          { err: error instanceof Error ? error.message : 'Unknown error' },
          'Jellyfin session logout failed',
        );
        return false;
      }
    },

    async listUsers() {
      if (!hasApiKey()) {
        return [];
      }
      const response = await send('/Users', { method: 'GET', authorization: apiKeyHeader() });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      return parseMediaBrowserUserList(await response.json(), 'Jellyfin', logger);
    },

    async getSystemInfo() {
      const response = await send('/System/Info/Public', {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      const parsed = MediaBrowserSystemInfoSchema.safeParse(await response.json());
      if (!parsed.success) {
        throw new Error('Jellyfin returned an unexpected system info response');
      }
      return {
        serverId: normalizeJellyfinId(parsed.data.Id),
        serverName: parsed.data.ServerName ?? null,
        version: parsed.data.Version ?? null,
      };
    },

    async quickConnectEnabled() {
      const response = await send('/QuickConnect/Enabled', {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (!response.ok) {
        return false;
      }
      return (await response.json()) === true;
    },

    async initiateQuickConnect() {
      const response = await send('/QuickConnect/Initiate', {
        method: 'POST',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      const parsed = QuickConnectInitiateSchema.safeParse(await response.json());
      if (!parsed.success) {
        throw new Error('Jellyfin returned an unexpected Quick Connect response');
      }
      return { code: parsed.data.Code, secret: parsed.data.Secret };
    },

    async connectQuickConnect(secret) {
      const response = await send(`/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (response.status === 404 || response.status === 401) {
        return false;
      }
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      const parsed = QuickConnectStateSchema.safeParse(await response.json());
      return parsed.success && parsed.data.Authenticated;
    },

    async listLibraryItemsPage({ startIndex, limit, types }) {
      if (!hasApiKey()) {
        throw new Error('Jellyfin library listing needs JELLYFIN_API_KEY');
      }
      validatePageWindow(startIndex, limit, 'Jellyfin');
      const query = new URLSearchParams({
        recursive: 'true',
        includeItemTypes: types.join(','),
        fields: 'ProviderIds',
        enableImages: 'false',
        enableUserData: 'false',
        startIndex: String(startIndex),
        limit: String(limit),
      });
      const response = await send(`/Items?${query.toString()}`, {
        method: 'GET',
        authorization: apiKeyHeader(),
      });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      return parseMediaBrowserLibraryPage(await response.json(), 'Jellyfin', logger);
    },

    async listItemsByIds(ids) {
      if (!hasApiKey()) {
        throw new Error('Jellyfin item lookup needs JELLYFIN_API_KEY');
      }
      const wanted = [...new Set(ids.map(normalizeJellyfinId))].filter((id) => /^[0-9a-f]{32}$/.test(id));
      if (wanted.length === 0) return [];
      const query = new URLSearchParams({
        ids: wanted.join(','),
        fields: 'ProviderIds',
        enableImages: 'false',
        enableUserData: 'false',
      });
      const response = await send(`/Items?${query.toString()}`, {
        method: 'GET',
        authorization: apiKeyHeader(),
      });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      const page = LibraryPageSchema.safeParse(await response.json());
      if (!page.success) {
        throw new Error('Jellyfin returned an unexpected item list');
      }
      const items: JellyfinLibraryItem[] = [];
      for (const entry of page.data.Items) {
        const parsed = LibraryItemSchema.safeParse(entry);
        if (!parsed.success) continue;
        const providerIds: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed.data.ProviderIds ?? {})) {
          const trimmed = value?.trim() ?? '';
          if (trimmed.length > 0) providerIds[key.toLowerCase()] = trimmed;
        }
        const albumArtist = parsed.data.AlbumArtist?.trim() ?? '';
        items.push({
          id: normalizeJellyfinId(parsed.data.Id),
          name: parsed.data.Name,
          type: parsed.data.Type,
          year: parsed.data.ProductionYear ?? null,
          albumArtist: albumArtist.length > 0 ? albumArtist : null,
          providerIds,
        });
      }
      return items;
    },

    async authenticateWithQuickConnect(secret) {
      const response = await send('/Users/AuthenticateWithQuickConnect', {
        method: 'POST',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
        body: { Secret: secret },
      });
      return readAuthResult(response);
    },
  };
}
