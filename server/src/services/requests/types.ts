import type {
  AuthUser,
  RecentRequestItem,
  RequestCancelSummary,
  RequestStatus,
  ViewerRequest,
} from '@homelobby/shared';
import type { UpstreamCaches } from '../../lib/upstreamCaches.js';
import type { FeatureScoped } from '../features/visibility.js';

/** A recent request as a source returns it, before the feed stamps the producing source's id. */
export type SourceRecentRequestItem = Omit<
  RecentRequestItem,
  'sourceId' | 'canCancel' | 'cancelRemovesRecordOnly'
> & {
  readonly canCancel?: boolean;
  readonly cancelRemovesRecordOnly?: boolean;
};

export type RequestCancelRefusalStatus = 400 | 403 | 404 | 409 | 502;

/**
 * Typed refusal thrown by `RequestSource.cancelRequest`. The generic DELETE route maps
 * `status` and `message` directly to the HTTP response, so `message` must be safe for users.
 */
export class RequestCancelRefusal extends Error {
  readonly status: RequestCancelRefusalStatus;
  readonly code: string;
  /** Set when a grouped cancel only partly succeeded; sent with the error. */
  readonly summary: RequestCancelSummary | undefined;

  constructor(
    status: RequestCancelRefusalStatus,
    code: string,
    message: string,
    summary?: RequestCancelSummary,
  ) {
    super(message);
    this.name = 'RequestCancelRefusal';
    this.status = status;
    this.code = code;
    this.summary = summary;
  }
}

export interface RequestCancelContext {
  readonly viewer: AuthUser;
  readonly itemId: string;
  readonly log: RequestSourceLogger;
}

/** The title a detail window shows, in the ids its source's requests are keyed by. */
export interface ViewerRequestTarget {
  /** One of the source's `mediaTypes`. */
  readonly mediaType: string;
  /** Every id the title is known by (a route id and the id upstream resolved it to). */
  readonly externalIds: readonly string[];
  /**
   * Fallback for titles known only by name (library items); a source that can match by name may
   * use it.
   */
  readonly title?: string;
  readonly authors?: readonly string[];
}

export interface ViewerRequestContext {
  readonly viewer: AuthUser;
  readonly target: ViewerRequestTarget;
  readonly log: RequestSourceLogger;
}

/** A source's answer: the generic item fields, without the `sourceId` the lookup stamps. */
export type SourceViewerRequest = Omit<ViewerRequest, 'sourceId'>;

/** The caches a source may mark stale after a cancel; the recent-requests feed is always dropped. */
export type DomainCacheInvalidator = Pick<UpstreamCaches, 'invalidateMediaHome' | 'invalidateBooks'>;

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface RequestSourceLogger {
  warn(obj: object, msg: string): void;
}

/** A request as seen by the status watcher: one record per upstream request, any owner. */
export interface WatchedRequest {
  readonly externalId: string;
  readonly owner: {
    readonly integration: string;
    readonly externalId?: string;
    readonly username?: string;
    readonly email?: string;
    /** Other identities of the same person, tried in order before the source's own: e.g. the Plex id. */
    readonly alternates?: ReadonlyArray<{ readonly integration: string; readonly externalId: string }>;
  };
  /** Null when the upstream list omits it; `resolveTitle` is then called only when a notification is about to be sent. */
  readonly title: string | null;
  readonly resolveTitle?: () => Promise<string>;
  readonly status: RequestStatus;
  readonly link: string | null;
  readonly updatedAt: string;
}

export interface RequestWatchContext {
  readonly take: number;
  readonly log: RequestSourceLogger;
}

export interface RequestSourceContext {
  readonly viewer: AuthUser;
  /** True when the viewer is an admin and should see every user's requests. */
  readonly allUsers: boolean;
  /** Upper bound on how many records a source should fetch. */
  readonly take: number;
  readonly mediaType?: string;
  readonly log: RequestSourceLogger;
}

/**
 * One integration that contributes to the unified recently-requested feed.
 * Adding an integration means writing one of these and registering it in
 * `createDefaultRequestSourceRegistry`; the feed and route never change.
 */
export interface RequestSource extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  readonly label: string;
  /** Domain slug the source's items carry (e.g. 'media', 'music', 'books'). Several sources may share one. */
  readonly domain: string;
  /** Media types this source can emit; used to skip it when a media type filter excludes it. */
  readonly mediaTypes: readonly string[];
  /** True when the upstream has its own request inbox (TrackSeerr); availability watchers skip it. */
  readonly nativeInbox: boolean;
  /** True when the source notifies its users on its own (books reconciler); the status watcher skips it. */
  readonly selfNotifies?: boolean;
  isConfigured(): boolean;
  /** Narrows `featureIds` per record (e.g. a local source holding two kinds); absent keeps every record. */
  itemFeatureIds?(item: SourceRecentRequestItem): readonly string[];
  /** Most recently modified requests across all users, in ONE upstream call. Omit to opt out of the status watcher. */
  listForWatch?(ctx: RequestWatchContext): Promise<WatchedRequest[]>;
  /**
   * Optional: the viewer's own all-time request count, `null` when unknown.
   * Must count only the viewer's requests, never another user's.
   */
  countForViewer?(ctx: {
    readonly viewer: AuthUser;
    readonly log: RequestSourceLogger;
  }): Promise<number | null>;
  /** Items without `sourceId`: the feed stamps it with this source's `id`. */
  listRecent(ctx: RequestSourceContext): Promise<SourceRecentRequestItem[]>;
  /**
   * Cancels a request emitted by `listRecent`. Throws `RequestCancelRefusal` on refusal.
   * A grouped cancel returns what it did with the members.
   */
  cancelRequest?(ctx: RequestCancelContext): Promise<RequestCancelSummary | void>;
  /**
   * The viewer's own open request for a title, or null. `canCancel` must come from the predicate
   * `cancelRequest` enforces. Never returns another user's request, not even to an admin.
   */
  findViewerRequest?(ctx: ViewerRequestContext): Promise<SourceViewerRequest | null>;
  /** Drops the source's own domain caches after a cancel was attempted. */
  onCancelled?(caches: DomainCacheInvalidator): void;
}

export interface RequestSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: RequestSource): void;
  list(): readonly RequestSource[];
  get(id: string): RequestSource | undefined;
  forDomain(domain: string): readonly RequestSource[];
}
