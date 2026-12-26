import { z } from 'zod';
import type { PlexPinStartResponse, UserRole } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';

const PLEX_PRODUCT = 'Home Lobby';
const PLEX_TIMEOUT_MS = 10_000;

export const PLEX_PROBE = {
  identityPath: '/identity',
  userBaseUrl: 'https://plex.tv',
  userPath: '/api/v2/user',
  headers: (values: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
    'X-Plex-Token': values['PLEX_SERVER_TOKEN'] ?? '',
    'X-Plex-Client-Identifier': 'homelobby-connection-test',
    'X-Plex-Product': PLEX_PRODUCT,
  }),
} as const;

export interface PlexUserProfile {
  readonly plexUserId: string;
  readonly username: string;
  readonly email: string | null;
  readonly thumb: string | null;
}

export type PlexAccessResult =
  | { readonly allowed: true; readonly role: UserRole }
  | { readonly allowed: false };

export interface PlexAuthClient {
  createPin(options?: { readonly forwardUrl?: string }): Promise<PlexPinStartResponse>;
  checkPin(pinId: number, code?: string): Promise<{ readonly authToken: string | null }>;
  getPlexUser(userToken: string): Promise<PlexUserProfile>;
  verifyServerAccess(plexUserId: string): Promise<PlexAccessResult>;
  listDirectoryUsers(): Promise<PlexUserProfile[]>;
  /** The Plex server's machine identifier (configured, or read once from the server's /identity). */
  getMachineId?(): Promise<string>;
}

const PlexPinResponseSchema = z.object({
  id: z.number().int().positive(),
  code: z.string().min(1),
});

const PlexPinCheckResponseSchema = z.object({
  authToken: z.string().nullable().optional(),
});

const PlexUserResponseSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]).transform((v) => String(v)),
  username: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  thumb: z.string().nullable().optional(),
});

const PlexIdentityResponseSchema = z.object({
  MediaContainer: z.object({
    machineIdentifier: z.string().min(1),
  }),
});

