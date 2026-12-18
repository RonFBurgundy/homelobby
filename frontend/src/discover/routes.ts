import type { NavRoute } from '../navigation/history';
import type { DiscoverRegistry } from './registry';

/**
 * The route to replace `route` with when it points at a Discover filter the registry does not
 * offer (e.g. `#/discover/music` without music), or null when it can stay. Apply with
 * `navigate`, which replaces the entry in place or steps back to home instead of pushing.
 */
export function unavailableFilterRedirect(
  route: NavRoute,
  registry: DiscoverRegistry,
): NavRoute | null {
  if (route.tab !== 'discover' || route.browse !== undefined || route.filter === 'all') {
    return null;
  }
  return registry.getFilter(route.filter) ? null : { tab: 'discover', filter: 'all' };
}
