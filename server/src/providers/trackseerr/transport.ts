import type { AuthUser, MusicFeed, MusicItemType } from '@homelobby/shared';
import type { AppConfig } from '../../config.js';
import { validateServiceUrl } from '../../security/ssrf.js';
import { isSafePathId } from '../../security/upstreamPath.js';
import {
  MIN_TRACKSEERR_SECRET_LENGTH,
  signTrackseerrAssertion,
} from '../../services/trackseerrGatewayAuth.js';
import type { AccountLinkResult, MusicRequestProvider } from '../types.js';
import {
  TRACKSEERR_UNKNOWN_USER_DETAIL,
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
  TrackseerrHttpError,
  TrackseerrProvisioningUnavailableError,
  TrackseerrUnlinkedError,
} from './errors.js';

export const TRACKSEERR_TIMEOUT_MS = 10_000;
const TRACKSEERR_ADMIN_SIGNED_REFUSAL =
  'Admin accounts sign in on TrackSeerr Core, not the Requests site';
const KEY_MODE_TTL_MS = 6 * 60 * 60 * 1000;
const KEY_MODE_MAX_ENTRIES = 1000;
const PLEX_ID_RE = /^\d+$/;
const PLEX_THUMB_RE = /^https:\/\/plex\.tv\//i;

const ANONYMOUS_USER: AuthUser = {
  id: 0,
  plexUserId: '0',
  authProvider: 'plex',
  subject: null,
  username: 'anonymous',
  email: null,
  thumb: null,
  role: 'user',
};

export interface TrackseerrDiscoverParams {
  readonly feed: MusicFeed;
  readonly query?: string;
  readonly type?: MusicItemType;
}

export type TrackseerrClient = MusicRequestProvider & {
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
};

