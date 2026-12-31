import { useMemo, useState } from 'react';
import type { AudiobookItem, BookDiscoverItem, BookDiscoverRow } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { AudiobookCoverCard, SeeMoreCard } from '../../components/media';
import { fetchAudiobooks } from '../../services/api';
import { DiscoverBookPosterCard } from '../DiscoverBookPosterCard';
import {
  AUDIOBOOK_FORMAT,
  EBOOK_FORMAT,
  useLibraryFormats,
  type LibraryFormatsLookup,
} from '../../hooks';
import {
  NothingMatches,
  activeGenre,
  collectGenres,
  filterRows,
  genreGroup,
  matchesGenre,
  libraryOnly,
  matchesSource,
  sourceGroup,
  useFeedFilters,
  type FeedFilters,
  type FeedEye,
} from '../feedFilters';
import type {
  DiscoverLoadStep,
  FilterViewContext,
  UnifiedRowEntry,
  UnifiedRowsActions,
} from './types';

type AudiobooksResult = Awaited<ReturnType<typeof fetchAudiobooks>>;

export function buildAudiobookRows(
  audiobooksConfigured: boolean,
  newAudiobooks: readonly AudiobookItem[],
  actions: Pick<UnifiedRowsActions, 'openAudiobook' | 'onNavigate'>,
): UnifiedRowEntry[] {
  const { openAudiobook, onNavigate } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (audiobooksConfigured && newAudiobooks.length > 0) {
    entries.push({
      key: 'audiobooks_new',
      title: 'New audiobooks',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key="audiobooks_new"
          rowKey="audiobooks_new"
          title="New audiobooks"
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="square"
          fullWidth
        >
          {newAudiobooks.map((item) => (
            <AudiobookCoverCard
              key={item.id}
              item={item}
              onOpen={openAudiobook}
            />
          ))}
          <SeeMoreCard
            variant="square"
            label="Browse audiobooks"
            subtitle="Audiobookshelf"
            onClick={() => onNavigate('books')}
          />
        </FeedRowFrame>
      ),
    });
  }

  return entries;
}

export interface AudiobooksDiscoverState {
  readonly load: DiscoverLoadStep<AudiobooksResult>;
  readonly configured: boolean;
  readonly newAudiobooks: AudiobookItem[];
  /** Audiobook ownership: locally loaded titles merged with the server library index. */
  readonly libraryFormats: LibraryFormatsLookup;
  readonly filters: FeedFilters;
}

export function useAudiobooksDiscover(): AudiobooksDiscoverState {
  const [audiobooksConfigured, setAudiobooksConfigured] = useState<boolean>(false);
  const [newAudiobooks, setNewAudiobooks] = useState<AudiobookItem[]>([]);

  const load = useMemo<DiscoverLoadStep<AudiobooksResult>>(
    () => ({
      start: () => fetchAudiobooks({ sort: 'newest', limit: 16 }),
      apply: (audiobooksRes) => {
        if (audiobooksRes.status === 'fulfilled') {
          setAudiobooksConfigured(audiobooksRes.value.configured);
          setNewAudiobooks(audiobooksRes.value.items);
        } else {
          setAudiobooksConfigured(false);
          setNewAudiobooks([]);
        }
      },
    }),
    [],
  );

  const localFormatTitles = useMemo(
    () => ({ [AUDIOBOOK_FORMAT]: newAudiobooks.map((item) => item.title) }),
    [newAudiobooks],
  );
  const lookupTitles = useMemo(
    () => newAudiobooks.map((item) => ({ title: item.title, authors: item.authors })),
    [newAudiobooks],
  );
  const libraryFormats = useLibraryFormats({ titles: lookupTitles, local: localFormatTitles });

  const filters = useFeedFilters();

  return { load, configured: audiobooksConfigured, newAudiobooks, libraryFormats, filters };
}

export interface AudiobooksFilterViewArgs extends FilterViewContext {
  readonly audiobooks: AudiobooksDiscoverState;
  readonly audiobookTabDiscoverRows: readonly BookDiscoverRow[];
  readonly openAudiobook: (item: AudiobookItem) => void;
  readonly openDiscoverBook: (book: BookDiscoverItem) => void;
  readonly onNavigate: (tab: string) => void;
}

/**
 * The Audiobooks tab under its source and genre filters; "in my library" means the audiobook is
 * owned. Genre pills come from the discovery items; library rows match on their own genres.
 */
