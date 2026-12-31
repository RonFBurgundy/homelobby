import type Database from 'better-sqlite3';
import {
  aggregateRequestStatus,
  createDefaultRequestStatusRegistry,
  type AuthUser,
  type MusicRequestRecord,
  type RequestCancelSummary,
} from '@homelobby/shared';
import { listPlexUsernamesMap } from '../../../db/index.js';
import type { MusicRequestProvider } from '../../../providers/index.js';
import { toTrackseerrCancelRefusal } from '../../../providers/trackseerr/cancelRefusal.js';
import { redactLogError } from '../redact.js';
import { parseTimestampMs } from '../time.js';
import {
  RequestCancelRefusal,
  type RequestSource,
  type RequestSourceLogger,
  type SourceRecentRequestItem,
} from '../types.js';
import { isOpenRequestStatus, pickViewerRequest } from '../viewerRequest.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

const SINGLE_PREFIX = 'music:';
const GROUP_PREFIX = 'music-group:';
/** TrackSeerr's largest page. */
const COUNT_PAGE_SIZE = 200;

function groupKey(record: MusicRequestRecord, groupId: string): string {
  return `${record.userId ?? ''}|${groupId}`;
}

export function createTrackseerrRequestSource(deps: {
  readonly trackseerr: MusicRequestProvider;
  readonly db: Database.Database;
}): RequestSource {
  const { trackseerr, db } = deps;

  async function cancelOne(viewer: AuthUser, requestId: string): Promise<void> {
    try {
      await trackseerr.deleteRequest(viewer, requestId);
    } catch (err) {
      const refusal = toTrackseerrCancelRefusal(err);
      if (!refusal) throw err;
      // Keep the upstream error for the log; only the refusal's message reaches the user.
      refusal.cause = err;
      throw refusal;
    }
  }

  async function cancelGroup(
    viewer: AuthUser,
    key: string,
    log: RequestSourceLogger,
  ): Promise<RequestCancelSummary> {
    let records: readonly MusicRequestRecord[];
    try {
      records = (await trackseerr.listRequests(viewer, { allUsers: viewer.role === 'admin' })).requests;
    } catch (err) {
      throw toTrackseerrCancelRefusal(err) ?? err;
    }
    const members = records.filter(
      (r) =>
        r.group !== null &&
        groupKey(r, r.group.id) === key &&
        (viewer.role === 'admin' || r.requestedByViewer === true),
    );
    if (members.length === 0) {
      throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
    }
    const cancellable = members.filter((m) => m.canCancel);
    if (cancellable.length === 0) {
      throw new RequestCancelRefusal(403, 'forbidden', 'Not allowed to remove this request');
    }
    let failed = 0;
    for (const member of cancellable) {
      try {
        await cancelOne(viewer, member.id);
      } catch (err) {
        failed += 1;
        // The refusal hides the upstream reason from the user; keep the root cause in the log.
        log.warn(
          {
            sourceId: 'trackseerr',
            requestId: member.id,
            err: redactLogError(err instanceof Error && err.cause ? err.cause : err),
          },
          'Failed to cancel a member of a grouped request',
        );
      }
    }
    const summary: RequestCancelSummary = {
      cancelled: cancellable.length - failed,
      skipped: members.length - cancellable.length,
      failed,
    };
    if (failed > 0) {
      throw new RequestCancelRefusal(
        502,
        'partial_failure',
        `Cancelled ${summary.cancelled} of ${cancellable.length} requests; the rest could not be cancelled`,
        summary,
      );
    }
    return summary;
  }

  return {
    id: 'trackseerr',
    label: 'TrackSeerr',
    domain: 'music',
    featureIds: ['music'],
    mediaTypes: ['album', 'artist', 'track'],
    nativeInbox: true,
    isConfigured: () => trackseerr.isConfigured,
    async listRecent({ viewer, allUsers, log }) {
      const result = await trackseerr.listRequests(viewer, { allUsers });
      const items: SourceRecentRequestItem[] = [];

      const plexUsernames = allUsers ? listPlexUsernamesMap(db) : null;
      const requestedByFor = (userId: string | null): string | null =>
        allUsers
          ? userId && plexUsernames
            ? (plexUsernames.get(userId) ?? null)
            : null
          : viewer.username;
      const pushSingle = (r: MusicRequestRecord): void => {
        items.push({
          id: `${SINGLE_PREFIX}${r.id}`,
          domain: 'music',
          mediaType: r.itemType,
          // The catalogue id opens the album or artist; the request id stays in `id`.
          externalId: r.foreignId ?? r.id,
          title: r.title,
          subtitle: r.artist.length > 0 ? r.artist : r.album,
          imageUrl: r.coverUrl,
          status: requestStatusRegistry.map('trackseerr', r.status),
          requestedBy: requestedByFor(r.userId),
          requestedByViewer: r.requestedByViewer,
          canCancel: r.canCancel,
          cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
          createdAt: r.createdAt,
          group: null,
          book: null,
        });
      };

      const buckets = new Map<string, MusicRequestRecord[]>();
      const order: Array<MusicRequestRecord | string> = [];
      for (const r of result.requests) {
        if (r.group === null) {
          order.push(r);
          continue;
        }
        const key = groupKey(r, r.group.id);
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.push(r);
        } else {
          buckets.set(key, [r]);
          order.push(key);
        }
      }

      const hasPlaylistGroup = [...buckets.values()].some(
        (m) => m.length > 1 && m[0]?.group?.kind === 'playlist',
      );
      const playlistPosters = new Map<string, string>();
      if (hasPlaylistGroup) {
        try {
          const playlists = await trackseerr.listPlaylists(viewer);
          for (const pl of playlists.playlists) {
            if (pl.posterUrl) {
              playlistPosters.set(pl.id, pl.posterUrl);
            }
          }
        } catch (err) {
          log.warn(
            { err: err instanceof Error ? err.message : 'Unknown error' },
            'Failed to fetch playlist art for recent requests',
          );
        }
      }

      for (const entry of order) {
        if (typeof entry !== 'string') {
          pushSingle(entry);
          continue;
        }
        const members = buckets.get(entry) ?? [];
        const first = members[0];
        if (!first || !first.group) {
          continue;
        }
        if (members.length === 1) {
          pushSingle(first);
          continue;
        }
        const count = members.length;
        const newestFirst = [...members].sort(
          (a, b) => parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt),
        );
        const statuses = members.map((m) => requestStatusRegistry.map('trackseerr', m.status));
        const label =
          members.find((m) => m.group && m.group.label && m.group.label.length > 0)?.group?.label ?? null;
        const newest = newestFirst[0] ?? first;
        items.push({
          id: `${GROUP_PREFIX}${entry}`,
          domain: 'music',
          mediaType: first.itemType,
          externalId: first.group.id,
          title: label ?? `${count} requests`,
          subtitle: members.every((m) => m.itemType === 'track') ? `${count} tracks` : `${count} requests`,
          imageUrl:
            (first.group.kind === 'playlist' && first.group.id.startsWith('playlist:')
              ? playlistPosters.get(first.group.id.slice('playlist:'.length))
              : undefined) ??
            newestFirst.find((m) => m.coverUrl !== null)?.coverUrl ??
            null,
          status: aggregateRequestStatus(statuses),
          requestedBy: requestedByFor(first.userId),
          requestedByViewer: first.requestedByViewer,
          canCancel: members.some((m) => m.canCancel),
          cancelRemovesRecordOnly: members.some((m) => m.canCancel && m.cancelRemovesRecordOnly),
          createdAt: newest.createdAt,
          group: {
            id: first.group.id,
            kind: first.group.kind,
            label,
            count,
            availableCount: statuses.filter((st) => st === 'available').length,
          },
          book: null,
        });
      }
      return items;
    },
    async countForViewer({ viewer }) {
      // TrackSeerr's `total` spans every user for admins and request managers, so it is never used
      // as the count. Only a page that holds the whole list gives an exact one.
      const result = await trackseerr.listRequests(viewer, { page: 1, pageSize: COUNT_PAGE_SIZE });
      if (result.hasMore) return null;
      return result.requests.filter((r) => r.requestedByViewer === true).length;
    },
    async findViewerRequest({ viewer, target }) {
      const { requests } = await trackseerr.listRequests(viewer);
      return pickViewerRequest(
        requests
          .filter(
            (r) =>
              r.requestedByViewer === true &&
              r.itemType === target.mediaType &&
              typeof r.foreignId === 'string' &&
              target.externalIds.includes(r.foreignId),
          )
          .map((r) => ({
            id: `${SINGLE_PREFIX}${r.id}`,
            status: requestStatusRegistry.map('trackseerr', r.status),
            canCancel: r.canCancel,
            cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
            createdAt: r.createdAt,
          }))
          .filter((r) => isOpenRequestStatus(r.status)),
      );
    },
    async cancelRequest({ viewer, itemId, log }) {
      if (itemId.startsWith(GROUP_PREFIX)) {
        return cancelGroup(viewer, itemId.slice(GROUP_PREFIX.length), log);
      }
      if (!itemId.startsWith(SINGLE_PREFIX)) {
        throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
      }
      await cancelOne(viewer, itemId.slice(SINGLE_PREFIX.length));
    },
  };
}
