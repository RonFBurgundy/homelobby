import type { ComponentType } from 'react';
import type {
  RecentRequestItem,
  RequestListScope,
  RequestStatus,
  SeerrRequestRecord,
} from '@homelobby/shared';
import type { TitleActionTarget } from '../actions/types';
import type { DetailRef } from '../detail/types';
import type { FeatureRequirement } from '../features/availability';
import type { ReportIssueDescriptor } from '../components/views/issues/issuesRegistry';
import type { BookDownloadView } from '../components/views/requests/bookDownload';

export interface RequestRowActionControls {
  readonly cancelling: boolean;
  readonly editing: boolean;
  readonly onToggleEdit?: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
}

export interface SeasonEditTarget {
  readonly requestId: number;
  readonly mediaId: number;
  readonly seasons: readonly number[];
}

export interface UnifiedRequestItem {
  readonly key: string;
  /** Id of the adapter that produced this item (also the filter chip id). */
  readonly adapterId?: string;
  readonly domain: string;
  readonly domainLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly coverUrl: string | null;
  readonly status: RequestStatus;
  readonly createdAt: string;
  readonly sortTime: number;
  readonly requestedBy?: string | null;
  readonly requestedByViewer?: boolean;
  /** Server-computed: the only thing a cancel control is rendered from. */
  readonly canCancel: boolean;
  /** Server-computed: cancelling drops the record but cannot stop a download already started. */
  readonly cancelRemovesRecordOnly?: boolean;
  /** The title window this row opens, when its source has one. */
  readonly detailRef?: DetailRef | null;
  /** Handed to the title window this row opens, so it can offer what the row offers. */
  readonly existingRequest?: RecentRequestItem;
  /** Set only for pending Seerr TV requests whose seasons can be edited. */
  readonly seasonEdit?: SeasonEditTarget | null;
  /** Called after the season editor saved; lets the owning adapter update its rows. */
  readonly onSeasonsSaved?: (record: SeerrRequestRecord) => void;
  readonly onCancel: () => Promise<void>;
  readonly issueTarget: ReportIssueDescriptor | null;
  readonly groupId: string | null;
  readonly groupKind: string | null;
  readonly groupLabel: string | null;
  /** Shelfmark download progress for an approved book request, when known. */
  readonly download?: BookDownloadView | null;
  /** Raw cancel that throws on failure (used by the group bulk action). Falls back to onCancel. */
  readonly cancelRequest?: () => Promise<void>;
  /** Placeholder icon when there is no cover; falls back to the domain presentation. */
  readonly icon?: ComponentType<{ className?: string }>;
  /**
   * Optional builder producing a `TitleActionTarget` rendered via the shared `<RowActions>`
   * registry instead of hand-built row buttons.
   */
  readonly buildRowActionTarget?: (controls: RequestRowActionControls) => TitleActionTarget;
}

/** What the My Requests view hands every adapter hook. */
export interface RequestUiContext {
  readonly userId: number | null;
  readonly csrfToken: string | null;
  readonly scope?: RequestListScope;
  /** Runs a cancel with the view's busy/error/refresh handling. */
  readonly runCancel: (
    key: string,
    fn: () => Promise<void>,
    removesRecordOnly?: boolean,
  ) => Promise<void>;
}

export interface RequestUiRefreshOptions {
  readonly silent?: boolean;
}

export interface RequestUiSource {
  readonly items: readonly UnifiedRequestItem[];
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly loadMoreError: string | null;
  readonly hasMore: boolean;
  /** null while unknown; false hides nothing today but lets an adapter report "not set up". */
  readonly configured: boolean | null;
  loadMore(): Promise<void>;
  refresh(options?: RequestUiRefreshOptions): Promise<void>;
}

export interface RequestUiAdapter extends FeatureRequirement {
  /** Lowercase slug, unique per registry; also the filter chip id. */
  readonly id: string;
  readonly domain: string;
  /** Filter chip label. */
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  /** Ascending; ties keep registration order. */
  readonly order: number;
  /**
   * A React hook. The view calls it for every registered adapter on each render, in
   * registry order, after `requiresAnyFeature` filtering. The view is keyed by the available
   * feature set, so hook order is stable for as long as one view instance lives.
   */
  useItems(ctx: RequestUiContext): RequestUiSource;
}
