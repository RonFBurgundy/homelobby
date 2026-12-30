import { BUILTIN_DISCOVER_FILTERS, type DiscoverFilter } from '../discover/filters';
import {
  beginUnwind,
  layerDepth,
  onAfterPop,
  readEntryState,
  type HistoryEntryState,
} from './layers';

/** A generic "browse collection" page: one entity (network, studio, ...) of one registered source. */
export interface BrowseRef {
  readonly sourceId: string;
  readonly entityId: string;
}

export interface NavRoute {
  /** A registered page id (`#/<tab>`). */
  readonly tab: string;
  readonly filter: DiscoverFilter;
  readonly browse?: BrowseRef;
}

/**
 * Ids the built-in pages own. They resolve before the page registry has loaded, so a deep link
 * works on first load; a test keeps this list equal to the registry's default pages.
 */
export const BUILTIN_PAGE_IDS: ReadonlyArray<string> = [
  'discover',
  'music',
  'music-library',
  'books',
  'audiobooks',
  'podcasts',
  'comics',
  'requests',
  'issues',
  'account',
  'services',
  'status',
  'stats',
  'upgrades',
  'guides',
  'settings',
];

const registeredPages = new Set<string>();

/**
 * Makes `#/<id>` resolve to a registered page (unknown ids go home). Ids must be lowercase
 * because routes are lowercased before matching. Built-in ids are always accepted. Called by
 * the page registry; returns an unregister function.
 */
export function registerPageId(id: string): () => void {
  registeredPages.add(id);
  return () => {
    registeredPages.delete(id);
  };
}

/** True for a built-in page id or one a registry has registered. */
export function isPageId(id: string): boolean {
  return BUILTIN_PAGE_IDS.includes(id) || registeredPages.has(id);
}

const registeredFilters = new Set<DiscoverFilter>();

/**
 * Makes `#/discover/<id>` resolve to a registered Discover filter (unknown ids fall back to
 * 'all'). Ids must be lowercase because routes are lowercased before matching. Built-in ids
 * are always accepted. Returns an unregister function.
 */
export function registerDiscoverFilterId(id: DiscoverFilter): () => void {
  registeredFilters.add(id);
  return () => {
    registeredFilters.delete(id);
  };
}

export const HOME_ROUTE: NavRoute = { tab: 'discover', filter: 'all' };

let homeRoute: NavRoute = HOME_ROUTE;

/**
 * Sets the route treated as "home" for history purposes (default `HOME_ROUTE`). The app points
 * it at the landing tab once it knows which tabs the server allows.
 */
export function setHomeRoute(route: NavRoute): void {
  homeRoute = route;
}

function asFilter(value: string | undefined): DiscoverFilter {
  if (value === undefined) return 'all';
  if (BUILTIN_DISCOVER_FILTERS.includes(value) || registeredFilters.has(value)) return value;
  return 'all';
}

const BROWSE_SOURCE_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const BROWSE_ENTITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** True when a browse ref has valid source and entity identifiers. */
export function isValidBrowseRef(ref: BrowseRef): boolean {
  return BROWSE_SOURCE_PATTERN.test(ref.sourceId) && BROWSE_ENTITY_PATTERN.test(ref.entityId);
}

/**
 * Parses an internal view-navigation target of the form `browse:<sourceId>/<entityId>`,
 * preserving case on `entityId` while normalizing `sourceId` to lowercase.
 */
export function parseBrowseTarget(target: string): BrowseRef | null {
  const trimmed = target.trim();
  if (trimmed.slice(0, 7).toLowerCase() !== 'browse:') return null;
  const rest = trimmed.slice(7);
  const slash = rest.indexOf('/');
  if (slash <= 0 || rest.indexOf('/', slash + 1) !== -1) return null;
  const ref: BrowseRef = {
    sourceId: rest.slice(0, slash).toLowerCase(),
    entityId: rest.slice(slash + 1),
  };
  return isValidBrowseRef(ref) ? ref : null;
}