export function createPlexAuthClient(
  config: AppConfig,
  fetchImpl: typeof fetch = fetch,
): PlexAuthClient {
  let cachedMachineId: string | null = config.plexMachineId.trim() || null;

  function buildBaseHeaders(acceptJson: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Plex-Product': PLEX_PRODUCT,
      'X-Plex-Client-Identifier': config.plexClientIdentifier,
    };
    if (acceptJson) {
      headers['Accept'] = 'application/json';
    }
    return headers;
  }

  async function fetchJson<T>(
    url: string,
    init: RequestInit,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    const response = await fetchImpl(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(PLEX_TIMEOUT_MS),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Plex API request failed with status ${response.status}`);
    }

    const data: unknown = await response.json();
    return schema.parse(data);
  }

  async function createPin(options?: {
    readonly forwardUrl?: string;
  }): Promise<PlexPinStartResponse> {
    const parsed = await fetchJson(
      'https://plex.tv/api/v2/pins?strong=true',
      {
        method: 'POST',
        headers: buildBaseHeaders(true),
      },
      PlexPinResponseSchema,
    );

    const forwardParam = options?.forwardUrl
      ? `&forwardUrl=${encodeURIComponent(options.forwardUrl)}`
      : '';
    const authUrl =
      `https://app.plex.tv/auth#?clientID=${encodeURIComponent(config.plexClientIdentifier)}` +
      `&code=${encodeURIComponent(parsed.code)}` +
      `&context%5Bdevice%5D%5Bproduct%5D=Home%20Lobby` +
      forwardParam;

    return {
      pinId: parsed.id,
      code: parsed.code,
      authUrl,
    };
  }

  async function checkPin(
    pinId: number,
    code?: string,
  ): Promise<{ readonly authToken: string | null }> {
    const query = code ? `?code=${encodeURIComponent(code)}` : '';
    const parsed = await fetchJson(
      `https://plex.tv/api/v2/pins/${encodeURIComponent(String(pinId))}${query}`,
      {
        method: 'GET',
        headers: buildBaseHeaders(true),
      },
      PlexPinCheckResponseSchema,
    );

    return {
      authToken: parsed.authToken && parsed.authToken.length > 0 ? parsed.authToken : null,
    };
  }

  async function getPlexUser(userToken: string): Promise<PlexUserProfile> {
    const parsed = await fetchJson(
      `${PLEX_PROBE.userBaseUrl}${PLEX_PROBE.userPath}`,
      {
        method: 'GET',
        headers: {
          ...buildBaseHeaders(true),
          'X-Plex-Token': userToken,
        },
      },
      PlexUserResponseSchema,
    );

    const rawName = parsed.username ?? parsed.title ?? 'plex-user';
    const username = rawName.trim().length > 0 ? rawName : 'plex-user';

    return {
      plexUserId: parsed.id,
      username,
      email: parsed.email ?? null,
      thumb: parsed.thumb ?? null,
    };
  }

  async function resolveMachineId(): Promise<string> {
    if (cachedMachineId) {
      return cachedMachineId;
    }

    if (!config.plexServerUrl.trim()) {
      throw new Error('PLEX_MACHINE_ID or PLEX_SERVER_URL must be configured');
    }

    const validation = validateServiceUrl(config.plexServerUrl);
    if (!validation.ok || !validation.url) {
      throw new Error(`Invalid PLEX_SERVER_URL: ${validation.reason ?? 'validation failed'}`);
    }

    const normalizedServerUrl = validation.url.toString().replace(/\/+$/, '');
    const identity = await fetchJson(
      `${normalizedServerUrl}${PLEX_PROBE.identityPath}`,
      {
        method: 'GET',
        headers: buildBaseHeaders(true),
      },
      PlexIdentityResponseSchema,
    );

    cachedMachineId = identity.MediaContainer.machineIdentifier;
    return cachedMachineId;
  }

  function decodeXmlAttr(value: string): string {
    const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
    return value.replace(/&(amp|quot|apos|lt|gt);/g, (_match, name: string) => entities[name] ?? _match);
  }

  async function fetchSharedServerUsers(): Promise<PlexUserProfile[]> {
    const machineId = await resolveMachineId();
    const response = await fetchImpl(
      `https://plex.tv/api/servers/${encodeURIComponent(machineId)}/shared_servers`,
      {
        method: 'GET',
        headers: {
          ...buildBaseHeaders(false),
          'X-Plex-Token': config.plexServerToken,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(PLEX_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Plex shared_servers request failed with status ${response.status}`);
    }

    const xmlBody = await response.text();
    const seenUserIds = new Set<string>();
    const users: PlexUserProfile[] = [];
    const sharedServerRegex = /<SharedServer\b([^>]*)\/?>/g;
    let match: RegExpExecArray | null;
    while ((match = sharedServerRegex.exec(xmlBody)) !== null) {
      const attrs = match[1] ?? '';
      const userIdMatch = /\buserID="([^"]+)"/.exec(attrs);
      const acceptedAtMatch = /\bacceptedAt="([^"]*)"/.exec(attrs);
      const id = userIdMatch?.[1]?.trim();
      const acceptedAt = acceptedAtMatch?.[1] ?? '';
      if (!id || !/^\d+$/.test(acceptedAt) || seenUserIds.has(id)) {
        continue;
      }
      seenUserIds.add(id);

      const usernameAttr = /\busername="([^"]*)"/.exec(attrs)?.[1];
      const titleAttr = /\btitle="([^"]*)"/.exec(attrs)?.[1];
      const emailAttr = /\bemail="([^"]*)"/.exec(attrs)?.[1];
      const thumbAttr = /\bthumb="([^"]*)"/.exec(attrs)?.[1];

      const rawName =
        decodeXmlAttr(usernameAttr ?? '').trim() || decodeXmlAttr(titleAttr ?? '').trim();
      const username = rawName.length > 0 ? rawName : 'plex-user';
      const rawEmail = decodeXmlAttr(emailAttr ?? '').trim();
      const rawThumb = decodeXmlAttr(thumbAttr ?? '').trim();

      users.push({
        plexUserId: id,
        username,
        email: rawEmail.length > 0 ? rawEmail : null,
        thumb: rawThumb.length > 0 ? rawThumb : null,
      });
    }

    return users;
  }

  async function verifyServerAccess(plexUserId: string): Promise<PlexAccessResult> {
    if (!config.plexServerToken) {
      throw new Error('PLEX_SERVER_TOKEN is not configured');
    }

    const owner = await getPlexUser(config.plexServerToken);
    if (owner.plexUserId === plexUserId) {
      return { allowed: true, role: 'admin' };
    }

    const sharedUsers = await fetchSharedServerUsers();
    if (sharedUsers.some((u) => u.plexUserId === plexUserId)) {
      return { allowed: true, role: 'user' };
    }

    return { allowed: false };
  }

  async function listDirectoryUsers(): Promise<PlexUserProfile[]> {
    if (!config.plexServerToken) {
      throw new Error('PLEX_SERVER_TOKEN is not configured');
    }

    const owner = await getPlexUser(config.plexServerToken);
    const sharedUsers = await fetchSharedServerUsers();

    const users: PlexUserProfile[] = [owner];
    for (const user of sharedUsers) {
      if (user.plexUserId !== owner.plexUserId) {
        users.push(user);
      }
    }
    return users;
  }

  return {
    createPin,
    checkPin,
    getPlexUser,
    verifyServerAccess,
    listDirectoryUsers,
    getMachineId: resolveMachineId,
  };
}
