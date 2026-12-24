import { createHash } from 'node:crypto';
import { z } from 'zod';
import { validateServiceUrl } from '../security/ssrf.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';

const API_TIMEOUT_MS = 10_000;
const CLIENT_NAME = 'HomeLobby';
const SERVICE_DEVICE_ID = 'homelobby-service';

export interface JellyfinLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/** Only the fields Home Lobby uses. Filesystem fields such as `Path` are never read or passed on. */
const PolicySchema = z.object({
  IsAdministrator: z.boolean().optional().default(false),
  IsDisabled: z.boolean().optional().default(false),
  IsHidden: z.boolean().optional().default(false),
});

const UserDtoSchema = z.object({
  Id: z.string().min(1).max(64),
  Name: z.string().min(1).max(256),
  Policy: PolicySchema.optional(),
});

const AuthenticationResultSchema = z.object({
  User: UserDtoSchema,
  AccessToken: z.string().min(1),
  ServerId: z.string().min(1).max(64),
});

const SystemInfoSchema = z.object({
  Id: z.string().min(1).max(64),
  ServerName: z.string().max(256).optional(),
  Version: z.string().max(64).optional(),
});

const QuickConnectInitiateSchema = z.object({
  Code: z.string().min(1).max(32),
  Secret: z.string().min(1).max(256),
});

const QuickConnectStateSchema = z.object({
  Authenticated: z.boolean(),
});

/**
 * One library item, reduced to the whitelist Home Lobby indexes. `Path` and every other upstream
 * field are dropped here, so a raw Jellyfin item never reaches the index or the browser.
 */
const LibraryItemSchema = z.object({
  Id: z.string().min(1).max(64),
  Name: z.string().min(1).max(500),
  Type: z.string().min(1).max(64),
  ProductionYear: z.number().int().optional(),
  AlbumArtist: z.string().max(500).optional(),
  ProviderIds: z.record(z.string(), z.string().nullable()).optional(),
});

const LibraryPageSchema = z.object({
  Items: z.array(z.unknown()),
  TotalRecordCount: z.number().int().nonnegative(),
});

export type JellyfinLibraryItemType = 'Movie' | 'Series' | 'MusicAlbum';

export interface JellyfinLibraryItem {
  /** Lowercase hex id without dashes. */
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly year: number | null;
  readonly albumArtist: string | null;
  /** Provider id map with lowercase keys (`tmdb`, `tvdb`, `imdb`, `musicbrainzalbum`, ...) and trimmed non-empty values. */
  readonly providerIds: Readonly<Record<string, string>>;
}

export interface JellyfinLibraryPage {
  readonly items: readonly JellyfinLibraryItem[];
  readonly totalRecordCount: number;
}

export interface JellyfinUser {
  /** Lowercase hex id without dashes, stable across renames. */
  readonly id: string;
  readonly name: string;
  readonly isAdministrator: boolean;
  readonly isDisabled: boolean;
  readonly isHidden: boolean;
}

export interface JellyfinSession {
  readonly user: JellyfinUser;
  /** The caller's own Jellyfin token. Use it only to log the session out; never store or log it. */
  readonly accessToken: string;
  readonly serverId: string;
}

export type JellyfinAuthResult =
  | { readonly status: 'ok'; readonly session: JellyfinSession }
  | { readonly status: 'invalid' };

export interface JellyfinSystemInfo {
  readonly serverId: string;
  readonly serverName: string | null;
  readonly version: string | null;
}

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
  return id.replace(/-/g, '').toLowerCase();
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

function toUser(dto: z.infer<typeof UserDtoSchema>): JellyfinUser {
  return {
    id: normalizeJellyfinId(dto.Id),
    name: dto.Name,
    isAdministrator: dto.Policy?.IsAdministrator ?? false,
    isDisabled: dto.Policy?.IsDisabled ?? false,
    isHidden: dto.Policy?.IsHidden ?? false,
  };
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
    const parsed = AuthenticationResultSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error('Jellyfin returned an unexpected sign-in response');
    }
    return {
      status: 'ok',
      session: {
        user: toUser(parsed.data.User),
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
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) {
        throw new Error('Jellyfin returned an unexpected user list');
      }
      const users: JellyfinUser[] = [];
      let skipped = 0;
      for (const entry of payload) {
        const parsed = UserDtoSchema.safeParse(entry);
        if (parsed.success) {
          users.push(toUser(parsed.data));
        } else {
          skipped += 1;
        }
      }
      if (skipped > 0) {
        logger?.warn({ skipped }, 'Skipped malformed Jellyfin user entries');
      }
      return users;
    },

    async getSystemInfo() {
      const response = await send('/System/Info/Public', {
        method: 'GET',
        authorization: anonymousHeader(SERVICE_DEVICE_ID),
      });
      if (!response.ok) {
        throw new Error(`Jellyfin responded with status ${response.status}`);
      }
      const parsed = SystemInfoSchema.safeParse(await response.json());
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
      if (!Number.isSafeInteger(startIndex) || startIndex < 0 || !Number.isSafeInteger(limit) || limit < 1) {
        throw new Error('Invalid Jellyfin library page window');
      }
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
      const page = LibraryPageSchema.safeParse(await response.json());
      if (!page.success) {
        throw new Error('Jellyfin returned an unexpected library page');
      }
      const items: JellyfinLibraryItem[] = [];
      let skipped = 0;
      for (const entry of page.data.Items) {
        const parsed = LibraryItemSchema.safeParse(entry);
        if (!parsed.success) {
          skipped += 1;
          continue;
        }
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
      if (skipped > 0) {
        logger?.warn({ skipped }, 'Skipped malformed Jellyfin library items');
      }
      return { items, totalRecordCount: page.data.TotalRecordCount };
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
