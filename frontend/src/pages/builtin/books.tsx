import { useCallback, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { useBooks, type BooksSnapshot } from '../../hooks/useBooks';
import { lazyPageView } from '../lazy';
import { createPageMemory } from '../memory';
import type { PageContext, PageDef } from '../types';

const BooksView = lazyPageView('books', () =>
  import('../../components/views/BooksView').then((m) => ({ default: m.BooksView })),
);

const booksMemory = createPageMemory<BooksSnapshot>('books');

function BooksPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const { pageState } = ctx;
  // Read once at mount: the chosen feed, search text and the last data come back with the page.
  const [kept] = useState<BooksSnapshot | undefined>(() => booksMemory.read(pageState));
  const onData = useCallback((snapshot: BooksSnapshot) => booksMemory.write(pageState, snapshot), [pageState]);
  const state = useBooks(true, ctx.csrfToken, ctx.user.id, {
    loadBooks: ctx.availableFeatures.has(FEATURE_IDS.books),
    loadEreaders: ctx.availableFeatures.has(FEATURE_IDS.ereaderDelivery),
    featureKey: ctx.featureKey,
    initialMode: kept?.mode,
    initialQuery: kept?.query,
    initial: kept,
    onData,
  });
  return (
    <BooksView
      state={state}
      availableFeatures={ctx.availableFeatures}
      isAdmin={ctx.isAdmin}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      onOpenAccount={() => ctx.navigate('account:ereaders')}
    />
  );
}

export const booksPage: PageDef = {
  id: 'books',
  label: 'Books',
  description: 'eBooks library',
  group: 'media',
  icon: BookOpen,
  order: 30,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.books],
  render: (ctx) => <BooksPage ctx={ctx} />,
};
