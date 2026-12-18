import type { ServiceHealthState } from '@homelobby/shared';
import { validateServiceUrl } from '../security/ssrf.js';

export interface ProbeUrlOptions {
  readonly url: string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

export interface ProbeUrlResult {
  readonly state: ServiceHealthState;
  readonly latencyMs: number | null;
  readonly statusCode: number | null;
  /** Network error code (ECONNREFUSED, ENOTFOUND, ...) when the request failed. */
  readonly errorCode?: string | undefined;
  /** Error class name when the request failed. */
  readonly errorName?: string | undefined;
  /** Why the SSRF check refused the URL; the request was never sent. */
  readonly blockedReason?: string | undefined;
}

function classifyStatusCode(statusCode: number): ServiceHealthState {
  if ((statusCode >= 200 && statusCode <= 399) || statusCode === 401 || statusCode === 403) {
    return 'online';
  }
  return 'degraded';
}

/** Network error code (ECONNREFUSED, ENOTFOUND, ...) from a fetch failure or its cause, if any. */
export function probeErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const direct = 'code' in err ? err.code : undefined;
  if (typeof direct === 'string') return direct;
  const cause = 'cause' in err ? err.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    return cause.code;
  }
  return undefined;
}

/**
 * One unauthenticated GET after the SSRF check. Never throws: a blocked URL or a failed request
 * comes back as `offline`. Redirects are not followed and no credentials are sent.
 */
export async function probeUrl(options: ProbeUrlOptions): Promise<ProbeUrlResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const validation = validateServiceUrl(options.url);
  if (!validation.ok || !validation.url) {
    return {
      state: 'offline',
      latencyMs: null,
      statusCode: null,
      blockedReason: validation.reason,
    };
  }

  const startedAt = performance.now();
  try {
    const response = await fetchImpl(validation.url.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    await response.body?.cancel().catch(() => {});
    return {
      state: classifyStatusCode(response.status),
      latencyMs,
      statusCode: response.status,
    };
  } catch (err) {
    return {
      state: 'offline',
      latencyMs: null,
      statusCode: null,
      errorCode: probeErrorCode(err),
      errorName: err instanceof Error ? err.name : typeof err,
    };
  }
}
