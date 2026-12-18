import type { AuthUser, RecentRequestItem } from '@homelobby/shared';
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
  readonly log: RequestSourceLogger;
}

export async function buildRecentFeed(
  registry: RequestSourceRegistry,
  options: BuildRecentFeedOptions,
): Promise<RecentRequestItem[]> {
  const { viewer, isAdmin, domain, mediaType, log } = options;
  const take = options.take ?? RECENT_FEED_TAKE;

  const sources = registry
    .list()
    .filter((s) => domain === undefined || s.domain === domain)
    .filter((s) => mediaType === undefined || s.mediaTypes.includes(mediaType))
    .filter((s) => s.isConfigured());

  const results = await Promise.allSettled(
    sources.map((s) =>
      s.listRecent({
        viewer,
        allUsers: isAdmin,
        take: SOURCE_FETCH_LIMIT,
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
        items.push(...result.value.map((item) => ({ ...item, sourceId })));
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
