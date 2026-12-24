import type { StatsProvider } from '../../../providers/types.js';
import type { UserStatProvider } from '../types.js';
import { createWatchStatProvider } from './watchStats.js';

export function createTautulliStatProvider(deps: {
  readonly stats: StatsProvider;
  readonly configured: boolean;
  readonly now?: () => Date;
}): UserStatProvider {
  return createWatchStatProvider({ id: 'tautulli', ...deps });
}
