import type Database from 'better-sqlite3';
import {
  ActivityKindSchema,
  type ActivityKind,
  type ActivityUser,
  type AuthUser,
} from '@homelobby/shared';
import { listActivityEventsForUser } from '../../db/activityEvents.js';
import { filterVisible, type FeatureGate } from '../features/visibility.js';
import { buildRecentFeed } from '../requests/feed.js';
import { redactLogError } from '../requests/redact.js';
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

interface KindCountRow {
  readonly kind: string;
  readonly service_slug: string;
  readonly count: number;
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
  const countDownloads = db.prepare<[number], { readonly count: number }>(
    'SELECT COUNT(*) AS count FROM book_downloads WHERE user_id = ?',
  );
  const countEvents = db.prepare<[number], KindCountRow>(
    `SELECT kind, service_slug, COUNT(*) AS count
     FROM user_activity_events
     WHERE user_id = ?
     GROUP BY kind, service_slug`,
  );

  return {
    id: 'homelobby',
    serviceSlug: 'homelobby',
    kinds: ['downloaded', 'watchlisted', 'saved'],
    isConfigured: () => true,
    async list(user, { limit, kinds }): Promise<ActivitySourceItem[]> {
      const activityUser = toActivityUser(user);
      const items: ActivitySourceItem[] = [];
      const wantsDownloads =
        kinds === undefined || kinds.length === 0 || kinds.includes('downloaded');

      for (const row of wantsDownloads ? selectDownloads.all(user.id, limit) : []) {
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

      for (const row of listActivityEventsForUser(db, user.id, limit, kinds)) {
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
    async countByKind(user) {
      const counts: Array<{ kind: ActivityKind; serviceSlug: string; count: number }> = [];
      const downloads = countDownloads.get(user.id)?.count ?? 0;
      counts.push({ kind: 'downloaded', serviceSlug: 'homelobby', count: downloads });
      for (const row of countEvents.all(user.id)) {
        const parsedKind = ActivityKindSchema.safeParse(row.kind);
        if (!parsedKind.success) continue;
        counts.push({ kind: parsedKind.data, serviceSlug: row.service_slug, count: row.count });
      }
      return counts;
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
    async countByKind(user) {
      const countable = filterVisible(features, requestSources.list(), user).filter((source) =>
        source.isConfigured(),
      );
      const rows = await Promise.all(
        countable.map(async (source) => {
          if (source.countForViewer === undefined) return null;
          try {
            const count = await source.countForViewer({ viewer: user, log });
            return count === null
              ? null
              : { kind: 'requested' as const, serviceSlug: source.id, count };
          } catch (err) {
            log.warn(
              { sourceId: source.id, err: redactLogError(err) },
              'Request source count failed; counting fetched requests instead',
            );
            return null;
          }
        }),
      );
      return rows.filter((row) => row !== null);
    },
  };
}

export interface CreateWatchActivitySourceOptions {
  readonly personalStats: PersonalStatsSourceRegistry;
}

export function createWatchActivitySource({
  personalStats,
}: CreateWatchActivitySourceOptions): ActivitySource {
  const sourceFor = (user: AuthUser) =>
    personalStats.list().find((candidate) => candidate.isConfigured() && candidate.handles(user));

  return {
    id: 'watch',
    serviceSlug: 'homelobby',
    kinds: ['watched'],
    isConfigured: () => personalStats.list().some((source) => source.isConfigured()),
    async list(user, { limit }): Promise<ActivitySourceItem[]> {
      const source = sourceFor(user);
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
    async countByKind(user) {
      const source = sourceFor(user);
      if (source === undefined) return [];
      const history = await source.provider.getHistoryForUser(user, { start: 0, length: 1 });
      if (!history.configured || history.total === undefined) return [];
      return [{ kind: 'watched', serviceSlug: source.serviceSlug, count: history.total }];
    },
  };
}
