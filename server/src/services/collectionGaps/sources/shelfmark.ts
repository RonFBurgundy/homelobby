import type { CollectionGapContentType, SeriesGap } from '@homelobby/shared';
import { z } from 'zod';
import { validateServiceUrl } from '../../../security/ssrf.js';
import {
  CollectionGapUnavailableError,
  type CollectionGapListing,
  type CollectionGapLogger,
  type CollectionGapSource,
} from '../types.js';

export const SHELFMARK_GAP_SOURCE_ID = 'shelfmark';

/** A cold Shelfmark build can take about two minutes; give it a little more. */
export const SHELFMARK_GAP_TIMEOUT_MS = 150_000;

const NEEDS_1_9 = 'Missing-volume reports need Shelfmark 1.9 or newer.';
const NEEDS_HARDCOVER =
  'Shelfmark has no Hardcover token set. Add one in Shelfmark to see missing series volumes.';
const NEEDS_ADMIN_KEY = 'Shelfmark refused the API key. Missing-volume reports need an admin key.';
const LIBRARY_DOWN = 'Shelfmark could not read one of its libraries. Check its log.';
const UNREACHABLE = 'Shelfmark did not answer in time.';

const FormatSchema = z.enum(['ebook', 'audiobook']);

const VolumeSchema = z.object({
  position: z.number().finite().nullable().optional(),
  title: z.string().min(1),
  provider_id: z.union([z.string(), z.number()]).transform(String),
  year: z.number().int().nullable().optional(),
  statuses: z.record(z.string(), z.string().nullable()).optional().default({}),
});

const SeriesSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  author: z.string().nullable().optional(),
  status: z.string(),
  formats: z
    .record(z.string(), z.object({ collected: z.boolean() }).passthrough())
    .optional()
    .default({}),
  volumes: z.array(VolumeSchema).optional().default([]),
});

const ReportSchema = z.object({
  series: z.array(SeriesSchema).default([]),
  pending: z.number().int().min(0).optional().default(0),
  generated_at: z.string().nullable().optional().default(null),
});

type ShelfmarkSeries = z.infer<typeof SeriesSchema>;

const clip = (value: string, max: number): string => value.trim().slice(0, max);

function ownedStatus(status: string | null | undefined): boolean {
  return status === 'owned' || status === 'collection';
}

/** One Shelfmark series becomes one gap per format the library collects it in. */
function mapSeries(series: ShelfmarkSeries): SeriesGap[] {
  if (series.status !== 'ok') return [];
  const gaps: SeriesGap[] = [];
  for (const [rawFormat, summary] of Object.entries(series.formats)) {
    const format = FormatSchema.safeParse(rawFormat);
    if (!format.success || !summary.collected) continue;
    const contentType: CollectionGapContentType = format.data;
    const owned: SeriesGap['owned'] = [];
    const missing: SeriesGap['missing'] = [];
    for (const volume of series.volumes) {
      const status = volume.statuses[contentType];
      const position = volume.position ?? null;
      const title = clip(volume.title, 300);
      if (ownedStatus(status)) {
        owned.push({ position, title });
      } else if ((status === 'missing' || status === 'requested') && volume.provider_id.length <= 120) {
        missing.push({
          position,
          title,
          providerId: volume.provider_id,
          provider: 'hardcover',
          contentType,
          year: volume.year ?? null,
          requested: status === 'requested',
        });
      }
    }
    if (missing.length === 0) continue;
    gaps.push({
      sourceId: SHELFMARK_GAP_SOURCE_ID,
      seriesId: clip(series.key, 200),
      seriesName: clip(series.name, 300),
      author: series.author ? clip(series.author, 300) : null,
      contentType,
      owned,
      missing,
    });
  }
  return gaps;
}

export interface ShelfmarkGapSourceOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly logger?: CollectionGapLogger;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

/**
 * Wraps Shelfmark's `GET /api/admin/series-gaps`. Only a whitelist of fields is read; upstream
 * error text is never passed on. Requests for the missing volumes do NOT use Shelfmark's bulk
 * endpoint: they go through Home Lobby's own book request route.
 */
export function createShelfmarkGapSource(options: ShelfmarkGapSourceOptions): CollectionGapSource {
  const baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
  const apiKey = options.apiKey.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? SHELFMARK_GAP_TIMEOUT_MS;

  return {
    id: SHELFMARK_GAP_SOURCE_ID,
    label: 'Shelfmark',
    isConfigured: () => baseUrl.length > 0,
    async list({ refresh }): Promise<CollectionGapListing> {
      const validation = validateServiceUrl(baseUrl);
      if (!validation.ok || !validation.url) {
        options.logger?.warn(
          { reason: validation.reason ?? 'Invalid Shelfmark URL' },
          'Shelfmark URL failed SSRF validation',
        );
        throw new CollectionGapUnavailableError(UNREACHABLE);
      }
      const target = new URL(`${baseUrl}/api/admin/series-gaps`);
      if (refresh === true) target.searchParams.set('refresh', '1');
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey.length > 0) {
        headers['X-Api-Key'] = apiKey;
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
      let response: Response;
      try {
        response = await fetchImpl(target.toString(), {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        options.logger?.warn(
          { errorName: err instanceof Error ? err.name : typeof err },
          'Shelfmark series gaps request failed',
        );
        throw new CollectionGapUnavailableError(UNREACHABLE);
      }
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        throw new CollectionGapUnavailableError(NEEDS_1_9);
      }
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        throw new CollectionGapUnavailableError(NEEDS_ADMIN_KEY);
      }
      if (response.status === 503) {
        const text = await response.text().catch(() => '');
        throw new CollectionGapUnavailableError(/hardcover/i.test(text) ? NEEDS_HARDCOVER : LIBRARY_DOWN);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Shelfmark series gaps answered HTTP ${response.status}`);
      }
      const parsed = ReportSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) {
        throw new Error('Shelfmark series gaps payload did not match the expected shape');
      }
      const gaps = parsed.data.series.flatMap(mapSeries);
      return { gaps, pending: parsed.data.pending, generatedAt: parsed.data.generated_at };
    },
  };
}
