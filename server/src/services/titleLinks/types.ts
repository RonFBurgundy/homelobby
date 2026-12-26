import type Database from 'better-sqlite3';
import type { AuthUser, ResolvedTitleLink, TitleLinkTarget } from '@homelobby/shared';
import type { FeatureGate, FeatureScoped } from '../features/visibility.js';

export interface TitleLinkResult {
  readonly url: string;
  readonly label: string;
}

/**
 * Maps a single integration's `(kind, externalId)` to a deep link into that app's web UI,
 * anchored at the launchpad service's base URL.
 */
export interface TitleLinkAdapter extends FeatureScoped {
  /** Integration identifier (matches `target.integration`), e.g. `jellyfin`, `calibre-web`. */
  readonly id: string;
  /** Launchpad service slugs to look up, in preference order. */
  readonly serviceSlugs: readonly string[];
  /** Item kinds this adapter knows how to build links for, e.g. `['movie', 'tv']`. */
  readonly kinds: readonly string[];
  /**
   * Optional per-kind feature gate override when one adapter spans multiple features
   * (e.g. Audiobookshelf serves both `audiobooks` and `podcasts`). Falls back to `featureIds`.
   */
  featureIdsForKind?(kind: string): readonly string[] | undefined;
  /** Builds the deep link URL relative to `base`, or returns null if `kind`/`externalId` is invalid. */
  build(kind: string, externalId: string, base: URL): URL | null;
  /** Human-readable action label for the link, e.g. `Open in Jellyfin`. */
  label(serviceName: string): string;
}

export interface ResolveTitleLinksOptions {
  readonly db: Database.Database;
  readonly viewer: AuthUser;
  readonly features?: FeatureGate;
}

export interface TitleLinkRegistry {
  register(adapter: TitleLinkAdapter): void;
  get(id: string): TitleLinkAdapter | undefined;
  list(): readonly TitleLinkAdapter[];
  /**
   * Resolves a single target for `viewer` using the viewer's visible launchpad services
   * and launch-link visibility rules. Returns null when the adapter is unknown, not buildable,
   * feature-denied, or the service's launch URL is hidden from the viewer.
   */
  resolveOne(target: TitleLinkTarget, options: ResolveTitleLinksOptions): TitleLinkResult | null;
  /**
   * Resolves a batch of targets for `viewer`. Targets whose feature the viewer lacks are dropped;
   * unknown integrations or hidden/unbuildable targets are returned with `url: null, label: null`.
   */
  resolveMany(
    targets: readonly TitleLinkTarget[],
    options: ResolveTitleLinksOptions,
  ): ResolvedTitleLink[];
}
