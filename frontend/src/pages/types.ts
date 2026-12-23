import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { FeatureRequirement } from '../features/availability';
import type { UseStatusResult } from '../hooks/useStatus';
import type { BrowseRef } from '../navigation/history';

export type PageGroup = 'media' | 'homelab';

export interface PageUser {
  readonly id: number;
  readonly username: string;
  readonly role: 'admin' | 'user';
}

/** Small per-session store that outlives a page's mount, so a page can keep what the user chose. */
export interface PageStateStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** Status polling shared by every page that shows service health. */
export interface PageStatus {
  /** True when the server reports the status feature as available. */
  readonly available: boolean;
  readonly state: UseStatusResult;
}

/** Everything a page may need from the shell. Nothing here names an integration. */
export interface PageContext {
  readonly user: PageUser;
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly availableFeatures: ReadonlySet<string>;
  /** Changes whenever the available feature set does; use as a `key` to remount feature-bound views. */
  readonly featureKey: string;
  /** Moves to a page id, or `<page>:<section>`; unknown or hidden targets land on the landing page. */
  navigate(target: string): void;
  refreshFeatures(): void;
  /** Reloads the public app info (name, logo, landing page) after a settings change. */
  refreshAppInfo(): void;
  /** Signs the current user out (e.g. when a security action requires a fresh sign-in). */
  readonly onSignOut?: () => void;
  /** The part after `:` in a target such as `account:music`, resolved by the page. */
  readonly section?: string;
  /** Discover route state: the active filter and the generic browse collection, if any. */
  readonly filter: string;
  readonly browse?: BrowseRef;
  readonly status: PageStatus;
  /** The query string the app was opened with (read by pages that support query-string deep links). */
  readonly initialSearch: string;
  readonly pageState: PageStateStore;
}

export interface PageDef extends FeatureRequirement {
  /** Lowercase slug; doubles as the route segment (`#/<id>`) and navigate target. */
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly group: PageGroup;
  readonly icon: LucideIcon;
  /** Ascending sort key for menus (ties keep registration order). */
  readonly order: number;
  /** Shown in the compact mobile bar. */
  readonly mobile?: boolean;
  /** Shown to admins only. Presentation only; the API enforces admin on its own. */
  readonly adminOnly?: boolean;
  /** Shown only while the Discover registry's feature ids have an available one. */
  readonly usesDiscoverFeatures?: boolean;
  /** Reachable but absent from the menu and bars, and allowed whatever the features (account). */
  readonly hiddenFromMenu?: boolean;
  /** Section a bare `<id>` target opens; without it a bare target keeps the last section. */
  readonly defaultSection?: string;
  /** Accepts `<id>:<raw>` targets: maps raw text to a section. Absent means no sections. */
  readonly resolveSection?: (raw: string) => string | undefined;
  render(ctx: PageContext): ReactNode;
}

export interface PageRegistry {
  /** Throws on a bad or duplicate id. Returns an unregister function. */
  register(page: PageDef): () => void;
  /** Pages by ascending `order` (ties keep registration order). Stable until a change. */
  list(): ReadonlyArray<PageDef>;
  get(id: string): PageDef | undefined;
}
