import { AlertTriangle, Bookmark, BookmarkCheck, Download } from 'lucide-react';
import {
  FEATURE_IDS,
  type ComicBook,
  type ComicSeries,
  type PodcastEpisode,
  type PodcastSummary,
  type KnownSavedItemKind,
} from '@homelobby/shared';
import { clampList, clampText, safeHref } from '../../lib';
import {
  buildComicReport,
  buildPodcastReport,
  sameOriginPoster,
} from '../../components/views/issues/issuesRegistry';
import type {
  ComicBookActionPayload,
  ComicSeriesActionPayload,
  PodcastEpisodeActionPayload,
  PodcastShowActionPayload,
} from '../targets';
import type {
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionTarget,
} from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isComicSeries(value: unknown): value is ComicSeries {
  if (!isRecord(value)) return false;
  return (
    typeof value.sourceId === 'string' &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    Array.isArray(value.authors)
  );
}

function isComicBook(value: unknown): value is ComicBook {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.downloadUrl === 'string'
  );
}

function isPodcastSummary(value: unknown): value is PodcastSummary {
  if (!isRecord(value)) return false;
  return (
    typeof value.sourceId === 'string' &&
    typeof value.id === 'string' &&
    typeof value.title === 'string'
  );
}

function isPodcastEpisode(value: unknown): value is PodcastEpisode {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.downloadUrl === 'string'
  );
}

function unwrapComicSeries(payload: unknown): ComicSeries | null {
  if (isComicSeries(payload)) return payload;
  if (isRecord(payload) && payload.kind === 'series' && isComicSeries(payload.series)) {
    return (payload as unknown as ComicSeriesActionPayload).series;
  }
  return null;
}

function unwrapComicBook(payload: unknown): { readonly book: ComicBook; readonly series?: ComicSeries } | null {
  if (isComicBook(payload)) return { book: payload };
  if (isRecord(payload) && payload.kind === 'book' && isComicBook(payload.book)) {
    const typed = payload as unknown as ComicBookActionPayload;
    return {
      book: typed.book,
      ...(isComicSeries(typed.series) ? { series: typed.series } : {}),
    };
  }
  return null;
}

function unwrapPodcastShow(payload: unknown): PodcastSummary | null {
  if (isPodcastSummary(payload)) return payload;
  if (isRecord(payload) && payload.kind === 'show' && isPodcastSummary(payload.podcast)) {
    return (payload as unknown as PodcastShowActionPayload).podcast;
  }
  return null;
}

function unwrapPodcastEpisode(
  payload: unknown,
): { readonly episode: PodcastEpisode; readonly podcast?: PodcastSummary } | null {
  if (isPodcastEpisode(payload)) return { episode: payload };
  if (isRecord(payload) && payload.kind === 'episode' && isPodcastEpisode(payload.episode)) {
    const typed = payload as unknown as PodcastEpisodeActionPayload;
    return {
      episode: typed.episode,
      ...(isPodcastSummary(typed.podcast) ? { podcast: typed.podcast } : {}),
    };
  }
  return null;
}

function buildSaveAction(
  kind: Extract<KnownSavedItemKind, 'comic' | 'podcast'>,
  itemId: string,
  title: string,
  authors: readonly string[],
  coverUrl: string | null,
  ctx: TitleActionContext,
): TitleActionItem {
  const saved = ctx.saved.isSaved(kind, itemId);
  const busy = ctx.saved.isBusy(kind, itemId);
  return {
    id: 'save',
    label: saved ? 'Saved' : 'Save',
    ariaLabel: saved ? 'Remove from saved' : `Save ${kind}`,
    icon: saved ? BookmarkCheck : Bookmark,
    active: saved,
    busy,
    availability: ctx.csrfToken
      ? { state: 'enabled' }
      : { state: 'disabled', reason: 'Sign in required to save items' },
    surfaces: ['window', 'row-tools'],
    group: 'tool',
    priority: 10,
    onRun: () =>
      ctx.saved.toggle({
        kind,
        itemId,
        title: clampText(title, 500),
        authors: clampList(authors, 20, 200),
        coverUrl,
      }),
  };
}

function buildDownloadAction(
  title: string,
  downloadUrl: string,
  surfaces: TitleActionItem['surfaces'] = ['row-tools'],
): TitleActionItem {
  const resolvedHref = safeHref(downloadUrl);
  return {
    id: 'download',
    label: 'Download',
    ariaLabel: `Download ${title}`,
    icon: Download,
    variant: 'accent',
    download: true,
    href: resolvedHref ?? '',
    availability: resolvedHref
      ? { state: 'enabled' }
      : { state: 'disabled', reason: 'Download unavailable' },
    surfaces,
    priority: 30,
  };
}

