// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { stubFetch } from '../../../test/dom';
import { AudiobookDetailModal } from '../../media/AudiobookDetailModal';
import { BookDetailModal } from '../../media/BookDetailModal';
import { ToastProvider } from '../../ui/Toast';

const BOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  summary: '',
  published: null,
  categories: [],
  hasCover: false,
  formats: [],
};

const AUDIOBOOK: AudiobookItem = {
  id: 'a-1',
  libraryId: 'l-1',
  title: 'Dune',
  subtitle: null,
  authors: ['Frank Herbert'],
  narrators: [],
  seriesName: null,
  publishedYear: null,
  description: null,
  genres: [],
  durationSeconds: null,
  numChapters: null,
  addedAt: null,
  coverUrl: '/cover',
  downloadUrl: '/download',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a book window keeps the source it was opened from', () => {
  it.each([
    ['ebook', <BookDetailModal key="b" book={BOOK} sourceId="second-shelf" onClose={vi.fn()} />],
    [
      'audiobook',
      <AudiobookDetailModal
        key="a"
        item={AUDIOBOOK}
        sourceId="second-shelf"
        onClose={vi.fn()}
      />,
    ],
  ])('asks about the %s under that source', async (_name, window) => {
    const { calls } = stubFetch({});
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(
      <ToastProvider>
        <FeaturesProvider available={new Set(['books', 'audiobooks'])}>
          <TitleActionsProvider csrfToken="c" userId={1} isAdmin={false} navigate={vi.fn()}>
            {window}
          </TitleActionsProvider>
        </FeaturesProvider>
      </ToastProvider>,
    );
    await vi.waitFor(() =>
      expect(
        calls.some((c) => `${c.url} ${String(c.init?.body ?? '')}`.includes('second-shelf')),
      ).toBe(true),
    );
  });
});
