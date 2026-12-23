/**
 * Shared upstream file download: a headers timeout, an idle (stall) timeout between chunks, and
 * propagation of the caller's abort (client disconnect) to the upstream request. Used by every
 * library provider that proxies file downloads.
 */

export const DOWNLOAD_HEADERS_TIMEOUT_MS = 30_000;
export const DOWNLOAD_IDLE_TIMEOUT_MS = 120_000;

export interface UpstreamDownloadPayload {
  readonly response: Response;
  readonly filename: string;
  readonly body: ReadableStream<Uint8Array> | null;
}

export function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/[\r\n\t\0]/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export function parseFilenameFromDisposition(headerValue: string | null, fallback: string): string {
  if (!headerValue) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match && utf8Match[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1]), fallback);
    } catch {
      // A malformed percent escape: keep the raw (sanitized) value instead of failing the download.
      return sanitizeFilename(utf8Match[1], fallback);
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(headerValue);
  if (quotedMatch && quotedMatch[1]) {
    return sanitizeFilename(quotedMatch[1], fallback);
  }
  const plainMatch = /filename=([^;]+)/i.exec(headerValue);
  if (plainMatch && plainMatch[1]) {
    return sanitizeFilename(plainMatch[1], fallback);
  }
  return fallback;
}

export interface OpenUpstreamDownloadOptions {
  readonly fetchImpl: typeof fetch;
  readonly url: string;
  /** Authentication headers for the upstream request. */
  readonly headers: Readonly<Record<string, string>>;
  /** Upstream name used in error messages, e.g. `Komga`. Never include a URL or secret. */
  readonly label: string;
  readonly fallbackFilename: string;
  readonly signal?: AbortSignal | undefined;
  readonly headersTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
}

/** Streams one upstream file. Resolves `null` on 404; throws on any other non-2xx or network error. */
export async function openUpstreamDownload(
  options: OpenUpstreamDownloadOptions,
): Promise<UpstreamDownloadPayload | null> {
  const {
    fetchImpl,
    url,
    headers,
    label,
    fallbackFilename,
    headersTimeoutMs = DOWNLOAD_HEADERS_TIMEOUT_MS,
    idleTimeoutMs = DOWNLOAD_IDLE_TIMEOUT_MS,
  } = options;
  const controller = new AbortController();
  const callerSignal = options.signal;
  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const headersTimer = setTimeout(() => {
    controller.abort(new Error(`${label} download headers timeout`));
  }, headersTimeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { ...headers },
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(headersTimer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
    throw err;
  }
  clearTimeout(headersTimer);

  if (response.status === 404) {
    callerSignal?.removeEventListener('abort', onCallerAbort);
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) {
    callerSignal?.removeEventListener('abort', onCallerAbort);
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${label} download responded with status ${response.status}`);
  }

  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    sanitizeFilename(fallbackFilename, 'download'),
  );

  const upstreamBody = response.body;
  if (!upstreamBody) {
    callerSignal?.removeEventListener('abort', onCallerAbort);
    return { response, filename, body: null };
  }

  const reader = upstreamBody.getReader();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    callerSignal?.removeEventListener('abort', onCallerAbort);
  };

  const body = new ReadableStream<Uint8Array>({
    async pull(streamController) {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => {
        const stallErr = new Error(`${label} download stalled`);
        cleanup();
        controller.abort(stallErr);
        streamController.error(stallErr);
        void reader.cancel(stallErr).catch(() => undefined);
      }, idleTimeoutMs);

      try {
        const { done, value } = await reader.read();
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
        if (done) {
          cleanup();
          streamController.close();
          return;
        }
        streamController.enqueue(value);
      } catch (err) {
        cleanup();
        streamController.error(err);
      }
    },
    async cancel(reason) {
      cleanup();
      controller.abort(reason);
      await reader.cancel(reason).catch(() => undefined);
    },
  });

  return { response, filename, body };
}
