import { isFeatureMet } from '../features/availability';
import type { PageDef, PageRegistry } from './types';

/** The landing page: Discover when visible, otherwise Services. */
const LANDING_ID = 'discover';
const FALLBACK_LANDING_ID = 'services';

/**
 * The menu pages the server's configured features allow. `mediaFeatureIds` is the Discover
 * registry's feature union (`discoverFeatureIds`), so a newly registered integration unlocks
 * the Discover-backed pages without editing a page list.
 */
export function visibleNavItems(
  pages: ReadonlyArray<PageDef>,
  available: ReadonlySet<string>,
  mediaFeatureIds: readonly string[],
  role: 'admin' | 'user',
): ReadonlyArray<PageDef> {
  return pages.filter(
    (page) =>
      !page.hiddenFromMenu &&
      (!page.adminOnly || role === 'admin') &&
      isFeatureMet(page, available) &&
      (!page.usesDiscoverFeatures ||
        isFeatureMet({ requiresAnyFeature: mediaFeatureIds }, available)),
  );
}

/**
 * Where home actions and redirects land: the admin's chosen page when it is in the menu,
 * otherwise Discover when visible, otherwise Services.
 */
export function landingTab(items: ReadonlyArray<PageDef>, preferred?: string | null): string {
  if (preferred && items.some((item) => item.id === preferred && !item.hiddenFromMenu)) {
    return preferred;
  }
  return items.some((item) => item.id === LANDING_ID) ? LANDING_ID : FALLBACK_LANDING_ID;
}

/**
 * The page that may render now: none while the URL names no page (the landing page is not
 * applied yet) or while the tab is hidden, otherwise the tab itself.
 */
export function renderableTab(
  tab: string,
  hashless: boolean,
  items: ReadonlyArray<PageDef>,
  registry: Pick<PageRegistry, 'get'>,
): string | null {
  if (hashless) return null;
  return isTabVisible(tab, items, registry) ? tab : null;
}

/** A hidden-from-menu page (account) is always allowed; every other page must be among the visible items. */
export function isTabVisible(
  tab: string,
  items: ReadonlyArray<PageDef>,
  registry: Pick<PageRegistry, 'get'>,
): boolean {
  return items.some((item) => item.id === tab) || registry.get(tab)?.hiddenFromMenu === true;
}
