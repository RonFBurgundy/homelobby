import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

/** Structured HTTP error thrown by frontend API clients. */
export class ApiError extends Error {
  readonly status: number;
  /** Machine-readable `code` from the error response body, when the server sent one. */
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Extracts a human-readable error message and optional machine-readable `code`
 * from an error `Response`, falling back to HTTP status text.
 */
export async function readApiError(
  response: Response,
): Promise<{ message: string; code: string | null }> {
  let message: string | null = null;
  let code: string | null = null;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null) {
      if ('error' in body && typeof body.error === 'string' && body.error.trim().length > 0) {
        message = body.error;
      }
      if ('code' in body && typeof body.code === 'string' && body.code.length > 0) {
        code = body.code;
      }
    }
  } catch {
    // Non-JSON or empty error body; fall back to HTTP status.
  }

  return {
    message:
      message ??
      (response.statusText.trim().length > 0
        ? `${response.status} ${response.statusText}`
        : `HTTP ${response.status}`),
    code,
  };
}

/** Sends a `same-origin` request, throws `ApiError` on non-2xx responses, and parses JSON. */
export async function requestJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    ...init,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    if (await detectFeatureDisabled(response)) {
      throw new ApiError(FEATURE_DISABLED_MESSAGE, 403, FEATURE_DISABLED_CODE);
    }
    const { message, code } = await readApiError(response);
    throw new ApiError(message, response.status, code);
  }

  return (await response.json()) as unknown;
}

/** Sends a `same-origin` request, throws `ApiError` on non-2xx responses, and discards body. */
export async function requestVoid(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl(url, {
    ...init,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    if (await detectFeatureDisabled(response)) {
      throw new ApiError(FEATURE_DISABLED_MESSAGE, 403, FEATURE_DISABLED_CODE);
    }
    const { message, code } = await readApiError(response);
    throw new ApiError(message, response.status, code);
  }
}

/** Builds request headers for CSRF-protected mutations, optionally including JSON content type. */
export function mutationHeaders(csrfToken: string, json = true): Record<string, string> {
  return json
    ? { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }
    : { 'X-CSRF-Token': csrfToken };
}

/** Extracts an `Error` message, returning `fallback` for non-Error values. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
