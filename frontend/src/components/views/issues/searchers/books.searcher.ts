import { FEATURE_IDS } from '@homelobby/shared';
import { fetchBooks, getBookCoverUrl } from '../../../../services';
import { buildBookReport } from '../issuesRegistry';
import type { IssueTargetSearcher } from '../targetSearch';

export const searcher: IssueTargetSearcher = {
  id: 'books',
  label: 'Books',
  providerDomain: 'books',
  issueKind: 'book',
  featureId: FEATURE_IDS.books,
  order: 30,
  async search(query, ctx) {
    const res = await fetchBooks({ query }, (input, init) =>
      fetch(input, { ...init, signal: ctx.signal }),
    );
    if (!res.configured) return [];
    return res.books.map((book) => ({
      key: `book:${book.id}`,
      title: book.title,
      subtitle: book.authors[0] ?? null,
      imageUrl: book.hasCover ? getBookCoverUrl(book.id, 'thumb') : null,
      selectable: true,
      toDescriptor: async () =>
        buildBookReport('book', String(book.id), book.title, book.authors[0] ?? null),
    }));
  },
};
