import { z } from 'zod';
import type { AuthUser } from '@homelobby/shared';

/**
 * Panelarr is an invented comics service used to prove a new integration needs no core edit. Its
 * client is plain HTTP through an injected `fetch`, so a test never reaches a real host.
 */

export const PANELARR_FEATURE = 'panelarr';

const RequestRowSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: z.string().min(1),
  status: z.enum(['queued', 'downloading', 'done']),
  requestedBy: z.string().nullable(),
  createdAt: z.string(),
});
const RequestsResponseSchema = z.object({ requests: z.array(RequestRowSchema) });
const SearchResponseSchema = z.object({
  results: z.array(z.object({ id: z.string().min(1), title: z.string().min(1) })),
});
const CreatedSchema = z.object({ id: z.union([z.string(), z.number()]).transform(String) });
const IssueRowSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  seriesId: z.string(),
  seriesTitle: z.string(),
  kind: z.string(),
  message: z.string(),
  open: z.boolean(),
  reportedBy: z.string().nullable(),
  createdAt: z.string(),
});
const IssuesResponseSchema = z.object({ issues: z.array(IssueRowSchema) });
const StatsSchema = z.object({ unread: z.number().int().nonnegative(), owned: z.number().int().nonnegative() });
/** Passed through as the upstream sent it: the account data schema is what keeps extra fields out. */
const AccountSchema = z.object({ unread: z.number() }).passthrough();

export type PanelarrRequestRow = z.infer<typeof RequestRowSchema>;
export type PanelarrIssueRow = z.infer<typeof IssueRowSchema>;
export type PanelarrStats = z.infer<typeof StatsSchema>;

export interface PanelarrClient {
  readonly isConfigured: boolean;
  readonly region: string;
  search(query: string): Promise<z.infer<typeof SearchResponseSchema>['results']>;
  createRequest(user: AuthUser, input: { externalId: string; title: string }): Promise<{ id: string }>;
  listRequests(): Promise<PanelarrRequestRow[]>;
  listIssues(user: AuthUser): Promise<PanelarrIssueRow[]>;
  createIssue(
    user: AuthUser,
    input: { seriesId: string; seriesTitle: string; kind: string; message: string },
  ): Promise<{ id: string }>;
  stats(user: AuthUser): Promise<PanelarrStats>;
  account(user: AuthUser): Promise<Record<string, unknown>>;
}

export interface CreatePanelarrClientOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly region: string;
  readonly fetchImpl: typeof fetch;
}

/** An upstream failure. The message never carries the URL, the key or the upstream body. */
export class PanelarrError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PanelarrError';
  }
}

export function createPanelarrClient(options: CreatePanelarrClientOptions): PanelarrClient {
  const { baseUrl, apiKey, region, fetchImpl } = options;
  const isConfigured = baseUrl !== '' && apiKey !== '';

  async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body?: unknown,
  ): Promise<T> {
    if (!isConfigured) throw new PanelarrError('Panelarr is not configured');
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      throw new PanelarrError('Panelarr did not answer');
    }
    if (!response.ok) throw new PanelarrError(`Panelarr answered ${response.status}`);
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new PanelarrError('Panelarr sent a body that is not JSON');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new PanelarrError('Panelarr sent an unexpected body');
    return parsed.data;
  }

  const who = (user: AuthUser): string => encodeURIComponent(user.username);

  return {
    isConfigured,
    region,
    search: async (query) =>
      (await call('GET', `/api/search?q=${encodeURIComponent(query)}`, SearchResponseSchema)).results,
    createRequest: async (user, input) =>
      call('POST', '/api/requests', CreatedSchema, { ...input, requestedBy: user.username }),
    listRequests: async () => (await call('GET', '/api/requests', RequestsResponseSchema)).requests,
    listIssues: async (user) =>
      (await call('GET', `/api/issues?user=${who(user)}`, IssuesResponseSchema)).issues,
    createIssue: async (user, input) =>
      call('POST', '/api/issues', CreatedSchema, { ...input, reportedBy: user.username }),
    stats: async (user) => call('GET', `/api/users/${who(user)}/stats`, StatsSchema),
    account: async (user) => call('GET', `/api/users/${who(user)}/account`, AccountSchema),
  };
}