export interface TrackseerrLogger {
  info?(obj: Record<string, unknown>, msg: string): void;
  warn?(obj: Record<string, unknown>, msg: string): void;
  debug?(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateTrackseerrClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: TrackseerrLogger;
}

export type SearchParamsMulti = ReadonlyArray<readonly [string, string]>;

export interface TrackseerrRequestInit {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly searchParams?: Record<string, string>;
  readonly searchParamsMulti?: SearchParamsMulti;
  readonly body?: unknown;
  /** Caller cancellation, combined with the request timeout. */
  readonly signal?: AbortSignal | undefined;
}

export interface TrackseerrContext {
  readonly isConfigured: boolean;
  readonly trimmedUrl: string;
  readonly apiKey: string;
  readonly internalSecret: string;
  readonly fetchImpl: typeof fetch;
  readonly logger: TrackseerrLogger | undefined;
  linkedPlexId(user: AuthUser): string | null;
  isUnlinked(user: AuthUser | undefined): boolean;
  requireLinkedPlexId(user: AuthUser): string;
  resolveUser(user?: AuthUser): AuthUser;
  assertSafePathId(id: string, label: string): string;
  isKeyModeUser(user: AuthUser): boolean;
  shouldRetryInKeyMode(
    user: AuthUser,
    response: Response,
    sentMode: 'signed' | 'key',
  ): Promise<boolean>;
  buildAuthHeaders(
    user: AuthUser,
    method: string,
    url: URL,
    body?: string,
    mode?: 'signed' | 'key',
  ): Record<string, string>;
  resolveValidatedUrl(
    pathname: string,
    searchParams?: Record<string, string>,
    searchParamsMulti?: SearchParamsMulti,
  ): URL;
  requestRaw(user: AuthUser, pathname: string, init?: TrackseerrRequestInit): Promise<Response>;
  requestJson<T>(user: AuthUser, pathname: string, init?: TrackseerrRequestInit): Promise<T>;
  provisionPlexUser(user: AuthUser): Promise<'created' | 'exists'>;
}

export function createTrackseerrTransport(
  options: CreateTrackseerrClientOptions,
): TrackseerrContext {
  const { config } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const keyModeUsers = new Map<string, number>();

  const trimmedUrl = config.trackseerrUrl.trim();
  const apiKey = config.trackseerrApiKey.trim();
  const internalSecret = config.trackseerrInternalSecret.trim();
  const isConfigured =
    trimmedUrl.length > 0 &&
    (apiKey.length > 0 || internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH);

  /** TrackSeerr identifies users by Plex id; users without one are treated as not linked. */
  function linkedPlexId(user: AuthUser): string | null {
    return user.plexUserId !== null && user.plexUserId.length > 0 ? user.plexUserId : null;
  }

  /** True when a user was supplied and has no Plex identity, so TrackSeerr holds no data for them. */
  function isUnlinked(user: AuthUser | undefined): boolean {
    return user !== undefined && linkedPlexId(user) === null;
  }

  function requireLinkedPlexId(user: AuthUser): string {
    const plexId = linkedPlexId(user);
    if (plexId === null) {
      throw new TrackseerrUnlinkedError();
    }
    return plexId;
  }

  function resolveUser(user?: AuthUser): AuthUser {
    return user ?? ANONYMOUS_USER;
  }

  function assertSafePathId(id: string, label: string): string {
    const trimmed = id.trim();
    if (!isSafePathId(trimmed)) {
      throw new Error(`Invalid ${label}`);
    }
    return trimmed;
  }

  function isKeyModeUser(user: AuthUser): boolean {
    if (apiKey.length === 0) return false;
    const plexId = linkedPlexId(user);
    if (plexId === null) return false;
    const expiry = keyModeUsers.get(plexId);
    if (expiry === undefined) return false;
    if (expiry <= Date.now()) {
      keyModeUsers.delete(plexId);
      return false;
    }
    return true;
  }

  function rememberKeyModeUser(user: AuthUser): void {
    const plexId = linkedPlexId(user);
    if (plexId === null) return;
    keyModeUsers.delete(plexId);
    while (keyModeUsers.size >= KEY_MODE_MAX_ENTRIES) {
      const oldest = keyModeUsers.keys().next();
      if (oldest.done) break;
      keyModeUsers.delete(oldest.value);
    }
    keyModeUsers.set(plexId, Date.now() + KEY_MODE_TTL_MS);
  }

  function buildAuthHeaders(
    user: AuthUser,
    method: string,
    url: URL,
    body?: string,
    mode?: 'signed' | 'key',
  ): Record<string, string> {
    const plexId = requireLinkedPlexId(user);
    const secretValid = internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH;
    const effectiveMode = mode ?? (isKeyModeUser(user) ? 'key' : 'signed');
    if (effectiveMode !== 'key' && secretValid) {
      return signTrackseerrAssertion({
        secret: internalSecret,
        method,
        target: url.pathname + url.search,
        userId: plexId,
        userName: user.username,
        body,
      });
    }
    return {
      'X-Api-Key': apiKey,
      'X-Api-User': plexId,
    };
  }

  function resolveValidatedUrl(
    pathname: string,
    searchParams?: Record<string, string>,
    searchParamsMulti?: SearchParamsMulti,
  ): URL {
    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      throw new Error(`Invalid TRACKSEERR_URL: ${baseValidation.reason ?? 'blocked'}`);
    }
    const base = baseValidation.url.toString().replace(/\/+$/, '');
    const target = new URL(`${base}${pathname}`);
    if (searchParams) {
      for (const [k, v] of Object.entries(searchParams)) {
        target.searchParams.set(k, v);
      }
    }
    if (searchParamsMulti) {
      for (const [k, v] of searchParamsMulti) {
        target.searchParams.append(k, v);
      }
    }
    const finalValidation = validateServiceUrl(target.toString());
    if (!finalValidation.ok || !finalValidation.url) {
      throw new Error(`Blocked TrackSeerr request URL: ${finalValidation.reason ?? 'blocked'}`);
    }
    return finalValidation.url;
  }

  async function readErrorDetail(response: Response): Promise<string> {
    let detail = `HTTP ${response.status}`;
    try {
      const errPayload = (await response.json()) as { detail?: string; error?: string };
      if (typeof errPayload.detail === 'string' && errPayload.detail.length > 0) {
        detail = errPayload.detail;
      } else if (typeof errPayload.error === 'string' && errPayload.error.length > 0) {
        detail = errPayload.error;
      }
    } catch {
      // Body was not JSON; the status-only detail ("HTTP <status>") is the logged root cause.
    }
    return detail;
  }

