import type Database from 'better-sqlite3';
import {
  aggregateRequestStatus,
  createDefaultRequestStatusRegistry,
  type MusicRequestRecord,
} from '@homelobby/shared';
import { listPlexUsernamesMap } from '../../../db/index.js';
import type { MusicRequestProvider } from '../../../providers/index.js';
import { parseTimestampMs } from '../time.js';
import type { RequestSource, SourceRecentRequestItem } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function createTrackseerrRequestSource(deps: {
  readonly trackseerr: MusicRequestProvider;
  readonly db: Database.Database;
}): RequestSource {
  const { trackseerr, db } = deps;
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
          id: `music:${r.id}`,
          domain: 'music',
          mediaType: r.itemType,
          externalId: r.id,
          title: r.title,
          subtitle: r.artist.length > 0 ? r.artist : r.album,
          imageUrl: r.coverUrl,
          status: requestStatusRegistry.map('trackseerr', r.status),
          requestedBy: requestedByFor(r.userId),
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
        const key = `${r.userId ?? ''}|${r.group.id}`;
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
          id: `music-group:${entry}`,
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
  };
}
