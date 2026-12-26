import { FEATURE_IDS } from '@homelobby/shared';
import { fetchComics } from '../../../../services';
import { buildComicReport } from '../issuesRegistry';
import type { IssueTargetSearcher } from '../targetSearch';

export const searcher: IssueTargetSearcher = {
  id: 'comics',
  label: 'Comics',
  providerDomain: 'books',
  issueKind: 'comic',
  featureId: FEATURE_IDS.comics,
  order: 50,
  async search(query, ctx) {
    const res = await fetchComics({ q: query }, (input, init) =>
      fetch(input, { ...init, signal: ctx.signal }),
    );
    if (!res.configured) return [];
    return res.items.map((series) => {
      const itemId = `${series.sourceId}:${series.id}`;
      const creator = series.authors[0] ?? series.publisher ?? null;
      return {
        key: `comic:${itemId}`,
        title: series.title,
        subtitle: creator,
        imageUrl: series.coverUrl,
        selectable: true,
        toDescriptor: async () => buildComicReport(itemId, series.title, creator),
      };
    });
  },
};
