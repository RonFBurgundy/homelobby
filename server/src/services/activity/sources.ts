import type Database from 'better-sqlite3';
import { ActivityKindSchema, type ActivityUser, type AuthUser } from '@homelobby/shared';
import { listActivityEventsForUser } from '../../db/activityEvents.js';
import type { FeatureGate } from '../features/visibility.js';
import { buildRecentFeed } from '../requests/feed.js';
import type { RequestSourceLogger, RequestSourceRegistry } from '../requests/types.js';
import type { PersonalStatsSourceRegistry } from '../stats/types.js';
import type { ActivitySource, ActivitySourceItem } from './types.js';

interface BookDownloadRow {
  readonly id: number;
  readonly title: string;
  readonly authors: string;
  readonly format: string;
  readonly downloaded_at: string;
}

interface BookBookmarkRow {
  readonly book_id: number;
  readonly title: string;
  readonly authors: string;
  readonly created_at: string;
}

interface WatchlistRow {
  readonly media_type: string;
  readonly tmdb_id: number;
  readonly title: string | null;
  readonly added_at: string;
}

interface SavedItemRow {
  readonly kind: string;
  readonly item_id: string;
  readonly title: string;
  readonly authors: string;
  readonly created_at: string;
}

function toActivityUser(user: AuthUser): ActivityUser {
  return {
    id: user.id,
    username: user.username,
    thumb: user.thumb,
  };
}

function parseAuthorsSubtitle(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const names = parsed.filter(
      (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
    );
    return names.length > 0 ? names.join(', ') : null;
  } catch {
    return null;
  }
}

export interface CreateLocalActivitySourceOptions {
  readonly db: Database.Database;
}

export function createLocalActivitySource({
  db,
}: CreateLocalActivitySourceOptions): ActivitySource {
  const selectDownloads = db.prepare<[number, number], BookDownloadRow>(
    `SELECT id, title, authors, format, downloaded_at
     FROM book_downloads
     WHERE user_id = ?
     ORDER BY downloaded_at DESC
     LIMIT ?`,
  );
  const selectBookmarks = db.prepare<[number, number], BookBookmarkRow>(
    `SELECT book_id, title, authors, created_at
     FROM book_bookmarks
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
  );
  const selectWatchlist = db.prepare<[number, number], WatchlistRow>(
    `SELECT media_type, tmdb_id, title, added_at
     FROM watchlist_items
     WHERE user_id = ?
     ORDER BY added_at DESC
     LIMIT ?`,
  );
  const selectSaved = db.prepare<[number, number], SavedItemRow>(
    `SELECT kind, item_id, title, authors, created_at
     FROM saved_items
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
  );

  return {
    id: 'homelobby',
    serviceSlug: 'homelobby',
    kinds: ['downloaded', 'bookmarked', 'watchlisted', 'saved'],
    isConfigured: () => true,
    async list(user, { limit }): Promise<ActivitySourceItem[]> {
      const activityUser = toActivityUser(user);
      const items: ActivitySourceItem[] = [];

      for (const row of selectDownloads.all(user.id, limit)) {
        items.push({
          id: `download:${row.id}`,
          kind: 'downloaded',
          serviceSlug: 'homelobby',
          user: activityUser,
          title: row.title,
          subtitle: parseAuthorsSubtitle(row.authors),
          mediaType: 'ebook',
          detail: row.format.toUpperCase(),
          occurredAt: row.downloaded_at,
        });
      }

      for (const row of selectBookmarks.all(user.id, limit)) {
        items.push({
          id: `bookmark:${row.book_id}`,
          kind: 'bookmarked',
          serviceSlug: 'homelobby',
          user: activityUser,
          title: row.title,
          subtitle: parseAuthorsSubtitle(row.authors),
          mediaType: 'ebook',
          detail: null,
          occurredAt: row.created_at,
        });
      }

      for (const row of selectWatchlist.all(user.id, limit)) {
        items.push({
          id: `watchlist:${row.media_type}:${row.tmdb_id}`,
          kind: 'watchlisted',
          serviceSlug: 'homelobby',
          user: activityUser,
          title: row.title ?? 'Untitled',
          subtitle: null,
          mediaType: row.media_type,
          detail: null,
          occurredAt: row.added_at,
        });
      }

      for (const row of selectSaved.all(user.id, limit)) {
        items.push({
          id: `saved:${row.kind}:${row.item_id}`,
          kind: 'saved',
          serviceSlug: 'homelobby',
          user: activityUser,
          title: row.title,
          subtitle: parseAuthorsSubtitle(row.authors),
          mediaType: row.kind,
          detail: null,
          occurredAt: row.created_at,
        });
      }

      for (const row of listActivityEventsForUser(db, user.id, limit)) {
        const parsedKind = ActivityKindSchema.safeParse(row.kind);
        if (!parsedKind.success) continue;
        items.push({
          id: `event:${row.id}`,
          kind: parsedKind.data,
          serviceSlug: row.service_slug,
          user: activityUser,
          title: row.title,
          subtitle: row.subtitle,
          mediaType: row.media_type,
          detail: row.detail,
          occurredAt: row.occurred_at,
        });
      }

      return items;
    },
  };
}

export interface CreateRequestActivitySourceOptions {
  readonly requestSources: RequestSourceRegistry;
  readonly features?: FeatureGate;
  readonly log: RequestSourceLogger;
}

export function createRequestActivitySource({
  requestSources,
  features,
  log,
}: CreateRequestActivitySourceOptions): ActivitySource {
  return {
    id: 'requests',
    serviceSlug: 'homelobby',
    kinds: ['requested'],
    isConfigured: () => requestSources.list().some((source) => source.isConfigured()),
    async list(user, { limit }): Promise<ActivitySourceItem[]> {
      const activityUser = toActivityUser(user);
      const recent = await buildRecentFeed(requestSources, {
        viewer: user,
        isAdmin: false,
        take: limit,
        ...(features !== undefined ? { features } : {}),
        log,
      });

      return recent.map((item) => ({
        id: `request:${item.sourceId}:${item.id}`,
        kind: 'requested',
        serviceSlug: item.sourceId,
        user: activityUser,
        title: item.title,
        subtitle: item.subtitle,
        mediaType: item.mediaType,
        detail: item.status,
        occurredAt: item.createdAt,
      }));
    },
  };
}

export interface CreateWatchActivitySourceOptions {
  readonly personalStats: PersonalStatsSourceRegistry;
}

export function createWatchActivitySource({
  personalStats,
}: CreateWatchActivitySourceOptions): ActivitySource {
  return {
    id: 'watch',
    serviceSlug: 'homelobby',
    kinds: ['watched'],
    isConfigured: () => personalStats.list().some((source) => source.isConfigured()),
    async list(user, { limit }): Promise<ActivitySourceItem[]> {
      const source = personalStats
        .list()
        .find((candidate) => candidate.isConfigured() && candidate.handles(user));
      if (source === undefined) return [];

      const history = await source.provider.getHistoryForUser(user, {
        start: 0,
        length: Math.min(limit, 50),
      });
      if (!history.configured) return [];

      const activityUser = toActivityUser(user);
      return history.items.map((item) => ({
        id: `watch:${item.id}`,
        kind: 'watched',
        serviceSlug: source.serviceSlug,
        user: activityUser,
        title: item.title,
        subtitle: null,
        mediaType: item.mediaType,
        detail:
          item.percentComplete >= 90 ? null : `${Math.round(item.percentComplete)}% watched`,
        occurredAt: item.date,
      }));
    },
  };
}
