import { FEATURE_IDS } from '@homelobby/shared';
import { fetchPodcasts } from '../../../../services';
import { buildPodcastReport } from '../issuesRegistry';
import type { IssueTargetSearcher } from '../targetSearch';

export const searcher: IssueTargetSearcher = {
  id: 'podcasts',
  label: 'Podcasts',
  providerDomain: 'books',
  issueKind: 'podcast',
  featureId: FEATURE_IDS.podcasts,
  order: 60,
  async search(query, ctx) {
    const res = await fetchPodcasts({ q: query }, (input, init) =>
      fetch(input, { ...init, signal: ctx.signal }),
    );
    if (!res.configured) return [];
    return res.items.map((podcast) => {
      const itemId = `${podcast.sourceId}:${podcast.id}`;
      return {
        key: `podcast:${itemId}`,
        title: podcast.title,
        subtitle: podcast.author,
        imageUrl: podcast.coverUrl,
        selectable: true,
        toDescriptor: async () => buildPodcastReport(itemId, podcast.title, podcast.author),
      };
    });
  },
};
