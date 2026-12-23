import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookItem, LibraryFormatMatch } from '@homelobby/shared';

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('../../navigation/history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../navigation/history')>();
  return {
    ...actual,
    navigate: navigateMock,
  };
});

import {
  audiobookRef,
  bookRef,
  createDefaultDetailRegistry,
  takeLibraryOpen,
} from '../../detail';
import { FeaturesProvider } from '../../features';
import { AudiobookDetailModal, BookDetailModal } from '../media';
import { ALL_FEATURES } from './all-features';

const AUDIOBOOK_MATCH: LibraryFormatMatch = {
  format: 'audiobook',
  sourceId: 'audiobookshelf',
  externalId: 'ab1',
};

const EBOOK_MATCH: LibraryFormatMatch = {
  format: 'ebook',
  sourceId: 'calibre-web',
  externalId: '42',
};

const SAMPLE_BOOK: BookItem = {
  id: 42,
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  summary: 'A lone astronaut must save the earth.',
  published: '2021-05-04',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const SAMPLE_AUDIOBOOK: AudiobookItem = {
  id: 'ab1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  description: 'A lone astronaut must save the earth.',
  publishedYear: '2021',
  durationSeconds: 58200,
  numChapters: 30,
  addedAt: '2026-04-01T12:00:00.000Z',
  genres: ['Sci-Fi'],
  coverUrl: 'https://example.com/hail-mary.jpg',
  downloadUrl: '/api/audiobooks/ab1/download',
};

interface ButtonProps {
  readonly 'aria-label'?: string;
  readonly type?: string;
  readonly onClick?: () => void;
  readonly children?: ReactNode;
}

function findButton(node: ReactNode, ariaLabel: string): ButtonProps | null {
  if (!isValidElement<ButtonProps>(node)) {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findButton(child, ariaLabel);
        if (found) return found;
      }
    }
    return null;
  }
  if (node.type === 'button' && node.props['aria-label'] === ariaLabel) {
    return node.props;
  }
  return findButton(node.props.children, ariaLabel);
}

function renderAndCapture(renderModal: () => JSX.Element | null): {
  readonly html: string;
  readonly tree: ReactNode;
} {
  let captured: ReactNode = null;
  function Probe(): JSX.Element | null {
    const out = renderModal();
    captured = out;
    return out;
  }
  const html = renderToStaticMarkup(
    <FeaturesProvider available={ALL_FEATURES}>
      <Probe />
    </FeaturesProvider>,
  );
  return { html, tree: captured };
}