function buildReportAction(
  surfaces: TitleActionItem['surfaces'],
  onRun: () => void,
): TitleActionItem {
  return {
    id: 'report-issue',
    label: 'Report issue',
    ariaLabel: 'Report issue',
    icon: AlertTriangle,
    variant: 'default',
    availability: { state: 'enabled' },
    surfaces,
    group: 'tool',
    priority: 50,
    onRun,
  };
}

/**
 * Title action adapter for Comics (Komga, Kavita, or any registered comics source)
 * and Podcasts (Audiobookshelf or any registered podcast source).
 * Supports `save`, `download` (disabled-with-reason when no safe URL), and `report-issue`.
 * `open-in-app` comes from the shared `openInApp` adapter.
 */
export const libraryAdapter: TitleActionAdapter = {
  id: 'library',
  requiresAnyFeature: [FEATURE_IDS.comics, FEATURE_IDS.podcasts],

  matches(target: TitleActionTarget): boolean {
    if (target.kind === 'comic') return unwrapComicSeries(target.payload) !== null;
    if (target.kind === 'comic-book') return unwrapComicBook(target.payload) !== null;
    if (target.kind === 'podcast') return unwrapPodcastShow(target.payload) !== null;
    if (target.kind === 'podcast-episode') return unwrapPodcastEpisode(target.payload) !== null;
    return false;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    const canReport = Boolean(ctx.csrfToken) && ctx.featureAvailable(FEATURE_IDS.issues);

    if (target.kind === 'comic') {
      if (!ctx.featureAvailable(FEATURE_IDS.comics)) return [];
      const series = unwrapComicSeries(target.payload);
      if (!series) return [];
      const itemId = `${series.sourceId}:${series.id}`;
      const items: TitleActionItem[] = [
        buildSaveAction('comic', itemId, series.title, series.authors, series.coverUrl, ctx),
      ];
      if (canReport) {
        const creator = series.authors[0] ?? series.publisher ?? null;
        items.push(
          buildReportAction(['window', 'row-tools'], () =>
            ctx.openReportIssue(buildComicReport(itemId, series.title, creator, series.coverUrl)),
          ),
        );
      }
      return items;
    }

    if (target.kind === 'comic-book') {
      if (!ctx.featureAvailable(FEATURE_IDS.comics)) return [];
      const unwrapped = unwrapComicBook(target.payload);
      if (!unwrapped) return [];
      const { book, series } = unwrapped;
      const items: TitleActionItem[] = [buildDownloadAction(book.title, book.downloadUrl)];
      // Issues are filed against the series: the Issues page and the server's cover both key on it.
      if (canReport && series) {
        const creator = series.authors[0] ?? series.publisher ?? null;
        items.push(
          buildReportAction(['row-tools'], () =>
            ctx.openReportIssue(
              buildComicReport(
                `${series.sourceId}:${series.id}`,
                `${series.title} · ${book.title}`,
                creator,
                sameOriginPoster(book.coverUrl) ?? series.coverUrl,
              ),
            ),
          ),
        );
      }
      return items;
    }

    if (target.kind === 'podcast') {
      if (!ctx.featureAvailable(FEATURE_IDS.podcasts)) return [];
      const podcast = unwrapPodcastShow(target.payload);
      if (!podcast) return [];
      const itemId = `${podcast.sourceId}:${podcast.id}`;
      const authors = podcast.author ? [podcast.author] : [];
      const items: TitleActionItem[] = [
        buildSaveAction('podcast', itemId, podcast.title, authors, podcast.coverUrl, ctx),
      ];
      if (canReport) {
        items.push(
          buildReportAction(['window', 'row-tools'], () =>
            ctx.openReportIssue(
              buildPodcastReport(itemId, podcast.title, podcast.author, podcast.coverUrl),
            ),
          ),
        );
      }
      return items;
    }

    if (target.kind === 'podcast-episode') {
      if (!ctx.featureAvailable(FEATURE_IDS.podcasts)) return [];
      const unwrapped = unwrapPodcastEpisode(target.payload);
      if (!unwrapped) return [];
      const { episode, podcast } = unwrapped;
      const items: TitleActionItem[] = [
        buildDownloadAction(episode.title, episode.downloadUrl, ['row-tools']),
      ];
      if (canReport && podcast) {
        items.push(
          buildReportAction(['row-tools'], () =>
            ctx.openReportIssue(
              buildPodcastReport(
                `${podcast.sourceId}:${podcast.id}`,
                `${podcast.title} · ${episode.title}`,
                podcast.author,
                podcast.coverUrl,
              ),
            ),
          ),
        );
      }
      return items;
    }

    return [];
  },
};

export const adapter: TitleActionAdapter = libraryAdapter;
