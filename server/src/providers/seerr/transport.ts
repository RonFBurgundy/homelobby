import { validateServiceUrl } from '../../security/ssrf.js';
import { SeerrHttpError, type CreateSeerrClientOptions } from './types.js';

const SEERR_TIMEOUT_MS = 10_000;

export const SEERR_USERS_PATH = '/api/v1/user';

export const SEERR_PROBE = {
  path: `${SEERR_USERS_PATH}?take=1`,
  headers: (values: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
    'X-Api-Key': values['SEERR_API_KEY'] ?? '',
  }),
} as const;

export interface SeerrRequestInit {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly searchParams?: Record<string, string>;
  readonly body?: unknown;
  readonly asUserId?: number;
}

export interface SeerrTransport {
  readonly isConfigured: boolean;
  readonly trimmedUrl: string;
  logWarn(obj: Record<string, unknown>, msg: string): void;
  requestJson<T>(pathname: string, init?: SeerrRequestInit): Promise<T>;
}

export function createSeerrTransport(options: CreateSeerrClientOptions): SeerrTransport {
  const { config } = options;
  const logWarn = (obj: Record<string, unknown>, msg: string): void => {
    options.logger?.warn(obj, msg);
  };
  const fetchImpl = options.fetchImpl ?? fetch;

  const trimmedUrl = config.seerrUrl.trim();
  const apiKey = config.seerrApiKey.trim();
  const isConfigured = trimmedUrl.length > 0 && apiKey.length > 0;

  function resolveValidatedUrl(pathname: string, searchParams?: Record<string, string>): URL {
    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      throw new Error(`Invalid SEERR_URL: ${baseValidation.reason ?? 'blocked'}`);
    }
    const base = baseValidation.url.toString().replace(/\/+$/, '');
    const target = new URL(`${base}${pathname}`);
    if (searchParams) {
      const qs = Object.entries(searchParams)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&');
      if (qs.length > 0) {
        target.search = qs;
      }
    }
    const finalValidation = validateServiceUrl(target.toString());
    if (!finalValidation.ok || !finalValidation.url) {
      throw new Error(`Blocked Seerr request URL: ${finalValidation.reason ?? 'blocked'}`);
    }
    return finalValidation.url;
  }

  async function requestJson<T>(pathname: string, init: SeerrRequestInit = {}): Promise<T> {
    const url = resolveValidatedUrl(pathname, init.searchParams);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...SEERR_PROBE.headers({ SEERR_API_KEY: apiKey }),
    };
    if (init.asUserId !== undefined) {
      headers['X-API-User'] = String(init.asUserId);
    }
    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(init.body);
    }

    const response = await fetchImpl(url.toString(), {
      method: init.method ?? 'GET',
      headers,
      body: serializedBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(SEERR_TIMEOUT_MS),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errPayload = (await response.json()) as { message?: string; error?: string };
        if (typeof errPayload.message === 'string' && errPayload.message.length > 0) {
          detail = errPayload.message;
        } else if (typeof errPayload.error === 'string' && errPayload.error.length > 0) {
          detail = errPayload.error;
        }
      } catch {
        // Ignore parse failures on error body
      }
      throw new SeerrHttpError(response.status, `Seerr API error: ${detail}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  return {
    isConfigured,
    trimmedUrl,
    logWarn,
    requestJson,
  };
}
