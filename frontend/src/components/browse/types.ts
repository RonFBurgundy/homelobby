import type { ReactNode } from 'react';
import type { DetailRef } from '../../detail/types';

/** One browsable entity of a collection source (a network, a studio, a label, ...). */
export interface BrowseEntity {
  readonly id: string;
  readonly name: string;
  readonly logoUrl: string | null;
}

export interface BrowsePageResult<TItem> {
  readonly title: string;
  readonly logoUrl: string | null;
  readonly page: number;
  readonly totalPages: number;
  readonly items: ReadonlyArray<TItem>;
}

/** Capabilities the hosting view lends to a source when an item is opened. */
export interface BrowseHost {
  /** Opens the shared detail modal of whichever integration owns the ref. */
  readonly openDetail: (ref: DetailRef) => void;
}

/**
 * Descriptor for a "browse collection" integration: a Discover row of entity logo cards
 * and a paged item page per entity. Register one with `registerBrowseSource`; the row,
 * the route (`#/discover/browse/<id>/<entityId>`) and the page come for free.
 * Methods use method syntax so descriptors with a concrete `TItem` register in the
 * heterogeneous registry.
 */
export interface BrowseCollectionSource<TItem = unknown> {
  /** URL-safe slug, lowercase `[a-z0-9_-]`; unique across sources. */
  readonly id: string;
  readonly rowTitle: string;
  /** Empty when the integration is unconfigured: the row is then hidden. */
  listEntities(): Promise<ReadonlyArray<BrowseEntity>>;
  /** Rejects with an Error (message shown to the user) for unknown entities. */
  loadPage(entityId: string, page: number): Promise<BrowsePageResult<TItem>>;
  itemKey(item: TItem): string;
  renderItem(item: TItem, open: () => void): ReactNode;
  onOpenItem(item: TItem, host: BrowseHost): void;
}
