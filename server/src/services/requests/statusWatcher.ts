import type Database from 'better-sqlite3';
import { REQUEST_STATUS_LABELS, type RequestStatus } from '@homelobby/shared';
import type {
  AvailabilityWatcher,
  NotificationLogger,
  NotifyFn,
} from '../notifications/types.js';
import { getIdentity } from '../identity/store.js';
import type { IdentityRef } from '../identity/types.js';
import type { RequestSource, WatchedRequest } from './types.js';

export const REQUEST_STATUS_WATCHER_ID = 'request-status';
export const REQUEST_WATCH_DEFAULT_INTERVAL_MS = 180_000;
export const REQUEST_WATCH_MIN_INTERVAL_MS = 60_000;
export const REQUEST_WATCH_TAKE = 50;
/** Twice the 90-day notification retention, so a pruned notification never outlives its snapshot (no re-notify). */
export const REQUEST_SNAPSHOT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

/** Statuses a user is told about; pending and downloading are silent. */
const NOTIFY_STATUSES: ReadonlySet<RequestStatus> = new Set<RequestStatus>([
  'processing',
  'partially_available',
  'available',
  'declined',
  'failed',
]);

/** Forward-progress order for the statuses that have one; declined/failed are unordered. */
const PROGRESS_RANK: Readonly<Partial<Record<string, number>>> = {
  pending: 0,
  processing: 1,
  downloading: 1,
  partially_available: 2,
  available: 3,
};

/** True when a pushed status would move a snapshot backwards (e.g. available -> processing). */
function isRegression(current: string, incoming: string): boolean {
  const from = PROGRESS_RANK[current];
  const to = PROGRESS_RANK[incoming];
  return from !== undefined && to !== undefined && to < from;
}

export type RequestWatchLogger = NotificationLogger & {
  debug?(obj: object, msg: string): void;
};

/** Reads `REQUEST_WATCH_INTERVAL_MS`: default 3 min, clamped to a 1 min floor. */
export function resolveRequestWatchIntervalMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env['REQUEST_WATCH_INTERVAL_MS']?.trim();
  if (!raw) return REQUEST_WATCH_DEFAULT_INTERVAL_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return REQUEST_WATCH_DEFAULT_INTERVAL_MS;
  return Math.max(REQUEST_WATCH_MIN_INTERVAL_MS, Math.floor(parsed));
}

/** Label shown to users; the internal "processing" state reads as "Approved". */
export function requestStatusNotificationLabel(status: RequestStatus): string {
  return status === 'processing' ? 'Approved' : REQUEST_STATUS_LABELS[status];
}

export interface CreateRequestStatusWatcherOptions {
  readonly db: Database.Database;
  readonly sources: () => readonly RequestSource[];
  readonly notify: NotifyFn;
  readonly resolveUser: (
    db: Database.Database,
    integration: string,
    ref: IdentityRef,
  ) => number | null;
  readonly log: RequestWatchLogger;
  readonly intervalMs?: number;
}

interface SnapshotRow {
  readonly status: string;
  readonly transition_seq: number;
  readonly updated_at: string;
}

export function pruneRequestStatusSnapshots(
  db: Database.Database,
  now: number = Date.now(),
): number {
  const cutoff = new Date(now - REQUEST_SNAPSHOT_RETENTION_MS).toISOString();
  return db.prepare('DELETE FROM request_status_snapshots WHERE updated_at < ?').run(cutoff)
    .changes;
}

export type ObservationOutcome = 'recorded' | 'notified' | 'unresolved' | 'failed' | 'stale';

export interface ObservationOptions {
  readonly mode: 'poll' | 'push';
  /** Poll only: the source has no snapshots yet, so record without notifying. */
  readonly seeding?: boolean;
  /**
   * Poll only: ISO time the upstream list was requested. A snapshot written after it
   * (e.g. by a webhook push while the list was in flight) is newer than this observation.
   */
  readonly fetchedAt?: string;
}

