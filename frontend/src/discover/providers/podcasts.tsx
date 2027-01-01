import { useMemo, useState } from 'react';
import { Podcast as PodcastIcon } from 'lucide-react';
import type { RecentPodcastEpisode } from '@homelobby/shared';
import { ArtCard, FeedRowFrame, StatusChip } from '../../components/ui';
import { SeeMoreCard } from '../../components/media';
import {
  formatEpisodeDate,
  formatEpisodeDuration,
} from '../../components/views/podcasts/podcastFormat';
import { fetchRecentPodcastEpisodes } from '../../services/podcastsApi';
import {
  activeGenre,
  collectGenres,
  matchesGenre,
  useFeedFilters,
  type FeedFilterOption,
  type FeedFilters,
} from '../feedFilters';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type RecentPodcastEpisodesResult = Awaited<ReturnType<typeof fetchRecentPodcastEpisodes>>;

export const RECENT_PODCAST_EPISODES_ROW_KEY = 'podcasts_recent';
const RECENT_PODCAST_EPISODES_LIMIT = 20;

function RecentPodcastEpisodeCard({
  episode,
  onOpen,
}: {
  readonly episode: RecentPodcastEpisode;
  readonly onOpen: (episode: RecentPodcastEpisode) => void;
}): JSX.Element {
  const date = formatEpisodeDate(episode.publishedAt);
  const duration = formatEpisodeDuration(episode.durationSeconds);
  const facts = [date, duration].filter((part): part is string => part !== null);

  return (
    <ArtCard
      aspect="square"
      imageUrl={episode.coverUrl}
      imageAlt={`Cover for ${episode.podcastTitle ?? episode.title}`}
      placeholderIcon={<PodcastIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={episode.title}
      subtitle={episode.podcastTitle ?? 'Podcast'}
      tag={<StatusChip tone="neutral" label="EPISODE" />}
      meta={facts.length > 0 ? <p className="font-mono text-amber">{facts.join(' · ')}</p> : undefined}
      onOpen={() => onOpen(episode)}
    />
  );
}

export function buildPodcastRows(
  podcastsConfigured: boolean,
  recentEpisodes: readonly RecentPodcastEpisode[],
  actions: Pick<UnifiedRowsActions, 'openPodcastEpisode' | 'onNavigate'>,
): UnifiedRowEntry[] {
  const { openPodcastEpisode, onNavigate } = actions;
  if (!podcastsConfigured || recentEpisodes.length === 0) {
    return [];
  }

  return [
    {
      key: RECENT_PODCAST_EPISODES_ROW_KEY,
      title: 'New podcast episodes',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key={RECENT_PODCAST_EPISODES_ROW_KEY}
          rowKey={RECENT_PODCAST_EPISODES_ROW_KEY}
          title="New podcast episodes"
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="square"
          fullWidth
        >
          {recentEpisodes.map((episode) => (
            <RecentPodcastEpisodeCard
              key={`${episode.sourceId}:${episode.podcastId}:${episode.id}`}
              episode={episode}
              onOpen={openPodcastEpisode}
            />
          ))}
          <SeeMoreCard
            variant="square"
            label="Browse podcasts"
            subtitle="All shows"
            onClick={() => onNavigate('podcasts')}
          />
        </FeedRowFrame>
      ),
    },
  ];
}

export interface PodcastsDiscoverState {
  readonly load: DiscoverLoadStep<RecentPodcastEpisodesResult>;
  readonly configured: boolean;
  readonly recentEpisodes: RecentPodcastEpisode[];
  readonly filters: FeedFilters;
}

/** The Podcasts tab's episodes under its genre filter. */
export function filterPodcastsFeed(
  podcasts: Pick<PodcastsDiscoverState, 'recentEpisodes' | 'filters'>,
): {
  readonly options: FeedFilterOption[];
  readonly genre: string | null;
  readonly episodes: readonly RecentPodcastEpisode[];
} {
  const { recentEpisodes, filters } = podcasts;
  const options = collectGenres(recentEpisodes, (episode) => episode.genres);
  const genre = activeGenre(filters.genre, options);
  const episodes =
    genre === null
      ? recentEpisodes
      : recentEpisodes.filter((episode) => matchesGenre(episode.genres, genre));
  return { options, genre, episodes };
}

export function usePodcastsDiscover(): PodcastsDiscoverState {
  const [configured, setConfigured] = useState<boolean>(false);
  const [recentEpisodes, setRecentEpisodes] = useState<RecentPodcastEpisode[]>([]);

  const filters = useFeedFilters();

  const load = useMemo<DiscoverLoadStep<RecentPodcastEpisodesResult>>(
    () => ({
      start: () => fetchRecentPodcastEpisodes(RECENT_PODCAST_EPISODES_LIMIT),
      apply: (res) => {
        if (res.status === 'fulfilled') {
          setConfigured(res.value.configured);
          setRecentEpisodes(res.value.items);
        } else {
          setConfigured(false);
          setRecentEpisodes([]);
        }
      },
    }),
    [],
  );

  return { load, configured, recentEpisodes, filters };
}
