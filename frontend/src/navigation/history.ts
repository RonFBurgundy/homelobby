import { BUILTIN_DISCOVER_FILTERS, type DiscoverFilter } from '../discover/filters';
import {
  beginUnwind,
  isReleasing,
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
  /** A filter's own page (`#/discover/<filter>/<section>`, `#/discover/all/<section>`). */
  readonly section?: string;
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

const SECTION_PATTERN = /^[a-z0-9-]{1,40}$/;

/** Former top-level pages that now live inside a Discover filter. */
const LEGACY_ROUTES: Readonly<Record<string, NavRoute>> = {
  music: { tab: 'discover', filter: 'music', section: 'playlists' },
  'music-library': { tab: 'discover', filter: 'music', section: 'library' },
  books: { tab: 'discover', filter: 'books', section: 'library' },
  audiobooks: { tab: 'discover', filter: 'audiobooks', section: 'library' },
  comics: { tab: 'discover', filter: 'comics', section: 'library' },
  podcasts: { tab: 'discover', filter: 'podcasts', section: 'library' },
};

function legacyRoute(id: string): NavRoute | undefined {
  return Object.prototype.hasOwnProperty.call(LEGACY_ROUTES, id) ? LEGACY_ROUTES[id] : undefined;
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
 * `#/discover`, `#/discover/<filter>`, `#/discover/<filter>/<section>`,
 * `#/discover/browse/<sourceId>/<entityId>`, `#/<tab>`;
 * legacy `#/movies`, `#/tv`,
 * `#/music`, `#/music-library`, `#/books`, `#/audiobooks`, `#/comics` and `#/podcasts` still parse.
 */
export function parseRoute(hash: string): NavRoute {
  const browse = parseBrowse(hash);
  if (browse) return { tab: 'discover', filter: 'all', browse };
  const segments = hash.replace(/^#\/?/, '').toLowerCase().split('/');
  const first = segments[0] ?? '';
  if (first === 'movies') return { tab: 'discover', filter: 'movies' };
  if (first === 'tv') return { tab: 'discover', filter: 'tv' };
  const legacy = legacyRoute(first);
  if (legacy) return legacy;
  if (!isPageId(first)) return HOME_ROUTE;
  const filter = first === 'discover' ? asFilter(segments[1]) : 'all';
  const section = segments[2] ?? '';
  // An unknown filter falls back to 'all' and must not open one of its sections.
  const named = filter !== 'all' || segments[1] === 'all';
  return first === 'discover' && named && SECTION_PATTERN.test(section)
    ? { tab: first, filter, section }
    : { tab: first, filter };
}

export function formatRoute(route: NavRoute): string {
  if (route.tab === 'discover' && route.browse) {
    return `#/discover/browse/${route.browse.sourceId}/${encodeURIComponent(route.browse.entityId)}`;
  }
  if (route.tab === 'discover') {
    if (route.filter === 'all' && !route.section) return '#/discover';
    const section = route.section ? `/${route.section}` : '';
    return `#/discover/${route.filter}${section}`;
  }
  return `#/${route.tab}`;
}

export function isHomeRoute(route: NavRoute): boolean {
  return (
    route.tab === homeRoute.tab &&
    route.filter === homeRoute.filter &&
    route.section === homeRoute.section &&
    !route.browse
  );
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

/** Opening, closing or changing a section while staying on one Discover filter. */
function isSectionSwitch(current: NavRoute, next: NavRoute): boolean {
  return (
    current.tab === 'discover' &&
    next.tab === 'discover' &&
    !current.browse &&
    !next.browse &&
    current.filter === next.filter &&
    current.section !== next.section
  );
}

/** Leaving an open section for another filter's section (e.g. Saved's "See all"). */
function isSectionHop(current: NavRoute, next: NavRoute): boolean {
  return (
    current.tab === 'discover' &&
    next.tab === 'discover' &&
    !next.browse &&
    current.section !== undefined &&
    next.section !== undefined &&
    current.filter !== next.filter
  );
}

/**
 * Moves to a route keeping the app history shallow: home -> page pushes, page -> home
 * goes back, page -> page replaces. Switching a Discover section, or going from one
 * section page to another filter's, stacks an entry. Open layers are unwound first.
 */
export function navigate(target: NavRoute): void {
  const route = legacyRoute(target.tab) ?? target;
  ensureAfterPop();
  if (isReleasing()) {
    // A closed popover or modal is still popping its entry: move once it has landed.
    pendingRoute = route;
    return;
  }
  const depth = layerDepth();
  if (depth > 0) {
    pendingRoute = route;
    beginUnwind();
    window.history.go(-depth);
    return;
  }
  const targetHash = formatRoute(route);
  const current = parseRoute(window.location.hash);
  const entry = readEntryState(window.history.state);
  const kind = entry?.hl;
  const stacked = entry?.depth ?? 0;
  const currentHash = formatRoute(current);

  if (currentHash === targetHash) {
    notify();
    return;
  }
  if (isSectionSwitch(current, route) || isSectionHop(current, route)) {
    // Returning to the entry below pops it; anything else stacks, so Back retraces the switches.
    if (entry?.from === targetHash) {
      window.history.back();
      return;
    }
    // Stacked straight on home it is an ordinary page entry: one step back reaches home.
    const next: HistoryEntryState = isHomeRoute(current)
      ? { hl: 'page', from: currentHash }
      : { hl: 'sub', depth: stacked + 1, from: currentHash };
    window.history.pushState(next, '', targetHash);
  } else if (isHomeRoute(current)) {
    window.history.pushState({ hl: 'page' } satisfies HistoryEntryState, '', targetHash);
  } else if (isHomeRoute(route)) {
    if (kind === 'page' || kind === 'sub') {
      // Sub routes (browse pages) are pushed above home: popping them leaves no stray entry.
      if (stacked > 0) {
        window.history.go(-(stacked + 1));
      } else {
        window.history.back();
      }
      return;
    }
    window.history.replaceState({ hl: 'home' } satisfies HistoryEntryState, '', targetHash);
  } else {
    // The entry below is unchanged, so what is known about it stays.
    const keep: HistoryEntryState = {
      hl: kind === 'sub' ? 'sub' : 'page',
      ...(stacked > 0 ? { depth: stacked } : {}),
      ...(entry?.from !== undefined ? { from: entry.from } : {}),
    };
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
  if (isReleasing()) {
    const stop = onAfterPop(() => {
      stop();
      pushSubRoute(hash);
    });
    return;
  }
  const depth = readEntryState(window.history.state)?.depth ?? 0;
  const state: HistoryEntryState = { hl: 'sub', ...(depth > 0 ? { depth: depth + 1 } : {}) };
  window.history.pushState(state, '', hash);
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
