import { useEffect } from 'react';
import { BookOpen } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { BooksView } from '../../components/views';
import { useBooks, type BooksTabMode } from '../../hooks';
import type { PageContext, PageDef } from '../types';

const STATE_KEY = 'books';

interface BooksViewState {
  readonly mode: BooksTabMode;
  readonly query: string;
}

function isBooksViewState(value: unknown): value is BooksViewState {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record['mode'] === 'string' && typeof record['query'] === 'string';
}

function BooksPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const saved = ctx.pageState.get(STATE_KEY);
  const initial = isBooksViewState(saved) ? saved : undefined;
  const state = useBooks(true, ctx.csrfToken, ctx.user.id, {
    loadBooks: ctx.availableFeatures.has(FEATURE_IDS.books),
    loadEreaders: ctx.availableFeatures.has(FEATURE_IDS.ereaderDelivery),
    initialMode: initial?.mode,
    initialQuery: initial?.query,
  });
  const { mode, query } = state;
  const { pageState } = ctx;
  // The chosen feed and search text survive leaving the page, as they did when the hook lived in the shell.
  useEffect(() => {
    pageState.set(STATE_KEY, { mode, query } satisfies BooksViewState);
  }, [pageState, mode, query]);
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
  description: 'eBooks & audiobooks library',
  group: 'media',
  icon: BookOpen,
  order: 30,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],
  render: (ctx) => <BooksPage ctx={ctx} />,
};
