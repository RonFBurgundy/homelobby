import { FEATURE_IDS, type MusicDiscoveryItem } from '@homelobby/shared';
import { searchMusicUnified } from '../../../../services';
import { buildMusicDetailReport } from '../issuesRegistry';
import type { IssueTargetHit, IssueTargetSearcher } from '../targetSearch';

function toHit(item: MusicDiscoveryItem): IssueTargetHit | null {
  const kind = item.itemType === 'artist' ? 'artist' : item.itemType === 'track' ? 'track' : 'album';
  const id =
    kind === 'artist'
      ? (item.artistDiscoveryId ?? item.id)
      : kind === 'album'
        ? (item.albumDiscoveryId ?? item.id)
        : item.id;
  return {
    key: `${kind}:${id}`,
    title: item.title,
    subtitle: kind === 'artist' ? 'Artist' : `${kind === 'track' ? 'Track' : 'Album'} · ${item.artist}`,
    imageUrl: item.coverUrl,
    selectable: true,
    toDescriptor: async () =>
      buildMusicDetailReport({
        kind,
        id,
        title: item.title,
        artist: item.artist,
        posterUrl: item.coverUrl,
        parent:
          kind === 'track' && item.albumDiscoveryId
            ? { kind: 'album', id: item.albumDiscoveryId }
            : null,
      }),
  };
}

export const searcher: IssueTargetSearcher = {
  id: 'music',
  label: 'Music',
  providerDomain: 'music',
  featureId: FEATURE_IDS.music,
  order: 20,
  async search(query, ctx) {
    const res = await searchMusicUnified(query, (input, init) =>
      fetch(input, { ...init, signal: ctx.signal }),
    );
    if (!res.configured) return [];
    const seen = new Set<string>();
    const hits: IssueTargetHit[] = [];
    for (const item of [...res.albums, ...res.artists, ...res.tracks]) {
      const hit = toHit(item);
      if (hit !== null && !seen.has(hit.key)) {
        seen.add(hit.key);
        hits.push(hit);
      }
    }
    return hits;
  },
};
