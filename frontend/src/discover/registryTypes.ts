import type { ComponentType, ReactNode } from 'react';
import type { DiscoverLayoutRowPref, RecentRequestsQuery } from '@homelobby/shared';
import type { FeedRowDensity } from '../components/ui/FeedRowFrame';
import type { DetailHostState, DetailRef } from '../detail';
import type { FeatureRequirement } from '../features/availability';
import type { FeedEye } from './feedFilters';
import type { DiscoverFilter } from './filters';
import type { DiscoverLoadStartOptions, RegisterRowRef, UnifiedRowEntry } from './providers/types';

/** A row slot a provider expects to populate, used to lay out skeletons in final order before data arrives. */
export interface DeclaredRowSlot {
  readonly key: string;
  readonly title: string;
  readonly density: FeedRowDensity;
  /**
   * Whether this row is expected to have items on a cold/first visit (defaults to true).
   * Set false for per-user optional rows so cold visits do not reserve skeletons that collapse.
   */
  readonly likelyPresent?: boolean;
  /** Filter ids, owned by other providers, whose body also shows this row (via `extraRows`). */
  readonly alsoOnFilters?: readonly string[];
}

/**
 * Typed handle to the view object a provider exposes to its peers and its own filters.
 * The phantom `T` carries the type; the registry never inspects it.
 */
export interface DiscoverViewKey<T> {
  readonly id: string;
  readonly __view?: T;
}

export function discoverViewKey<T>(id: string): DiscoverViewKey<T> {
  return { id };
}

/** What the Discover view hands every provider hook. */
export interface DiscoverHostContext {
  readonly active: boolean;
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Signed-in viewer's username; used to recognise the viewer's own requests. */
  readonly username?: string | null;
  /** Bumps when the user refreshes or a mutation succeeds; refetch when it changes. */
  readonly reloadTick: number;
  /** The active filter id ('all' for the unified feed). */
  readonly filter: DiscoverFilter;
  readonly savedLayout: readonly DiscoverLayoutRowPref[];
  readonly quickQuery: string;
  readonly onNavigate: (tab: string) => void;
  readonly setFilter: (next: DiscoverFilter) => void;
  readonly openDetail: DetailHostState['openDetail'];
  readonly closeDetail: DetailHostState['closeDetail'];
  /** Server-side "Recently Requested" scope of a filter id; null when it has none. */
  readonly recentScopeFor: (filterId: DiscoverFilter) => RecentRequestsQuery | null;
}

/** Host context plus access to every provider's view, available once all hooks have run. */
export interface DiscoverPeerContext extends DiscoverHostContext {
  /** The view a provider returned from `useProvider`. Throws when that provider is absent. */
  readonly view: <T>(key: DiscoverViewKey<T>) => T;
}

/** Host context for rendering a filter's body. */
export interface DiscoverFilterContext extends DiscoverPeerContext {
  readonly focusedKey: string | null;
  readonly registerRowRef: RegisterRowRef;
  /** True when the scoped "Recently Requested" row has items to show for this filter. */
  readonly hasFilteredRecent: boolean;
  /** The scoped recent row, or false when hidden. Focus defaults to the row being focused. */
  readonly renderFilteredRecent: (isFocused?: boolean) => ReactNode;
  /** Visible rows from other providers whose slot lists this filter in `alsoOnFilters`. */
  readonly extraRows: ReactNode;
  readonly onboardingBanner: ReactNode;
  /** True once that provider's load has resolved or failed (or it is not enabled). */
  readonly isSettled: (providerId: string) => boolean;
  /** The Discover footer. A filter that owns its scroll area renders this as its last element. */
  readonly footer: ReactNode;
}

export interface DiscoverLoadHandle {
  start(options?: DiscoverLoadStartOptions): Promise<unknown>;
  apply(result: PromiseSettledResult<unknown>): void;
}

/** Types a typed load step for the registry, which only sees results as `unknown`. */
export function defineLoad<T>(step: {
  readonly start: (options?: DiscoverLoadStartOptions) => Promise<T>;
  readonly apply: (result: PromiseSettledResult<T>) => void;
}): DiscoverLoadHandle {
  return {
    start: (options) => step.start(options),
    // Each result comes from this same step's `start`, so the narrowing holds.
    apply: (result) => step.apply(result as PromiseSettledResult<T>),
  };
}