function parseBrowse(hash: string): BrowseRef | null {
  const raw = hash.replace(/^#\/?/, '').split('/');
  if (raw[0]?.toLowerCase() !== 'discover' || raw[1]?.toLowerCase() !== 'browse') return null;
  if (raw.length !== 4) return null;
  const sourceId = (raw[2] ?? '').toLowerCase();
  let entityId = '';
  try {
    entityId = decodeURIComponent(raw[3] ?? '');
  } catch {
    return null;
  }
  const ref: BrowseRef = { sourceId, entityId };
  return isValidBrowseRef(ref) ? ref : null;
}

/**
 * `#/discover`, `#/discover/<filter>`, `#/discover/browse/<sourceId>/<entityId>`, `#/<tab>`;
 * legacy `#/movies` and `#/tv` still parse.
 */
export function parseRoute(hash: string): NavRoute {
  const browse = parseBrowse(hash);
  if (browse) return { tab: 'discover', filter: 'all', browse };
  const segments = hash.replace(/^#\/?/, '').toLowerCase().split('/');
  const first = segments[0] ?? '';
  if (first === 'movies') return { tab: 'discover', filter: 'movies' };
  if (first === 'tv') return { tab: 'discover', filter: 'tv' };
  if (!isPageId(first)) return HOME_ROUTE;
  return { tab: first, filter: first === 'discover' ? asFilter(segments[1]) : 'all' };
}

export function formatRoute(route: NavRoute): string {
  if (route.tab === 'discover' && route.browse) {
    return `#/discover/browse/${route.browse.sourceId}/${encodeURIComponent(route.browse.entityId)}`;
  }
  if (route.tab === 'discover') {
    return route.filter === 'all' ? '#/discover' : `#/discover/${route.filter}`;
  }
  return `#/${route.tab}`;
}

export function isHomeRoute(route: NavRoute): boolean {
  return route.tab === homeRoute.tab && route.filter === homeRoute.filter && !route.browse;
}

const listeners = new Set<() => void>();
let pendingRoute: NavRoute | null = null;
let afterPopRegistered = false;

/** pushState/replaceState fire no events, so route changes are announced here. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function ensureAfterPop(): void {
  if (afterPopRegistered) return;
  afterPopRegistered = true;
  onAfterPop(() => {
    if (!pendingRoute) return;
    const route = pendingRoute;
    pendingRoute = null;
    navigate(route);
  });
}

/**
 * Moves to a route keeping the app history shallow: home -> page pushes, page -> home
 * goes back, page -> page replaces. Open layers are unwound first.
 */
export function navigate(route: NavRoute): void {
  ensureAfterPop();
  const depth = layerDepth();
  if (depth > 0) {
    pendingRoute = route;
    beginUnwind();
    window.history.go(-depth);
    return;
  }
  const targetHash = formatRoute(route);
  const current = parseRoute(window.location.hash);
  const kind = readEntryState(window.history.state)?.hl;

  if (formatRoute(current) === targetHash) {
    notify();
    return;
  }
  if (isHomeRoute(current)) {
    window.history.pushState({ hl: 'page' } satisfies HistoryEntryState, '', targetHash);
  } else if (isHomeRoute(route)) {
    if (kind === 'page' || kind === 'sub') {
      // Sub routes (browse pages) are pushed above home: popping them leaves no stray entry.
      window.history.back();
      return;
    }
    window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', targetHash);
  } else {
    const keep: HistoryEntryState = { hl: kind === 'sub' ? 'sub' : 'page' };
    window.history.replaceState(keep, '', targetHash);
  }
  notify();
}

/**
 * Back action for in-page back buttons: pops the entry when the one below is ours
 * (sub route pushed from a page, or a deep link whose parent initHistory made), else
 * goes home so the user never leaves the site.
 */
export function goBackOrHome(): void {
  const kind = readEntryState(window.history.state)?.hl;
  if (kind === 'sub' || kind === 'page') {
    window.history.back();
    return;
  }
  navigate(homeRoute);
}

/** For later sub-pages: pushes an entry above the current page. */
export function pushSubRoute(hash: string): void {
  window.history.pushState({ hl: 'sub' } satisfies HistoryEntryState, '', hash);
  notify();
}

/**
 * Run once at startup. Guarantees the entry below a deep link is home, so Back from a
 * deep link lands on home instead of leaving the site.
 */
export function initHistory(initialHash: string): void {
  ensureAfterPop();
  const route = parseRoute(initialHash);
  const existing = readEntryState(window.history.state);
  if (existing) {
    if (existing.hl === 'layer') {
      // Reloaded on a modal entry: the modal is gone, keep the entry as a plain page.
      const kind: HistoryEntryState = { hl: isHomeRoute(route) || !initialHash ? 'home' : 'page' };
      window.history.replaceState(kind, '', initialHash ? formatRoute(route) : hashlessUrl());
    }
    return;
  }
  if (!initialHash) {
    // No page named: the entry is home, but the URL stays hashless until `applyLanding`.
    window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', hashlessUrl());
    return;
  }
  if (isHomeRoute(route)) {
    window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', formatRoute(route));
    return;
  }
  // The entry below a deep link is hashless, so Back resolves to the landing page.
  window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', hashlessUrl());
  window.history.pushState({ hl: 'page' } satisfies HistoryEntryState, '', formatRoute(route));
}

/** The current page address without its hash (pathname and query kept). */
function hashlessUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * Gives a hashless home entry its landing route: replaces the current entry (never pushes)
 * and notifies. Does nothing when the URL already names a page.
 */
export function applyLanding(route: NavRoute): void {
  if (window.location.hash !== '') return;
  window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', formatRoute(route));
  notify();
}
