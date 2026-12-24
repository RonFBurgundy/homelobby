import type {
  ConnectionTestInput,
  ConnectionTestVerdict,
  IntegrationDescriptor,
} from './types.js';

/*
 * Typed-value connection tests. Each adapter repeats ONE authenticated, read-only request that the
 * integration's own client already makes in production (cited per adapter), with the values the
 * admin typed. They return a coarse verdict only: no URL, value or upstream text leaves here, and a
 * network failure is thrown for the caller to map to `unreachable` and log by error code alone.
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

function value(input: ConnectionTestInput, name: string): string {
  return input.values[name] ?? '';
}

/** Plex: server `/identity` (services/plexAuth.ts:176) then the server token at plex.tv (plexAuth.ts:142). */
export const testPlex: TestConnection = async (input) => {
  const identity = await input.fetchImpl(`${input.baseUrl}/identity`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  const identityOk = identity.status >= 200 && identity.status <= 299;
  await discard(identity);
  if (!identityOk) return 'unexpected_response';
  return authedGet(
    { ...input, baseUrl: 'https://plex.tv' },
    {
      path: '/api/v2/user',
      headers: {
        'X-Plex-Token': value(input, 'PLEX_SERVER_TOKEN'),
        'X-Plex-Client-Identifier': 'homelobby-connection-test',
        'X-Plex-Product': 'Home Lobby',
      },
      expect: isRecord,
    },
  );
};

/** Seerr: `GET /api/v1/user` with `X-Api-Key` (providers/seerr.ts:657, headers at :548). */
export const testSeerr: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/v1/user?take=1',
    headers: { 'X-Api-Key': value(input, 'SEERR_API_KEY') },
    expect: (body) => isRecord(body) && Array.isArray(body['results']),
  });

/** Tautulli: `GET /api/v2?cmd=get_history` with `apikey` (providers/tautulli.ts:292, request at :216-:233). */
export const testTautulli: TestConnection = async (input) => {
  const params = new URLSearchParams({
    apikey: value(input, 'TAUTULLI_API_KEY'),
    cmd: 'get_history',
    length: '1',
  });
  const response = await input.fetchImpl(`${input.baseUrl}/api/v2?${params.toString()}`, {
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

/** Audiobookshelf: `GET /api/libraries` with a Bearer key (providers/audiobookshelf.ts:433, :450). */
export const testAudiobookshelf: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/libraries',
    headers: { Authorization: `Bearer ${value(input, 'AUDIOBOOKSHELF_API_KEY')}` },
    expect: (body) => isRecord(body) && Array.isArray(body['libraries']),
  });

/** Ombi: `GET /api/v1/Identity/Users` with the `ApiKey` header (providers/ombi.ts:664, headers at :399). */
export const testOmbi: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/v1/Identity/Users',
    headers: { ApiKey: value(input, 'OMBI_API_KEY') },
    expect: Array.isArray,
  });

/** Komga: `GET /api/v1/libraries` with `X-API-Key` (providers/komga.ts:336, headers at :254). */
export const testKomga: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/v1/libraries',
    headers: { 'X-API-Key': value(input, 'KOMGA_API_KEY') },
    expect: Array.isArray,
  });

/** Kavita: `GET /api/Library/libraries` with `x-api-key` (providers/kavita.ts:425, header at :342). */
export const testKavita: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/Library/libraries',
    headers: { 'x-api-key': value(input, 'KAVITA_API_KEY') },
    expect: Array.isArray,
  });

/** AudioBookRequest: `GET /api/requests/manual` with a Bearer key (providers/audiobookrequest.ts:229, headers at :127). */
export const testAudioBookRequest: TestConnection = (input) =>
  authedGet(input, {
    path: '/api/requests/manual',
    headers: { Authorization: `Bearer ${value(input, 'AUDIOBOOKREQUEST_API_KEY')}` },
    expect: Array.isArray,
  });

/** Jellystat: `GET /History/Activity` with `x-api-token` (providers/jellystat.ts:205, header at :181). */
export const testJellystat: TestConnection = (input) =>
  authedGet(input, {
    path: `/History/Activity?${new URLSearchParams({
      page: '1',
      pageSize: '1',
      orderBy: 'DateCreated desc',
      groupResults: 'true',
    }).toString()}`,
    headers: { 'x-api-token': value(input, 'JELLYSTAT_API_KEY') },
    expect: isRecord,
  });