/** One provider's per-render output. */
export interface DiscoverProviderInstance {
  /** Started with every other provider's load in one tick; results apply as one batch. */
  readonly load: DiscoverLoadHandle;
  /** Unified ("all") feed rows, in the provider's own order. */
  buildRows(ctx: DiscoverPeerContext): UnifiedRowEntry[];
  /** True once the integration has something to show; the feed's empty state keys off it. */
  readonly configured: boolean;
  /** State exposed to peers and to this provider's filters through `ctx.view(key)`. */
  readonly view?: unknown;
  /** Called when the active filter changes (e.g. to collapse an expanded row). */
  readonly onFilterSelect?: () => void;
  /** The scoped "Recently Requested" row: at most one provider supplies it. */
  readonly filteredRecent?: {
    readonly show: boolean;
    readonly render: (isFocused: boolean, registerRow: RegisterRowRef) => ReactNode;
  };
  /** Shown above the unified feed rows. */
  readonly banner?: ReactNode;
  /** Rendered once at the view's root (modals). */
  readonly overlay?: ReactNode;
  /** Added into the onboarding banner's refresh key. */
  readonly onboardingRefreshKey?: number;
  /** Patch an item in place after a detail-modal mutation without triggering a global feed reload. */
  readonly onItemChanged?: (ref: DetailRef) => void;
  /** Undo that patch and refetch after a request for the item was cancelled from a window. */
  readonly onItemCancelled?: (ref: DetailRef) => void;
}

export interface DiscoverFilterDescriptor extends FeatureRequirement {
  /** Lowercase `[a-z0-9_-]`, unique across providers, never `all`. Doubles as the route segment. */
  readonly id: DiscoverFilter;
  readonly label: string;
  /** Glyph for this filter's key in the site header, which shows no text. */
  readonly icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  /** Key position after "All"; lower first. */
  readonly order: number;
  render(ctx: DiscoverFilterContext): ReactNode;
  /**
   * The filter's eye key, drawn by the host in the tool row from first paint. Omit for a filter
   * with nothing to narrow, or (with `ownsSearch`) one that draws its own eye.
   */
  eye?(ctx: DiscoverFilterContext): FeedEye;
  /** Focus-walk keys for this filter's body. Omit for a filter with no focusable rows. */
  activeRowKeys?(ctx: DiscoverPeerContext): string[];
  /** Scope for the filter's own "Recently Requested" row. */
  readonly recentScope?: RecentRequestsQuery;
  /** Short noun for the unified search copy ("movies"); omit to leave it out of the list. */
  readonly searchTopic?: string;
  /** Search box placeholder while this filter is active. */
  readonly searchPlaceholder?: string;
  /** Search domain whose unified rows lead while this filter is active; other rows still show. */
  readonly searchDomain?: string;
  /**
   * The filter body reads the typed query itself while it is too short for the unified search.
   * Once that search is active, its results replace the body.
   */
  readonly ownsSearch?: boolean;
  /** The server serves onboarding cards for placement `discover:<id>`. */
  readonly hasOnboarding?: boolean;
  /** Extra toolbar controls, shown before the search box while this filter is active and no search is typed. */
  toolbar?(ctx: DiscoverFilterContext): ReactNode;
  /** True when the body should fill the view and own its scrolling instead of the shared scroll area. */
  fillsView?(ctx: DiscoverFilterContext): boolean;
  /** Replaces the default Discover footer while this filter is active. Return null/undefined to keep the default. */
  footer?(ctx: DiscoverFilterContext): ReactNode;
}

/** A kind of content the unified feed can be narrowed to. Providers sharing an id share a pill. */
export interface DiscoverFeedType {
  readonly id: string;
  readonly label: string;
}

/**
 * One integration's contribution to Discover: a hook (state + load + rows) and optional
 * filter tabs. Register with a `DiscoverRegistry`.
 */
export interface DiscoverRowProvider extends FeatureRequirement {
  /** URL-safe slug, lowercase `[a-z0-9_-]`; unique across providers. */
  readonly id: string;
  /** Position in the unified feed and in hook order; lower first. */
  readonly order: number;
  /** What its unified-feed rows hold. Rows of a provider without one show only unfiltered. */
  readonly feedType?: DiscoverFeedType;
  /**
   * A React hook. The view calls every provider's `useProvider` each render in registry
   * order, so the provider list must not change while the view is mounted.
   */
  useProvider(ctx: DiscoverHostContext): DiscoverProviderInstance;
  readonly filters?: ReadonlyArray<DiscoverFilterDescriptor>;
  /**
   * Row slots this provider may contribute to the unified ("all") feed, in its default order.
   * May be a static list or a function when sources are registered dynamically (e.g. browse).
   */
  readonly declaredSlots?: ReadonlyArray<DeclaredRowSlot> | (() => ReadonlyArray<DeclaredRowSlot>);
}
