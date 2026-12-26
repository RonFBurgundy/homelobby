import { z } from 'zod';
import { validateServiceUrl } from '../security/ssrf.js';

/** plex.tv's community API; fixed on purpose, never configurable. */
export const PLEX_COMMUNITY_API = 'https://community.plex.tv/api';
const REQUEST_TIMEOUT_MS = 15_000;

const REPORTS_QUERY =
  '{ reports(first: 100) { nodes { id date url message user { id username avatar } } } }';

export class PlexReportsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlexReportsError';
  }
}

export interface PlexReportsLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

const ReportsResponseSchema = z.object({
  data: z
    .object({
      reports: z.object({
        nodes: z.array(
          z.object({
            id: z.union([z.string(), z.number()]).transform((v) => String(v)),
            date: z.string().nullable().optional(),
            url: z.string().nullable().optional(),
            message: z.string().nullable().optional(),
            user: z
              .object({
                id: z.union([z.string(), z.number()]).transform((v) => String(v)),
                username: z.string().nullable().optional(),
              })
              .nullable()
              .optional(),
          }),
        ),
      }),
    })
    .nullable()
    .optional(),
  errors: z.array(z.object({ message: z.string().optional() }).passthrough()).optional(),
});

export interface PlexReport {
  readonly id: string;
  readonly date: string | null;
  readonly url: string;
  readonly message: string;
  readonly userId: string | null;
  readonly username: string | null;
}

const MetadataResponseSchema = z.object({
  MediaContainer: z.object({
    Metadata: z
      .array(
        z.object({
          type: z.string(),
          title: z.string().optional(),
          grandparentTitle: z.string().optional(),
          grandparentRatingKey: z.union([z.string(), z.number()]).optional(),
          parentTitle: z.string().optional(),
          parentRatingKey: z.union([z.string(), z.number()]).optional(),
          parentIndex: z.number().optional(),
          index: z.number().optional(),
          year: z.number().optional(),
          Guid: z.array(z.object({ id: z.string() })).optional(),
        }),
      )
      .optional(),
  }),
});

export interface PlexItem {
  readonly type: string;
  readonly title: string;
  readonly grandparentTitle: string | null;
  readonly grandparentRatingKey: string | null;
  readonly parentTitle: string | null;
  readonly parentRatingKey: string | null;
  readonly parentIndex: number | null;
  readonly index: number | null;
  readonly year: number | null;
  readonly tmdbId: number | null;
}

export interface PlexReportsClient {
  fetchReports(): Promise<PlexReport[]>;
  fetchMachineId(): Promise<string>;
  /** Null when the server no longer has the item. */
  fetchItem(ratingKey: string): Promise<PlexItem | null>;
}

export interface PlexReportsClientDeps {
  readonly serverUrl: string;
  readonly token: string;
  /** Resolves the server's machine id (the Plex sign-in client already knows it). */
  readonly machineId: () => Promise<string>;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: PlexReportsLogger;
}

function parseTmdbId(guids: readonly { readonly id: string }[] | undefined): number | null {
  for (const guid of guids ?? []) {
    const match = /^tmdb:\/\/(\d+)$/.exec(guid.id);
    if (match?.[1]) return Number(match[1]);
  }
  return null;
}

export function createPlexReportsClient(deps: PlexReportsClientDeps): PlexReportsClient {
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function fetchReports(): Promise<PlexReport[]> {
    let response: Response;
    try {
      response = await fetchImpl(PLEX_COMMUNITY_API, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Plex-Token': deps.token,
        },
        body: JSON.stringify({ query: REPORTS_QUERY }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new PlexReportsError(
        `plex.tv reports request failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      );
    }
    if (!response.ok) {
      throw new PlexReportsError(`plex.tv reports request returned HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new PlexReportsError('plex.tv reports response was not valid JSON');
    }
    const parsed = ReportsResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new PlexReportsError('plex.tv reports response had an unexpected shape');
    }
    if (parsed.data.errors && parsed.data.errors.length > 0) {
      const first = parsed.data.errors[0]?.message ?? 'unknown error';
      throw new PlexReportsError(`plex.tv reports query failed: ${first}`);
    }
    const nodes = parsed.data.data?.reports.nodes ?? [];
    return nodes.map((node) => ({
      id: node.id,
      date: node.date ?? null,
      url: node.url ?? '',
      message: node.message ?? '',
      userId: node.user?.id ?? null,
      username: node.user?.username ?? null,
    }));
  }

  async function fetchItem(ratingKey: string): Promise<PlexItem | null> {
    const validation = validateServiceUrl(deps.serverUrl);
    if (!validation.ok || !validation.url) {
      throw new PlexReportsError(`Invalid Plex server URL: ${validation.reason ?? 'validation failed'}`);
    }
    const base = validation.url.toString().replace(/\/+$/, '');
    let response: Response;
    try {
      response = await fetchImpl(
        `${base}/library/metadata/${encodeURIComponent(ratingKey)}?includeGuids=1`,
        {
          method: 'GET',
          headers: { 'X-Plex-Token': deps.token, Accept: 'application/json' },
          // The token header must never follow a redirect to another host.
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch (err) {
      throw new PlexReportsError(
        `Plex item request failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      );
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new PlexReportsError(`Plex item request returned HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new PlexReportsError('Plex item response was not valid JSON');
    }
    const parsed = MetadataResponseSchema.safeParse(body);
    const meta = parsed.success ? parsed.data.MediaContainer.Metadata?.[0] : undefined;
    if (!meta) return null;

    const item: PlexItem = {
      type: meta.type,
      title: meta.title ?? '',
      grandparentTitle: meta.grandparentTitle ?? null,
      grandparentRatingKey:
        meta.grandparentRatingKey === undefined ? null : String(meta.grandparentRatingKey),
      parentTitle: meta.parentTitle ?? null,
      parentRatingKey: meta.parentRatingKey === undefined ? null : String(meta.parentRatingKey),
      parentIndex: meta.parentIndex ?? null,
      index: meta.index ?? null,
      year: meta.year ?? null,
      tmdbId: parseTmdbId(meta.Guid),
    };

    // Episodes and seasons carry no TMDB id of their own; the show does.
    const showKey =
      item.type === 'episode' ? item.grandparentRatingKey : item.type === 'season' ? item.parentRatingKey : null;
    if (showKey) {
      const show = await fetchItem(showKey);
      if (show) {
        return { ...item, tmdbId: show.tmdbId, year: show.year ?? item.year };
      }
    }
    return item;
  }

  return { fetchReports, fetchMachineId: deps.machineId, fetchItem };
}