export type RequestStatusWatcher = AvailabilityWatcher & {
  applyObservation(
    source: RequestSource,
    item: WatchedRequest,
    opts: ObservationOptions,
  ): Promise<ObservationOutcome>;
};

export function createRequestStatusWatcher(
  options: CreateRequestStatusWatcherOptions,
): RequestStatusWatcher {
  const { db, notify, log } = options;

  const hasSnapshots = db.prepare<[string], { n: number }>(
    'SELECT COUNT(*) AS n FROM request_status_snapshots WHERE source = ?',
  );
  const getSnapshot = db.prepare<[string, string], SnapshotRow>(
    'SELECT status, transition_seq, updated_at FROM request_status_snapshots WHERE source = ? AND external_id = ?',
  );
  const writeSnapshot = db.prepare(
    `INSERT INTO request_status_snapshots (source, external_id, user_id, status, updated_at, transition_seq)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, external_id) DO UPDATE SET
       user_id = COALESCE(excluded.user_id, request_status_snapshots.user_id),
       status = excluded.status,
       updated_at = excluded.updated_at,
       transition_seq = excluded.transition_seq`,
  );
  const touchSnapshot = db.prepare(
    'UPDATE request_status_snapshots SET updated_at = ? WHERE source = ? AND external_id = ?',
  );
  const identityHolder = db.prepare<[string, string], { user_id: number }>(
    'SELECT user_id FROM external_identities WHERE integration = ? AND external_id = ?',
  );
  const usersByName = db.prepare<[string], { id: number }>(
    'SELECT id FROM users WHERE lower(username) = ? LIMIT 2',
  );

  function resolveOwner(source: RequestSource, item: WatchedRequest): number | null {
    const { owner } = item;
    // 1. Alternate identities (the requester's Plex id, written at sign-in) are the most reliable.
    const alternates = owner.alternates ?? [];
    for (const alt of alternates) {
      const viaAlt = options.resolveUser(db, alt.integration, { externalId: alt.externalId });
      if (viaAlt !== null) return viaAlt;
    }
    // 2. The source's own identity map.
    const ref: IdentityRef = {
      ...(owner.externalId ? { externalId: owner.externalId } : {}),
      ...(owner.username ? { username: owner.username } : {}),
      ...(owner.email ? { email: owner.email } : {}),
    };
    const mapped = options.resolveUser(db, owner.integration, ref);
    if (mapped !== null) return mapped;
    // 3. Username guess, only for upstream users that are Plex users (a Plex id was supplied)
    // and only on a unique exact case-insensitive match.
    if (!alternates.some((alt) => alt.integration === 'plex')) return null;
    const needle = owner.username?.trim().toLowerCase();
    if (!needle) return null;
    const rows = usersByName.all(needle);
    const match = rows.length === 1 ? rows[0] : undefined;
    if (!match) return null;
    if (owner.externalId) {
      // The guess must not bind a request to a user whose stored identity says they are a
      // different upstream account, nor to a user when the upstream id belongs to someone else.
      const existing = getIdentity(db, match.id, owner.integration);
      if (existing && existing.externalId !== owner.externalId) {
        log.info(
          {
            source: source.id,
            userId: match.id,
            existingExternalId: existing.externalId,
            upstreamExternalId: owner.externalId,
          },
          'Request owner identity differs from the stored one; username fallback refused',
        );
        return null;
      }
      const holder = identityHolder.get(owner.integration, owner.externalId);
      if (holder && holder.user_id !== match.id) {
        log.info(
          { source: source.id, userId: match.id, holderUserId: holder.user_id },
          'Request owner identity is mapped to another user; username fallback refused',
        );
        return null;
      }
    }
    // A username guess is never persisted as a durable identity: only linkers and sign-in write those.
    return match.id;
  }

  /**
   * Single transition path shared by the poll loop and inbound webhooks. `seeding` (poll only)
   * records the item silently. A push never seeds and never moves a snapshot backwards; a poll never does either when its list predates the snapshot (it raced a webhook).
   */
  async function applyObservation(
    source: RequestSource,
    item: WatchedRequest,
    opts: ObservationOptions,
  ): Promise<ObservationOutcome> {
    const seeding = opts.mode === 'poll' && opts.seeding === true;
    const now = new Date().toISOString();
    const previous = seeding ? undefined : getSnapshot.get(source.id, item.externalId);
    if (
      previous !== undefined &&
      isRegression(previous.status, item.status) &&
      (opts.mode === 'push' || (opts.fetchedAt !== undefined && previous.updated_at > opts.fetchedAt))
    ) {
      return 'stale';
    }
    const firstSeen = !seeding && previous === undefined;
    const changed = previous !== undefined && previous.status !== item.status;
    const nextSeq = changed ? (previous?.transition_seq ?? 0) + 1 : (previous?.transition_seq ?? 0);
    if (!(changed || firstSeen) || !NOTIFY_STATUSES.has(item.status)) {
      writeSnapshot.run(source.id, item.externalId, null, item.status, now, nextSeq);
      return 'recorded';
    }
    // A notifiable transition: the snapshot only advances once the user has been told, so a
    // transition whose owner is unresolved (or whose delivery fails) is retried next run.
    const ownerUserId = resolveOwner(source, item);
    if (ownerUserId === null) {
      log.debug?.(
        { source: source.id, externalId: item.externalId, status: item.status },
        'Request owner not resolved; skipping status notification',
      );
      if (previous !== undefined) touchSnapshot.run(now, source.id, item.externalId);
      return 'unresolved';
    }
    const label = requestStatusNotificationLabel(item.status);
    let title = item.title;
    if (title === null) {
      try {
        title = item.resolveTitle ? await item.resolveTitle() : null;
      } catch (err) {
        log.warn(
          { source: source.id, err: err instanceof Error ? err.message : 'unknown error' },
          'Request title lookup failed',
        );
      }
    }
    title = title?.trim() || `Request #${item.externalId}`;
    try {
      await notify(ownerUserId, {
        source: source.id,
        kind: `request_${item.status}`,
        title: `${title}: ${label}`,
        body: `Your request for ${title} is now ${label.toLowerCase()}.`,
        link: item.link,
        dedupeKey: `${source.id}:${item.externalId}:${item.status}:${nextSeq}`,
      });
    } catch (err) {
      log.warn(
        {
          source: source.id,
          externalId: item.externalId,
          err: err instanceof Error ? err.message : 'unknown error',
        },
        'Request status notification failed; will retry',
      );
      if (previous !== undefined) touchSnapshot.run(now, source.id, item.externalId);
      return 'failed';
    }
    writeSnapshot.run(source.id, item.externalId, ownerUserId, item.status, now, nextSeq);
    return 'notified';
  }

  async function processSource(source: RequestSource): Promise<void> {
    if (!source.listForWatch) return;
    const fetchedAt = new Date().toISOString();
    const items = await source.listForWatch({ take: REQUEST_WATCH_TAKE, log });
    const seeding = (hasSnapshots.get(source.id)?.n ?? 0) === 0;
    for (const item of items) {
      await applyObservation(source, item, { mode: 'poll', seeding, fetchedAt });
    }
  }

  return {
    applyObservation,
    id: REQUEST_STATUS_WATCHER_ID,
    intervalMs: options.intervalMs ?? resolveRequestWatchIntervalMs(),
    async run(): Promise<void> {
      for (const source of options.sources()) {
        if (source.nativeInbox || source.selfNotifies || !source.listForWatch) continue;
        if (!source.isConfigured()) continue;
        try {
          await processSource(source);
        } catch (err) {
          log.warn(
            { watcher: REQUEST_STATUS_WATCHER_ID, source: source.id, err: err instanceof Error ? err.message : 'unknown error' },
            'Request status watch failed for source',
          );
        }
      }
    },
  };
}
