import { AUDIOBOOKREQUEST_PROBE } from '../providers/audiobookrequest.js';
import { AUDIOBOOKSHELF_PROBE } from '../providers/audiobookshelf.js';
import { JELLYSTAT_PROBE } from '../providers/jellystat.js';
import { KAVITA_PROBE } from '../providers/kavita.js';
import { KOMGA_PROBE } from '../providers/komga.js';
import { OMBI_PROBE } from '../providers/ombi.js';
import { SEERR_PROBE } from '../providers/seerr.js';
import { TAUTULLI_PROBE } from '../providers/tautulli.js';
import { PLEX_PROBE } from '../services/plexAuth.js';
import type {
  ConnectionTestInput,
  ConnectionTestVerdict,
  IntegrationDescriptor,
} from './types.js';

/*
 * Typed-value connection tests. Each adapter reuses the probe path and auth-header builder exported
 * by the integration's own provider module, with the values the admin typed. They return a coarse
 * verdict only: no URL, value or upstream text leaves here, and a network failure is thrown for
 * the caller to map to `unreachable` and log by error code alone.
 */

type TestConnection = NonNullable<IntegrationDescriptor['testConnection']>;

interface GetSpec {
  /** Path (and query) appended to the typed base URL. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** True when the parsed 2xx JSON body has the shape the integration's client expects. */
  readonly expect: (body: unknown) => boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function verdictForStatus(status: number): ConnectionTestVerdict | null {
  if (status === 401 || status === 403) return 'auth_failed';
  if (status < 200 || status > 299) return 'unexpected_response';
  return null;
}

async function authedGet(input: ConnectionTestInput, spec: GetSpec): Promise<ConnectionTestVerdict> {
  const response = await input.fetchImpl(`${input.baseUrl}${spec.path}`, {
    method: 'GET',
    headers: { Accept: 'application/json', ...spec.headers },
    redirect: 'manual',
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  const byStatus = verdictForStatus(response.status);
  if (byStatus) {
    await discard(response);
    return byStatus;
  }
  const body: unknown = await response.json().catch(() => undefined);
  return spec.expect(body) ? 'ok' : 'unexpected_response';
}

/** Plex: server identity endpoint then the server token against plex.tv. */
export const testPlex: TestConnection = async (input) => {
  const identity = await input.fetchImpl(`${input.baseUrl}${PLEX_PROBE.identityPath}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  const identityOk = identity.status >= 200 && identity.status <= 299;
  await discard(identity);
  if (!identityOk) return 'unexpected_response';
  return authedGet(
    { ...input, baseUrl: PLEX_PROBE.userBaseUrl },
    {
      path: PLEX_PROBE.userPath,
      headers: PLEX_PROBE.headers(input.values),
      expect: isRecord,
    },
  );
};

/** Seerr: user listing probe with API key. */
export const testSeerr: TestConnection = (input) =>
  authedGet(input, {
    path: SEERR_PROBE.path,
    headers: SEERR_PROBE.headers(input.values),
    expect: (body) => isRecord(body) && Array.isArray(body['results']),
  });

/** Tautulli: history command probe with API key query param. */
export const testTautulli: TestConnection = async (input) => {
  const response = await input.fetchImpl(`${input.baseUrl}${TAUTULLI_PROBE.path(input.values)}`, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  const byStatus = verdictForStatus(response.status);
  if (byStatus) {
    await discard(response);
    return byStatus;
  }
  const body: unknown = await response.json().catch(() => undefined);
  const envelope = isRecord(body) ? body['response'] : undefined;
  if (!isRecord(envelope) || typeof envelope['result'] !== 'string') return 'unexpected_response';
  if (envelope['result'] === 'success') return 'ok';
  // Tautulli answers a bad key with HTTP 200 and an error result that names the apikey.
  const message = envelope['message'];
  return typeof message === 'string' && /api\s*key/i.test(message) ? 'auth_failed' : 'unexpected_response';
};

/** Audiobookshelf: libraries probe with Bearer API key. */
export const testAudiobookshelf: TestConnection = (input) =>
  authedGet(input, {
    path: AUDIOBOOKSHELF_PROBE.path,
    headers: AUDIOBOOKSHELF_PROBE.headers(input.values),
    expect: (body) => isRecord(body) && Array.isArray(body['libraries']),
  });

/** Ombi: users identity probe with ApiKey header. */
export const testOmbi: TestConnection = (input) =>
  authedGet(input, {
    path: OMBI_PROBE.path,
    headers: OMBI_PROBE.headers(input.values),
    expect: Array.isArray,
  });

/** Komga: libraries probe with X-API-Key header. */
export const testKomga: TestConnection = (input) =>
  authedGet(input, {
    path: KOMGA_PROBE.path,
    headers: KOMGA_PROBE.headers(input.values),
    expect: Array.isArray,
  });

/** Kavita: libraries probe with x-api-key header. */
export const testKavita: TestConnection = (input) =>
  authedGet(input, {
    path: KAVITA_PROBE.path,
    headers: KAVITA_PROBE.headers(input.values),
    expect: Array.isArray,
  });

/** AudioBookRequest: manual requests probe with Bearer API key. */
export const testAudioBookRequest: TestConnection = (input) =>
  authedGet(input, {
    path: AUDIOBOOKREQUEST_PROBE.path,
    headers: AUDIOBOOKREQUEST_PROBE.headers(input.values),
    expect: Array.isArray,
  });

/** Jellystat: activity history probe with x-api-token header. */
export const testJellystat: TestConnection = (input) =>
  authedGet(input, {
    path: JELLYSTAT_PROBE.path,
    headers: JELLYSTAT_PROBE.headers(input.values),
    expect: isRecord,
  });
