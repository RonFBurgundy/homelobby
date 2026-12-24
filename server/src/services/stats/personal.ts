import type { AuthUser, UserStatsResponse, WatchHistoryResponse } from '@homelobby/shared';
import type {
  PersonalStatsProvider,
  PersonalStatsSource,
  PersonalStatsSourceRegistry,
} from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createPersonalStatsSourceRegistry(
  initial: readonly PersonalStatsSource[] = [],
): PersonalStatsSourceRegistry {
  const sources = new Map<string, PersonalStatsSource>();
  const registry: PersonalStatsSourceRegistry = {
    register(source): void {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid personal stats source id: "${source.id}"`);
      }
      if (!SOURCE_ID.test(source.serviceSlug)) {
        throw new Error(`Invalid personal stats source service slug: "${source.serviceSlug}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Personal stats source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
  };
  for (const source of initial) registry.register(source);
  return registry;
}

const NO_SOURCE_REASON = 'No watch stats service is available for this account';

/**
 * One `PersonalStatsProvider` over every registered source: each call goes to the first configured source
 * that handles the signed-in user, so a user is only ever looked up on their own upstream. When none
 * does, the last registered source answers: it is the default, and its own "not configured" or
 * "account not linked" reason is what the UI should show.
 */
export function createPersonalStatsProvider(registry: PersonalStatsSourceRegistry): PersonalStatsProvider {
  const pick = (user: AuthUser): PersonalStatsProvider | null => {
    for (const source of registry.list()) {
      if (source.isConfigured() && source.handles(user)) return source.provider;
    }
    return registry.list().at(-1)?.provider ?? null;
  };
  return {
    async getStatsForUser(user, options): Promise<UserStatsResponse> {
      const provider = pick(user);
      return provider
        ? provider.getStatsForUser(user, options)
        : { configured: false, reason: NO_SOURCE_REASON };
    },
    async getHistoryForUser(user, page): Promise<WatchHistoryResponse> {
      const provider = pick(user);
      return provider
        ? provider.getHistoryForUser(user, page)
        : { configured: false, reason: NO_SOURCE_REASON };
    },
    clearCache(): void {
      for (const source of registry.list()) source.provider.clearCache();
    },
  };
}