  /** True (and the user is remembered) when a signed request got the admin-refusal 401. */
  async function shouldRetryInKeyMode(
    user: AuthUser,
    response: Response,
    sentMode: 'signed' | 'key',
  ): Promise<boolean> {
    if (sentMode !== 'signed' || response.status !== 401 || apiKey.length === 0) {
      return false;
    }
    const detail = await readErrorDetail(response.clone());
    if (detail !== TRACKSEERR_ADMIN_SIGNED_REFUSAL) {
      return false;
    }
    rememberKeyModeUser(user);
    options.logger?.info?.({ userId: user.id }, 'TrackSeerr admin account: using API key mode');
    return true;
  }

  async function requestRaw(
    user: AuthUser,
    pathname: string,
    init: TrackseerrRequestInit = {},
  ): Promise<Response> {
    const method = init.method ?? 'GET';
    const url = resolveValidatedUrl(pathname, init.searchParams, init.searchParamsMulti);
    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      serializedBody = JSON.stringify(init.body);
    }

    const send = (mode: 'signed' | 'key'): Promise<Response> => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...buildAuthHeaders(user, method, url, serializedBody, mode),
      };
      if (serializedBody !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      return fetchImpl(url.toString(), {
        method,
        headers,
        body: serializedBody,
        redirect: 'manual',
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS)])
          : AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
      });
    };

    const secretValid = internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH;
    const firstMode: 'signed' | 'key' =
      !secretValid || isKeyModeUser(user) ? 'key' : 'signed';
    const response = await send(firstMode);
    if (!(await shouldRetryInKeyMode(user, response, firstMode))) {
      return response;
    }
    return send('key');
  }

  /**
   * Admin-key request (no X-Api-User, no X-TS-* signing). Used ONLY by provisionPlexUser.
   */
  async function requestAsService(
    pathname: string,
    init: { readonly method: 'POST'; readonly body: unknown },
  ): Promise<Response> {
    if (apiKey.length === 0) {
      throw new TrackseerrProvisioningUnavailableError();
    }
    const url = resolveValidatedUrl(pathname);
    return fetchImpl(url.toString(), {
      method: init.method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify(init.body),
      redirect: 'manual',
      signal: AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
    });
  }

  async function provisionPlexUser(user: AuthUser): Promise<'created' | 'exists'> {
    const plexId = linkedPlexId(user);
    if (plexId === null || !PLEX_ID_RE.test(plexId)) {
      throw new TrackseerrHttpError(422, 'TrackSeerr provisioning failed: invalid Plex user id');
    }
    const base: Record<string, string> = {
      plex_id: plexId,
      username: user.username,
    };
    if (user.thumb && PLEX_THUMB_RE.test(user.thumb)) {
      base['thumb'] = user.thumb;
    }
    const withEmail = user.email ? { ...base, email: user.email } : null;

    let response = await requestAsService('/api/admin/users/plex', {
      method: 'POST',
      body: withEmail ?? base,
    });
    if (response.status === 422 && withEmail) {
      response = await requestAsService('/api/admin/users/plex', { method: 'POST', body: base });
    }
    if (response.status === 201) return 'created';
    if (response.status === 200) return 'exists';
    const detail = await readErrorDetail(response);
    throw new TrackseerrHttpError(response.status, `TrackSeerr provisioning failed: ${detail}`);
  }

  async function requestJson<T>(
    user: AuthUser,
    pathname: string,
    init: TrackseerrRequestInit = {},
  ): Promise<T> {
    const response = await requestRaw(user, pathname, init);

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      if (response.status === 401 && detail === TRACKSEERR_UNKNOWN_USER_DETAIL) {
        throw new TrackseerrAccountMissingError(401, `TrackSeerr API error: ${detail}`);
      }
      if (response.status === 401 || response.status === 403) {
        throw new TrackseerrAuthRequiredError(response.status, `TrackSeerr API error: ${detail}`);
      }
      throw new TrackseerrHttpError(response.status, `TrackSeerr API error: ${detail}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  return {
    isConfigured,
    trimmedUrl,
    apiKey,
    internalSecret,
    fetchImpl,
    logger: options.logger,
    linkedPlexId,
    isUnlinked,
    requireLinkedPlexId,
    resolveUser,
    assertSafePathId,
    isKeyModeUser,
    shouldRetryInKeyMode,
    buildAuthHeaders,
    resolveValidatedUrl,
    requestRaw,
    requestJson,
    provisionPlexUser,
  };
}
