import type { ComponentType, RefObject } from 'react';
import type {
  EreaderDevice,
  IssueProviderInfo,
  MediaBackendCapabilities,
  MediaBackendInfo,
  QuotaBucket,
  QuotaGroup,
  ResolvedTitleLink,
  TitleLinkTarget,
  SaveItemRequest,
  SavedItem,
  KnownSavedItemKind,
  SendBookToEreaderRequest,
  SendBookToEreaderResponse,
} from '@homelobby/shared';
import type { DetailOpenExtras, DetailRef } from '../detail';
import type { OverflowMenuItem, ToastApi } from '../components/ui';
import type { ReportIssueDescriptor } from '../components/views/issues/issuesRegistry';

export type TitleActionId =
  | 'open-detail'
  | 'request'
  | 'choose-seasons'
  | 'request-4k'
  | 'request-options'
  | 'request-missing-format'
  | 'cancel-request'
  | 'edit-seasons'
  | 'view-request'
  | 'save'
  | 'download'
  | 'send-to-ereader'
  | 'open-in-app'
  | 'open-library'
  | 'trailer'
  | 'report-issue'
  | 'taste-feedback'
  | 'copy-link'
  | 'open-series'
  | 'open-author'
  | 'open-artist';

export type TitleActionSurface = 'window' | 'modal-formats' | 'row-tools';

/** Layout group on the window surface: Row 1 split buttons (`request`, `consume`) or Row 2 icon tools (`tool`). */
export type TitleActionGroup = 'request' | 'consume' | 'tool';

/** Explicit unsupported-state contract: never ad-hoc. */
export type ActionAvailability =
  | { readonly state: 'enabled' }
  | { readonly state: 'disabled'; readonly reason: string }
  | { readonly state: 'hidden' };

/** Canonical reference to any title or request item across integrations. */
export interface TitleActionTarget {
  readonly integration: string;
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly status?: string | null;
  readonly detailRef?: DetailRef | null;
  /**
   * Launch-link identity when it differs from `integration`/`kind`/`id` (e.g. a request row standing for a
   * media title). `null` means this target has no launch link.
   */
  readonly linkRef?: TitleLinkTarget | null;
  /** Integration-specific record; narrowed inside its own adapter with type guards. */
  readonly payload: unknown;
}

export interface TitleActionItem {
  readonly id: TitleActionId;
  /** Menu key when a window can carry more than one action with the same id. */
  readonly menuKey?: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly variant?: 'default' | 'accent' | 'danger';
  readonly confirm?: boolean;
  readonly confirmLabel?: string;
  /** Longer explanation of what running the action does; shown as the control's tooltip. */
  readonly description?: string;
  readonly active?: boolean;
  readonly busy?: boolean;
  /** Holds this action's place (disabled and busy) while the server is still being asked about it. */
  readonly pending?: boolean;
  readonly availability: ActionAvailability;
  readonly surfaces: readonly TitleActionSurface[];
  /** Optional window layout group; defaults by action id (`request` / `consume` / `tool`). */
  readonly group?: TitleActionGroup;
  readonly priority: number;
  /** External/download link actions render `<a>` via `safeHref`; command actions render `<button>`. */
  readonly href?: string;
  readonly download?: boolean;
  readonly external?: boolean;
  readonly onRun?: () => void | Promise<void>;
  /** Optional inline sub-menu items (e.g. taste-feedback, multi-format downloads, multi-device e-reader). */
  readonly menuItems?: readonly OverflowMenuItem[];
  /** Optional quota badge attached to request actions. */
  readonly quota?: { readonly integration: string; readonly kind: string };
  /** Optional ARIA expanded state when this action controls an inline disclosure panel. */
  readonly ariaExpanded?: boolean;
  /** Optional ARIA controls target id for an inline disclosure panel. */
  readonly ariaControls?: string;
  /** Optional ref attached to the primary rendered button element. */
  readonly buttonRef?: RefObject<HTMLButtonElement>;
}

export interface SavedItemsApi {
  readonly items: readonly SavedItem[];
  readonly isSaved: (kind: string, itemId: string) => boolean;
  readonly isBusy: (kind: string, itemId: string) => boolean;
  readonly toggle: (
    request: SaveItemRequest & { readonly kind: KnownSavedItemKind },
  ) => Promise<void>;
  readonly remove: (kind: string, itemId: string) => Promise<void>;
  /** Set when the saved list could not be loaded. */
  readonly loadError?: string | null;
  /** Refetches the saved list. */
  readonly reload?: () => Promise<void>;
}

export interface EreadersApi {
  readonly smtpConfigured: boolean;
  readonly devices: readonly EreaderDevice[];
  readonly reload?: () => Promise<void>;
  readonly send: (
    bookId: number,
    input: SendBookToEreaderRequest,
  ) => Promise<SendBookToEreaderResponse>;
}

export interface QuotaBucketEntry {
  readonly integration: string;
  readonly kind: string;
  readonly label: string;
  readonly bucket: QuotaBucket;
  readonly note?: string;
}

export interface QuotaLookup {
  readonly groups: readonly QuotaGroup[];
  readonly get: (integration: string, kind: string) => QuotaBucketEntry | null;
  readonly refresh: () => Promise<void>;
}

/** Cached, batched launch-link lookup; `get` returns null until resolved or when no link exists. */
export interface TitleLinkLookup {
  readonly get: (target: TitleLinkTarget) => ResolvedTitleLink | null;
}

/** The viewer's watchlist. */
export interface WatchlistApi {
  readonly has: (mediaType: 'movie' | 'tv', tmdbId: number) => boolean;
  readonly isBusy: (mediaType: 'movie' | 'tv', tmdbId: number) => boolean;
  readonly toggle: (mediaType: 'movie' | 'tv', tmdbId: number, title?: string) => Promise<void>;
}

export type { MediaBackendCapabilities, MediaBackendInfo };

export interface TitleActionContext {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Signed-in viewer's username, used to recognise the viewer's own requests. */
  readonly username?: string | null;
  readonly isAdmin: boolean;
  readonly featureAvailable: (id: string) => boolean;
  readonly saved: SavedItemsApi;
  readonly ereaders: EreadersApi;
  readonly quotas: QuotaLookup;
  readonly issueProviders: readonly IssueProviderInfo[];
  readonly mediaBackend: MediaBackendInfo | null;
  readonly titleLinks: TitleLinkLookup;
  readonly watchlist: WatchlistApi;
  readonly openDetail: (ref: DetailRef, extras?: DetailOpenExtras) => void;
  readonly navigate: (route: string) => void;
  readonly toast: ToastApi;
  readonly openReportIssue: (
    descriptor: ReportIssueDescriptor,
    onSubmitted?: () => void,
  ) => void;
}

/** Optional per-surface overrides layered onto the ambient `TitleActionContext`. */
export interface TitleActionContextOverrides {
  readonly csrfToken?: string | null;
  readonly onIssueReported?: () => void;
}

export interface TitleActionAdapter {
  /** Unique adapter slug (`[a-z0-9][a-z0-9_-]*`). */
  readonly id: string;
  readonly requiresAnyFeature?: readonly string[];
  matches(target: TitleActionTarget): boolean;
  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[];
}

export interface TitleActionRegistry {
  register(adapter: TitleActionAdapter): () => void;
  resolve(
    target: TitleActionTarget,
    surface: TitleActionSurface,
    ctx: TitleActionContext,
  ): readonly TitleActionItem[];
}
