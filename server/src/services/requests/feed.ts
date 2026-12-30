import type { AuthUser, RecentRequestItem } from '@homelobby/shared';
import { filterVisible, isVisible, type FeatureGate } from '../features/visibility.js';
import { parseTimestampMs } from './time.js';
import type { RequestSourceLogger, RequestSourceRegistry } from './types.js';

export const RECENT_FEED_TAKE = 24;
/** How many records each source is asked for (unchanged from the pre-registry feed). */
export const SOURCE_FETCH_LIMIT = 20;

export interface BuildRecentFeedOptions {
  readonly viewer: AuthUser;
  readonly isAdmin: boolean;
  readonly domain?: string;
  readonly mediaType?: string;
  readonly take?: number;
  /** Limits the feed to these request sources (used to look up one older request). */
  readonly sourceIds?: readonly string[];
  /** Hides sources (and, where a source narrows it, single records) whose features are off. */
  readonly features?: FeatureGate;
  readonly log: RequestSourceLogger;
}

export async function buildRecentFeed(
  registry: RequestSourceRegistry,
  options: BuildRecentFeedOptions,
): Promise<RecentRequestItem[]> {
  const { viewer, isAdmin, domain, mediaType, features, log, sourceIds } = options;
  const take = options.take ?? RECENT_FEED_TAKE;

  const sources = filterVisible(features, registry.list(), viewer)
    .filter((s) => domain === undefined || s.domain === domain)
    .filter((s) => mediaType === undefined || s.mediaTypes.includes(mediaType))
    .filter((s) => sourceIds === undefined || sourceIds.includes(s.id))
    .filter((s) => s.isConfigured());
  // A narrowed lookup digs as deep as the caller wants; the shared feed keeps the historical per-source limit.
  const sourceTake = sourceIds === undefined ? SOURCE_FETCH_LIMIT : Math.max(SOURCE_FETCH_LIMIT, take);

  const results = await Promise.allSettled(
    sources.map((s) =>
      s.listRecent({
        viewer,
        allUsers: isAdmin,
        take: sourceTake,
        ...(mediaType !== undefined ? { mediaType } : {}),
        log,
      }),
    ),
  );

  const items: RecentRequestItem[] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const sourceId = sources[index]?.id;
      if (sourceId !== undefined) {
        const source = sources[index];
        const visible = result.value.filter(
          (item) => !source?.itemFeatureIds || isVisible(features, source.itemFeatureIds(item), viewer),
        );
        items.push(
          ...visible.map((item) => ({
            ...item,
            sourceId,
            canCancel: item.canCancel ?? false,
            cancelRemovesRecordOnly: item.cancelRemovesRecordOnly ?? false,
          })),
        );
      }
      return;
    }
    log.warn(
      {
        source: sources[index]?.id,
        err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
      },
      'Request source failed for recent requests',
    );
  });

  const filtered =
    mediaType === undefined ? items : items.filter((item) => item.mediaType === mediaType);

  filtered.sort((a, b) => {
    const diff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (diff !== 0) {
      return diff;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });

  return filtered.slice(0, take);
}
