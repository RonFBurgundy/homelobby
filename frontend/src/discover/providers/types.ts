import type { ReactNode } from 'react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  ComicSeries,
  PodcastSummary,
  RecentPodcastEpisode,
  RecentRequestItem,
} from '@homelobby/shared';
import type { DiscoverFilter } from '../filters';

export type RegisterRowRef = (key: string, el: HTMLElement | null) => void;

export interface UnifiedRowEntry {
  readonly key: string;
  readonly title: string;
  readonly render: (isFocused: boolean, registerRowRef: RegisterRowRef) => JSX.Element;
}

/** Callbacks the unified-row builders need from the hosting Discover view. */
export interface UnifiedRowsActions {
  readonly renderRecentRow: (
    items: readonly RecentRequestItem[],
    isFocused: boolean,
    registerRow: RegisterRowRef,
  ) => JSX.Element;
  readonly openSeerrDetail: (mediaType: 'movie' | 'tv', id: number) => void;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly openBook: (book: BookItem) => void;
  readonly openAudiobook: (item: AudiobookItem) => void;
  readonly openDiscoverBook: (book: BookDiscoverItem) => void;
  readonly openComic: (series: ComicSeries) => void;
  readonly openPodcast: (podcast: PodcastSummary) => void;
  readonly openPodcastEpisode: (episode: RecentPodcastEpisode) => void;
  readonly onNavigate: (tab: string) => void;
  readonly setFilter: (next: DiscoverFilter) => void;
  readonly loadMoreMusicRow: (key: string) => Promise<void>;
}

/**
 * One fetch of the shared Discover load. The view starts every step in the same effect
 * tick, waits for all of them, then applies each settled result in one batch.
 */
export interface DiscoverLoadStartOptions {
  /** Set on explicit user Refresh clicks to bypass short-lived upstream SWR caches. */
  readonly fresh?: boolean;
}

export interface DiscoverLoadStep<T> {
  readonly start: (options?: DiscoverLoadStartOptions) => Promise<T>;
  readonly apply: (result: PromiseSettledResult<T>) => void;
}

/** What a filter tab renderer needs from the hosting view. */
export interface FilterViewContext {
  readonly focusedKey: string | null;
  readonly registerRowRef: RegisterRowRef;
  readonly renderFilteredRecent: (isFocused?: boolean) => ReactNode;
  /** Rows other providers share with this filter. */
  readonly extraRows: ReactNode;
  readonly onboardingBanner: ReactNode;
}
