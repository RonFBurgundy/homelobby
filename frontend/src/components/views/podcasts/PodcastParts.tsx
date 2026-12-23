import { useEffect, useId } from 'react';
import { Bookmark, Download, Loader2, Podcast as PodcastIcon, X } from 'lucide-react';
import type { PodcastEpisode, PodcastSummary } from '@homelobby/shared';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';
import { ArtCard, ListRow, StatusChip, ToolButton } from '../../ui';
import { formatEpisodeDate, formatEpisodeDuration, formatEpisodeSize } from './podcastFormat';

/** Saved-item key for a podcast (`<sourceId>:<podcastId>`). */
export function podcastSavedId(podcast: Pick<PodcastSummary, 'sourceId' | 'id'>): string {
  return `${podcast.sourceId}:${podcast.id}`;
}

export interface PodcastCardProps {
  readonly podcast: PodcastSummary;
  readonly onOpen: (podcast: PodcastSummary) => void;
  readonly saved?: boolean;
  readonly onToggleSaved?: (podcast: PodcastSummary) => void;
  readonly saveDisabled?: boolean;
}

export function PodcastCard({
  podcast,
  onOpen,
  saved = false,
  onToggleSaved,
  saveDisabled = false,
}: PodcastCardProps): JSX.Element {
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
      tools={
        onToggleSaved ? (
          <ToolButton
            icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
            label={saved ? 'Saved' : 'Save'}
            ariaLabel={saved ? 'Remove from saved' : 'Save podcast'}
            ariaPressed={saved}
            variant={saved ? 'accent' : 'default'}
            disabled={saveDisabled}
            onClick={() => onToggleSaved(podcast)}
          />
        ) : undefined
      }
    />
  );
}

export interface PodcastGridProps {
  readonly podcasts: readonly PodcastSummary[];
  readonly gridClass: string;
  readonly onOpen: (podcast: PodcastSummary) => void;
  readonly savedIds?: ReadonlySet<string>;
  readonly onToggleSaved?: (podcast: PodcastSummary) => void;
  readonly saveDisabled?: boolean;
}

export function PodcastGrid({
  podcasts,
  gridClass,
  onOpen,
  savedIds,
  onToggleSaved,
  saveDisabled = false,
}: PodcastGridProps): JSX.Element {
  return (
    <div className={gridClass}>
      {podcasts.map((podcast) => {
        const key = podcastSavedId(podcast);
        return (
          <PodcastCard
            key={key}
            podcast={podcast}
            onOpen={onOpen}
            saved={savedIds?.has(key) ?? false}
            onToggleSaved={onToggleSaved}
            saveDisabled={saveDisabled}
          />
        );
      })}
    </div>
  );
}

export interface EpisodeListProps {
  readonly episodes: readonly PodcastEpisode[];
}

/** Newest-first episode rows; descriptions are plain text, so they render as text nodes only. */
export function EpisodeList({ episodes }: EpisodeListProps): JSX.Element {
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
            tools={
              <a
                href={episode.downloadUrl}
                download
                aria-label={`Download ${episode.title}`}
                className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-xs text-amber"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download</span>
              </a>
            }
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
  readonly saved?: boolean;
  readonly onToggleSaved?: () => void;
  readonly saveDisabled?: boolean;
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
  saved = false,
  onToggleSaved,
  saveDisabled = false,
}: PodcastDetailModalProps): JSX.Element {
  useHistoryLayer(true, onClose);
  const titleId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3
            id={titleId}
            className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
          >
            {podcast.title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close podcast details"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll min-h-0 flex-1 overflow-y-auto p-5">
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="mx-auto aspect-square w-32 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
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
                <p className="whitespace-pre-line text-xs text-[var(--text-secondary)]">{podcast.description}</p>
              ) : null}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-muted)]">
                  {totalEpisodes} {totalEpisodes === 1 ? 'episode' : 'episodes'}, newest first
                </p>
                {onToggleSaved ? (
                  <ToolButton
                    icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
                    label={saved ? 'Saved' : 'Save'}
                    ariaLabel={saved ? 'Remove from saved' : 'Save podcast'}
                    ariaPressed={saved}
                    variant={saved ? 'accent' : 'default'}
                    disabled={saveDisabled}
                    onClick={onToggleSaved}
                  />
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-5">
            {error ? (
              <div
                role="alert"
                className="mb-3 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {error}
              </div>
            ) : null}
            {episodes.length > 0 ? <EpisodeList episodes={episodes} /> : null}
            {!loading && !error && episodes.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No episodes yet.</p>
            ) : null}
            {loading ? (
              <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Loading episodes...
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
        </div>
      </div>
    </div>
  );
}
