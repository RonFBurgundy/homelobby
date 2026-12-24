import type { UserStatProvider, PersonalStatsProvider } from '../types.js';
import { createWatchStatProvider } from './watchStats.js';

/** Footer stats for Jellyfin accounts, from their own Jellystat history. */
export function createJellystatStatProvider(deps: {
  readonly stats: PersonalStatsProvider;
  readonly configured: boolean;
  readonly now?: () => Date;
}): UserStatProvider {
  return createWatchStatProvider({ id: 'jellystat', ...deps });
}
