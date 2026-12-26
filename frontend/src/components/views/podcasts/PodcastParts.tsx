import { Loader2, Podcast as PodcastIcon } from 'lucide-react';
import type { PodcastEpisode, PodcastSummary } from '@homelobby/shared';
import {
  RowActions,
  TitleToolRow,
  podcastActionTarget,
  podcastEpisodeActionTarget,
} from '../../../actions';
import { ArtCard, ListRow, Modal, StatusChip } from '../../ui';
import { formatEpisodeDate, formatEpisodeDuration, formatEpisodeSize } from './podcastFormat';

/** Saved-item key for a podcast (`<sourceId>:<podcastId>`). */
export function podcastSavedId(podcast: Pick<PodcastSummary, 'sourceId' | 'id'>): string {
  return `${podcast.sourceId}:${podcast.id}`;
}

export interface PodcastCardProps {
  readonly podcast: PodcastSummary;
  readonly onOpen: (podcast: PodcastSummary) => void;
}

export function PodcastCard({ podcast, onOpen }: PodcastCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="square"
      imageUrl={podcast.coverUrl}
      imageAlt={`Cover for ${podcast.title}`}
      placeholderIcon={<PodcastIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={podcast.title}
      subtitle={podcast.author ?? 'Unknown host'}
      tag={<StatusChip tone="neutral" label="PODCAST" />}
      meta={
        <p className="font-mono text-amber">
          {podcast.episodeCount} {podcast.episodeCount === 1 ? 'episode' : 'episodes'}
        </p>
      }
      onOpen={() => onOpen(podcast)}
    />
  );
}

export interface PodcastGridProps {
  readonly podcasts: readonly PodcastSummary[];
  readonly gridClass: string;
  readonly onOpen: (podcast: PodcastSummary) => void;
}

export function PodcastGrid({
  podcasts,
  gridClass,
  onOpen,
}: PodcastGridProps): JSX.Element {
  return (
    <div className={gridClass}>
      {podcasts.map((podcast) => (
        <PodcastCard key={podcastSavedId(podcast)} podcast={podcast} onOpen={onOpen} />
      ))}
    </div>
  );
}

export interface EpisodeListProps {
  readonly episodes: readonly PodcastEpisode[];
  readonly podcast?: PodcastSummary;
}

/** Newest-first episode rows; descriptions are plain text, so they render as text nodes only. */
export function EpisodeList({ episodes, podcast }: EpisodeListProps): JSX.Element {
  return (
    <ul className="space-y-2" aria-label="Episodes">
      {episodes.map((episode) => {
        const date = formatEpisodeDate(episode.publishedAt);
        const duration = formatEpisodeDuration(episode.durationSeconds);
        const size = formatEpisodeSize(episode.sizeBytes);
        const numbering =
          episode.season || episode.episode
            ? [episode.season ? `S${episode.season}` : null, episode.episode ? `E${episode.episode}` : null]
                .filter((part): part is string => part !== null)
                .join(' ')
            : null;
        const facts = [date, duration, size].filter((part): part is string => part !== null);
        return (
          <ListRow
            key={episode.id}
            title={episode.title}
            subtitle={facts.length > 0 ? facts.join(' · ') : undefined}
            tag={numbering ? <StatusChip tone="neutral" label={numbering} /> : undefined}
            tools={<RowActions target={podcastEpisodeActionTarget(episode, podcast)} />}
          >
            {episode.description ? (
              <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs text-ink-secondary">
                {episode.description}
              </p>
            ) : null}
          </ListRow>
        );
      })}
    </ul>
  );
}

export interface PodcastDetailModalProps {
  readonly podcast: PodcastSummary;
  readonly episodes: readonly PodcastEpisode[];
  readonly totalEpisodes: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly onClose: () => void;
  readonly csrfToken?: string | null;
}

export function PodcastDetailModal({
  podcast,
  episodes,
  totalEpisodes,
  loading,
  error,
  hasMore,
  onLoadMore,
  onClose,
  csrfToken = null,
}: PodcastDetailModalProps): JSX.Element {
  const actionTarget = podcastActionTarget(podcast);

  return (
    <Modal
      open
      onClose={onClose}
      title={podcast.title}
      size="lg"
      closeLabel="Close podcast details"
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="mx-auto aspect-square w-32 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
          {podcast.coverUrl ? (
            <img
              src={podcast.coverUrl}
              alt={`Cover for ${podcast.title}`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-amber/60">
              <PodcastIcon className="h-10 w-10" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          {podcast.author ? <p className="text-xs text-amber">{podcast.author}</p> : null}
          {podcast.description ? (
            <p className="whitespace-pre-line text-xs text-ink-secondary">{podcast.description}</p>
          ) : null}
          <p className="font-mono text-micro uppercase tracking-wider text-ink-muted">
            {totalEpisodes} {totalEpisodes === 1 ? 'episode' : 'episodes'}, newest first
          </p>
          <TitleToolRow target={actionTarget} csrfToken={csrfToken} className="pt-1" />
        </div>
      </div>

      <div className="mt-5">
        {error ? (
          <div
            role="alert"
            className="mb-3 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {error}
          </div>
        ) : null}
        {episodes.length > 0 ? <EpisodeList episodes={episodes} podcast={podcast} /> : null}
        {!loading && !error && episodes.length === 0 ? (
          <p className="text-xs text-ink-muted">No episodes yet.</p>
        ) : null}
        {loading ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-ink-muted" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Loading episodes…
          </p>
        ) : null}
        {hasMore && !loading ? (
          <div className="mt-3 flex justify-center">
            <button type="button" onClick={onLoadMore} className="tape-deck-btn h-9 px-4 text-xs">
              Load more episodes
            </button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
