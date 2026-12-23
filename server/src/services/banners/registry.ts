import type { Banner, BannerSeverity } from '@homelobby/shared';
import type { BannerRegistry, BannerSource } from './types.js';

const SEVERITY_RANK: Record<BannerSeverity, number> = { critical: 0, warning: 1, info: 2 };

export interface BannerRegistryLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/** True when `now` lies inside the banner's optional [startsAt, endsAt) window. */
export function isWithinWindow(banner: Banner, now: Date): boolean {
  const t = now.getTime();
  if (banner.startsAt !== null) {
    const start = Date.parse(banner.startsAt);
    if (!Number.isNaN(start) && t < start) return false;
  }
  if (banner.endsAt !== null) {
    const end = Date.parse(banner.endsAt);
    if (!Number.isNaN(end) && t >= end) return false;
  }
  return true;
}

export function createBannerRegistry(logger?: BannerRegistryLogger): BannerRegistry {
  const list: BannerSource[] = [];
  return {
    register(source) {
      if (list.some((s) => s.id === source.id)) {
        throw new Error(`Banner source already registered: ${source.id}`);
      }
      list.push(source);
    },
    sources: () => [...list],
    async listActive(user, now = new Date()) {
      const settled = await Promise.all(
        list
          .filter((s) => s.isConfigured())
          .map(async (source): Promise<readonly Banner[]> => {
            try {
              return await source.list(user);
            } catch (err) {
              logger?.warn(
                { sourceId: source.id, err: err instanceof Error ? err.message : String(err) },
                'Banner source failed',
              );
              return [];
            }
          }),
      );
      return settled
        .flat()
        .filter((b) => isWithinWindow(b, now))
        .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
    },
  };
}
