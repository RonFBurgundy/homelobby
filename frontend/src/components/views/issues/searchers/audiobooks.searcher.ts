import { FEATURE_IDS } from '@homelobby/shared';
import { fetchAudiobooks } from '../../../../services';
import { buildBookReport } from '../issuesRegistry';
import type { IssueTargetSearcher } from '../targetSearch';

export const searcher: IssueTargetSearcher = {
  id: 'audiobooks',
  label: 'Audiobooks',
  providerDomain: 'books',
  issueKind: 'audiobook',
  featureId: FEATURE_IDS.audiobooks,
  order: 40,
  async search(query, ctx) {
    const res = await fetchAudiobooks({ q: query }, (input, init) =>
      fetch(input, { ...init, signal: ctx.signal }),
    );
    if (!res.configured) return [];
    return res.items.map((item) => ({
      key: `audiobook:${item.id}`,
      title: item.title,
      subtitle: item.authors[0] ?? null,
      imageUrl: item.coverUrl,
      selectable: true,
      toDescriptor: async () =>
        buildBookReport('audiobook', item.id, item.title, item.authors[0] ?? null),
    }));
  },
};
