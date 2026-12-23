import { AppriseTagSchema } from '@homelobby/shared';

/**
 * Client for an admin-run Apprise API (`caronc/apprise-api`) in stateful mode. It only ever calls
 * `POST /notify/{KEY}` with `title`, `body`, `type`, `format` and `tag`: the targets live in the
 * stored config the admin created on the Apprise server, so a user can never supply an address.
 * It never sends the stateless `urls` field or any attachment field.
 */

export const APPRISE_TIMEOUT_MS = 10_000;
const CONFIG_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export class AppriseError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'AppriseError';
  }
}

export interface AppriseMessage {
  readonly title: string;
  readonly body: string;
  /** Already validated tag names; sent as one OR list so a single call reaches every tag. */
  readonly tags: readonly string[];
}

export interface AppriseClient {
  readonly isConfigured: boolean;
  notify(message: AppriseMessage): Promise<void>;
  /** `GET /status`: whether the Apprise server answers and reports itself healthy. */
  health(): Promise<boolean>;
}

export interface CreateAppriseClientOptions {
  /** Validated service URL without a trailing slash, or '' when unset. */
  readonly baseUrl: string;
  readonly configKey: string;
  /** Optional HTTP Basic credentials for an Apprise server with auth on. Never logged. */
  readonly username?: string;
  readonly password?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export function isAppriseConfigKey(value: string): boolean {
  return CONFIG_KEY_PATTERN.test(value);
}

/** Splits an `APPRISE_TAGS`-style list, dropping blanks, duplicates and anything that is not a plain tag. */
export function parseAppriseTags(
  raw: string,
  onInvalid?: (count: number) => void,
): readonly string[] {
  const seen = new Set<string>();
  let invalid = 0;
  for (const part of raw.split(',')) {
    const tag = part.trim();
    if (tag === '') continue;
    if (!AppriseTagSchema.safeParse(tag).success) {
      invalid += 1;
      continue;
    }
    seen.add(tag);
  }
  if (invalid > 0) onInvalid?.(invalid);
  return [...seen];
}

export function createAppriseClient(options: CreateAppriseClientOptions): AppriseClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? APPRISE_TIMEOUT_MS;
  const baseUrl = options.baseUrl;
  const configKey = options.configKey;
  const isConfigured = baseUrl !== '' && isAppriseConfigKey(configKey);
  const authorization =
    options.username !== undefined && options.username !== '' && options.password !== undefined
      ? `Basic ${Buffer.from(`${options.username}:${options.password}`, 'utf8').toString('base64')}`
      : null;

  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (authorization) headers.Authorization = authorization;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // The fetch error can quote the URL; keep only its category.
      throw new AppriseError(`Apprise request failed (${err instanceof Error ? err.name : 'network error'})`);
    }
  }

  return {
    isConfigured,
    async notify(message): Promise<void> {
      if (!isConfigured) throw new AppriseError('Apprise is not configured');
      const tags = message.tags.filter((t) => AppriseTagSchema.safeParse(t).success);
      if (tags.length === 0) throw new AppriseError('No Apprise tag to send to');
      const response = await call('POST', `/notify/${encodeURIComponent(configKey)}`, {
        title: message.title,
        body: message.body,
        type: 'info',
        format: 'text',
        tag: tags.join(','),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        throw new AppriseError(`Apprise returned HTTP ${response.status}`, response.status);
      }
    },
    async health(): Promise<boolean> {
      if (!isConfigured) return false;
      try {
        const response = await call('GET', '/status');
        await response.body?.cancel().catch(() => undefined);
        return response.ok;
      } catch (err) {
        if (err instanceof AppriseError) return false;
        throw err;
      }
    },
  };
}
