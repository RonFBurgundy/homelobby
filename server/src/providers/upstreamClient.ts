import type { z } from 'zod';

/** An upstream failure. The message never carries the URL, the credentials or the upstream body. */
export class UpstreamError extends Error {
  readonly status: number | null;
  readonly integration: string;
  constructor(message: string, status: number | null = null, integration = 'upstream') {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.integration = integration;
  }
}

export interface UpstreamCallInit {
  readonly query?: Record<string, string>;
  readonly body?: unknown;
  readonly accept?: string;
  readonly timeoutMs?: number;
  /** Extra request headers, applied after the configured auth headers. */
  readonly headers?: Record<string, string>;
  /** Skips `authHeaders` and `authQuery` for this call (unauthenticated endpoints). */
  readonly skipAuth?: boolean;
}

export interface UpstreamClientOptions {
  /** Display name used in every error message, e.g. `Komga`. */
  readonly label: string;
  /** Already SSRF-validated, no trailing slash. */
  readonly baseUrl: string;
  readonly isConfigured: () => boolean;
  readonly authHeaders?: () => Record<string, string>;
  /** Credentials carried in the query string; they never reach an error message. */
  readonly authQuery?: () => Record<string, string>;
  readonly defaultTimeoutMs: number;
  readonly fetchImpl: typeof fetch;
  /** Lets a provider keep throwing its own error class. */
  readonly makeError?: (message: string, status: number | null) => Error;
}

export interface UpstreamClient {
  call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    init?: UpstreamCallInit,
  ): Promise<Response>;
  /** Parses a JSON response; `null` for 404 when `allowNotFound` is set. */
  readJson<T>(
    response: Response,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    opts?: { readonly allowNotFound?: boolean },
  ): Promise<T | null>;
  readJsonOrThrow<T>(response: Response, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T>;
}

export function createUpstreamClient(opts: UpstreamClientOptions): UpstreamClient {
  const { label, baseUrl, fetchImpl } = opts;
  const fail = (message: string, status: number | null = null): Error =>
    opts.makeError ? opts.makeError(message, status) : new UpstreamError(message, status, label);

  async function release(response: Response): Promise<void> {
    // Best effort: a body that cannot be cancelled has nothing left to leak or report.
    await response.body?.cancel().catch(() => undefined);
  }

  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    init: UpstreamCallInit = {},
  ): Promise<Response> {
    if (!opts.isConfigured()) throw fail(`${label} is not configured`);
    const target = new URL(`${baseUrl}${path}`);
    const authQuery = init.skipAuth === true ? {} : (opts.authQuery?.() ?? {});
    for (const [key, value] of Object.entries({ ...(init.query ?? {}), ...authQuery })) {
      target.searchParams.set(key, value);
    }
    const headers: Record<string, string> = {
      Accept: init.accept ?? 'application/json',
      ...(init.skipAuth === true ? {} : (opts.authHeaders?.() ?? {})),
      ...(init.headers ?? {}),
    };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await fetchImpl(target.toString(), {
        method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(init.timeoutMs ?? opts.defaultTimeoutMs),
      });
    } catch (err) {
      // The fetch error can quote the URL (and with it the credentials); keep only its category.
      throw fail(`${label} request failed (${err instanceof Error ? err.name : 'network error'})`);
    }
  }

  async function readJson<T>(
    response: Response,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    readOpts: { readonly allowNotFound?: boolean } = {},
  ): Promise<T | null> {
    if (response.status === 404 && readOpts.allowNotFound === true) {
      await release(response);
      return null;
    }
    if (!response.ok) {
      await release(response);
      throw fail(`${label} returned HTTP ${response.status}`, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw fail(`${label} returned a non-JSON response`, response.status);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) throw fail(`${label} returned an unexpected payload`, response.status);
    return parsed.data;
  }

  async function readJsonOrThrow<T>(
    response: Response,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    // Without allowNotFound `readJson` only returns parsed data.
    return (await readJson(response, schema)) as T;
  }

  return { call, readJson, readJsonOrThrow };
}