describe('cross-format library match badge', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    takeLibraryOpen('ebook');
    takeLibraryOpen('audiobook');
  });

  describe('BookDetailModal', () => {
    it('renders "In Audiobook Library" as an interactive button when libraryMatches and onOpenLibraryMatch are present', () => {
      const onOpenLibraryMatch = vi.fn();
      const { html, tree } = renderAndCapture(() =>
        BookDetailModal({
          book: { ...SAMPLE_BOOK, libraryMatches: [AUDIOBOOK_MATCH] },
          onClose: vi.fn(),
          hasAudiobook: true,
          onOpenLibraryMatch,
        }),
      );

      expect(html).toContain('aria-label="Open in Audiobook Library"');
      expect(html).toContain('In Audiobook Library');
      expect(html).toContain('hover:bg-status-success/20');
      expect(html).toContain('cursor-pointer');

      const button = findButton(tree, 'Open in Audiobook Library');
      expect(button).not.toBeNull();
      expect(button?.type).toBe('button');
      button?.onClick?.();
      expect(onOpenLibraryMatch).toHaveBeenCalledTimes(1);
      expect(onOpenLibraryMatch).toHaveBeenCalledWith(AUDIOBOOK_MATCH);
    });

    it('keeps "In Audiobook Library" as a non-interactive span when libraryMatches is absent', () => {
      const onOpenLibraryMatch = vi.fn();
      const { html, tree } = renderAndCapture(() =>
        BookDetailModal({
          book: SAMPLE_BOOK,
          onClose: vi.fn(),
          hasAudiobook: true,
          onOpenLibraryMatch,
        }),
      );

      expect(html).toContain('In Audiobook Library');
      expect(html).not.toContain('aria-label="Open in Audiobook Library"');
      expect(findButton(tree, 'Open in Audiobook Library')).toBeNull();
    });

    it('keeps "In Audiobook Library" as a non-interactive span when onOpenLibraryMatch is omitted', () => {
      const { html, tree } = renderAndCapture(() =>
        BookDetailModal({
          book: { ...SAMPLE_BOOK, libraryMatches: [AUDIOBOOK_MATCH] },
          onClose: vi.fn(),
          hasAudiobook: true,
        }),
      );

      expect(html).toContain('In Audiobook Library');
      expect(html).not.toContain('aria-label="Open in Audiobook Library"');
      expect(findButton(tree, 'Open in Audiobook Library')).toBeNull();
    });
  });

  describe('AudiobookDetailModal', () => {
    it('renders "In Ebook Library" as an interactive button when libraryMatches and onOpenLibraryMatch are present', () => {
      const onOpenLibraryMatch = vi.fn();
      const { html, tree } = renderAndCapture(() =>
        AudiobookDetailModal({
          item: { ...SAMPLE_AUDIOBOOK, libraryMatches: [EBOOK_MATCH] },
          onClose: vi.fn(),
          hasEbook: true,
          onOpenLibraryMatch,
        }),
      );

      expect(html).toContain('aria-label="Open in Ebook Library"');
      expect(html).toContain('In Ebook Library');
      expect(html).toContain('hover:bg-status-success/20');
      expect(html).toContain('cursor-pointer');

      const button = findButton(tree, 'Open in Ebook Library');
      expect(button).not.toBeNull();
      expect(button?.type).toBe('button');
      button?.onClick?.();
      expect(onOpenLibraryMatch).toHaveBeenCalledTimes(1);
      expect(onOpenLibraryMatch).toHaveBeenCalledWith(EBOOK_MATCH);
    });

    it('keeps "In Ebook Library" as a non-interactive span when libraryMatches is absent', () => {
      const onOpenLibraryMatch = vi.fn();
      const { html, tree } = renderAndCapture(() =>
        AudiobookDetailModal({
          item: SAMPLE_AUDIOBOOK,
          onClose: vi.fn(),
          hasEbook: true,
          onOpenLibraryMatch,
        }),
      );

      expect(html).toContain('In Ebook Library');
      expect(html).not.toContain('aria-label="Open in Ebook Library"');
      expect(findButton(tree, 'Open in Ebook Library')).toBeNull();
    });

    it('keeps "In Ebook Library" as a non-interactive span when onOpenLibraryMatch is omitted', () => {
      const { html, tree } = renderAndCapture(() =>
        AudiobookDetailModal({
          item: { ...SAMPLE_AUDIOBOOK, libraryMatches: [EBOOK_MATCH] },
          onClose: vi.fn(),
          hasEbook: true,
        }),
      );

      expect(html).toContain('In Ebook Library');
      expect(html).not.toContain('aria-label="Open in Ebook Library"');
      expect(findButton(tree, 'Open in Ebook Library')).toBeNull();
    });
  });

  describe('Discover detail providers wiring', () => {
    it('calibre-web and audiobookshelf providers pass onOpenLibraryMatch that closes detail and requests library open', () => {
      const registry = createDefaultDetailRegistry();

      const onCloseBook = vi.fn();
      const bookWithMatch: BookItem = {
        ...SAMPLE_BOOK,
        hasAudiobook: true,
        libraryMatches: [AUDIOBOOK_MATCH],
      };
      const bookProvider = registry.resolve(bookRef(bookWithMatch));
      const bookWrapper = bookProvider?.render(bookRef(bookWithMatch), {
        csrfToken: 'csrf-1',
        isAdmin: false,
        onClose: onCloseBook,
        openDetail: vi.fn(),
        onNavigate: vi.fn(),
      });
      expect(isValidElement<{ readonly children?: ReactNode }>(bookWrapper)).toBe(true);
      if (
        isValidElement<{ readonly children?: ReactNode }>(bookWrapper) &&
        isValidElement<{ readonly onOpenLibraryMatch?: (m: LibraryFormatMatch) => void }>(
          bookWrapper.props.children,
        )
      ) {
        expect(bookWrapper.props.children.props.onOpenLibraryMatch).toBeTypeOf('function');
        bookWrapper.props.children.props.onOpenLibraryMatch?.(AUDIOBOOK_MATCH);
      }
      expect(onCloseBook).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenCalledWith({ tab: 'audiobooks', filter: 'all' });
      expect(takeLibraryOpen('audiobook')).toEqual({
        match: AUDIOBOOK_MATCH,
        title: SAMPLE_BOOK.title,
        authors: SAMPLE_BOOK.authors,
      });

      const onCloseAudio = vi.fn();
      const audioWithMatch: AudiobookItem = { ...SAMPLE_AUDIOBOOK, libraryMatches: [EBOOK_MATCH] };
      const audioProvider = registry.resolve(audiobookRef(audioWithMatch));
      const audioWrapper = audioProvider?.render(audiobookRef(audioWithMatch), {
        csrfToken: 'csrf-1',
        isAdmin: false,
        onClose: onCloseAudio,
        openDetail: vi.fn(),
        onNavigate: vi.fn(),
      });
      expect(isValidElement<{ readonly children?: ReactNode }>(audioWrapper)).toBe(true);
      if (
        isValidElement<{ readonly children?: ReactNode }>(audioWrapper) &&
        isValidElement<{ readonly onOpenLibraryMatch?: (m: LibraryFormatMatch) => void }>(
          audioWrapper.props.children,
        )
      ) {
        expect(audioWrapper.props.children.props.onOpenLibraryMatch).toBeTypeOf('function');
        audioWrapper.props.children.props.onOpenLibraryMatch?.(EBOOK_MATCH);
      }
      expect(onCloseAudio).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenLastCalledWith({ tab: 'books', filter: 'all' });
      expect(takeLibraryOpen('ebook')).toEqual({
        match: EBOOK_MATCH,
        title: SAMPLE_AUDIOBOOK.title,
        authors: SAMPLE_AUDIOBOOK.authors,
      });
    });
  });
});