export function filterAudiobooksFeed(
  audiobooks: AudiobooksDiscoverState,
  rows: readonly BookDiscoverRow[],
) {
  // Without a connected library there is nothing to split by.
  const source = audiobooks.configured ? audiobooks.filters.source : 'all';
  const options = collectGenres(
    rows.flatMap((row) => row.items),
    (book) => book.genres,
  );
  const genre = activeGenre(audiobooks.filters.genre, options);
  return {
    source,
    options,
    genre,
    discoverRows:
      source === 'all' && genre === null
        ? rows
        : filterRows(
            rows,
            (book: BookDiscoverItem) =>
              matchesGenre(book.genres, genre) &&
              (source === 'all' ||
                matchesSource(
                  audiobooks.libraryFormats.has(book.title, AUDIOBOOK_FORMAT, book.authors),
                  source,
                )),
          ),
    newAudiobooks: libraryOnly(audiobooks.newAudiobooks, source).filter((item) =>
      matchesGenre(item.genres, genre),
    ),
  };
}

/** The Audiobooks tab's eye: nothing to offer when the tab has nothing to show. */
export function audiobooksFeedEye(
  audiobooks: AudiobooksDiscoverState,
  rows: readonly BookDiscoverRow[],
  loading: boolean,
): FeedEye {
  if (audiobooks.newAudiobooks.length === 0 && rows.length === 0) return { loading, groups: [] };
  const feed = filterAudiobooksFeed(audiobooks, rows);
  return {
    loading,
    groups: [
      genreGroup(feed.options, feed.genre, audiobooks.filters.setGenre),
      audiobooks.configured ? sourceGroup(feed.source, audiobooks.filters.setSource) : null,
    ],
  };
}

/** The Audiobooks filter tab body. */
export function renderAudiobooksFilterView({
  audiobooks,
  audiobookTabDiscoverRows,
  openAudiobook,
  openDiscoverBook,
  onNavigate,
  focusedKey,
  registerRowRef,
  renderFilteredRecent,
}: AudiobooksFilterViewArgs): JSX.Element {
  const { configured: audiobooksConfigured, libraryFormats } = audiobooks;
  const feed = filterAudiobooksFeed(audiobooks, audiobookTabDiscoverRows);
  const { newAudiobooks, discoverRows } = feed;
  const filteredOut =
    (feed.source !== 'all' || feed.genre !== null) &&
    discoverRows.length === 0 &&
    !(audiobooksConfigured && newAudiobooks.length > 0);
  return (
    !audiobooksConfigured && audiobookTabDiscoverRows.length === 0 ? (
      <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
        Audiobookshelf and book discovery are not configured.
      </div>
    ) : audiobooks.newAudiobooks.length === 0 && audiobookTabDiscoverRows.length === 0 ? (
      <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
        No audiobooks or discovery rows available yet.
      </div>
    ) : (
      <div className="space-y-8 pb-6">
        {renderFilteredRecent()}
        {filteredOut && <NothingMatches onClear={audiobooks.filters.clear} />}
        {audiobooksConfigured && newAudiobooks.length > 0 && (
          <FeedRowFrame
            rowKey="audiobooks-tab-new"
            title="New audiobooks"
            isFocused={focusedKey === 'audiobooks-tab-new'}
            registerRowRef={registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {newAudiobooks.map((item) => (
              <AudiobookCoverCard
                key={item.id}
                item={item}
                onOpen={openAudiobook}
              />
            ))}
            <SeeMoreCard
              variant="square"
              label="Browse audiobooks"
              subtitle="Audiobookshelf"
              onClick={() => onNavigate('books')}
            />
          </FeedRowFrame>
        )}

        {discoverRows.map((row) => {
          const rowKey = `audiobooks-discover-${row.key}`;
          return (
            <FeedRowFrame
              key={rowKey}
              rowKey={rowKey}
              title={row.title}
              isFocused={focusedKey === rowKey}
              registerRowRef={registerRowRef}
              cardDensity="poster"
              fullWidth
            >
              {row.items.map((book) => (
                <DiscoverBookPosterCard
                  key={`audiobooks-${row.key}-${book.id}`}
                  book={book}
                  hasEbook={libraryFormats.has(book.title, EBOOK_FORMAT, book.authors)}
                  hasAudiobook={libraryFormats.has(book.title, AUDIOBOOK_FORMAT, book.authors)}
                  onOpen={openDiscoverBook}
                />
              ))}
              <SeeMoreCard
                variant="poster"
                label="Request audiobooks"
                subtitle="Search & request"
                onClick={() => onNavigate('books')}
              />
            </FeedRowFrame>
          );
        })}
      </div>
    )
  );
}
