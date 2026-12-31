import { useCallback, useMemo, useState } from 'react';
import type { SeerrMediaItem, WatchlistResponse } from '@homelobby/shared';
import { useSharedWatchlist } from '../../actions';
import { FeedRowFrame, useToast } from '../../components/ui';
import { MediaPosterCard } from '../../components/media';
import { isMediaRef, patchSeerrItemList, useSeerrPatchSet } from '../seerrPatch';
import type { DetailRef } from '../../detail';
import { postLogout } from '../../services/api';
import { fetchWatchlist } from '../../services/watchlistApi';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type WatchlistResult = Awaited<ReturnType<typeof fetchWatchlist>>;

export type WatchlistRowActions = Pick<UnifiedRowsActions, 'openSeerrDetail'> & {
  readonly signInAgain: () => void;
};

/** Signs out so that signing in again renews the watchlist provider's link. */
export function useWatchlistSignIn(csrfToken: string | null): () => void {
  const toast = useToast();
  return useCallback(() => {
    void (async () => {
      if (!csrfToken) {
        toast.error("Couldn't sign you out — try again");
        return;
      }
      try {
        await postLogout(csrfToken);
        window.location.assign('/');
      } catch (err) {
        console.warn('[watchlist] sign-out failed', err);
        toast.error("Couldn't sign you out — try again");
      }
    })();
  }, [csrfToken, toast]);
}

/** A plain render function, so the row's element tree carries the button itself. */
export function renderWatchlistRelinkNotice(label: string, onSignIn: () => void): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-amber/30 bg-amber/10 px-3 py-2">
      <p className="font-mono text-micro uppercase tracking-wider text-ink-secondary">
        Sign in with {label} again to keep your watchlist synced
      </p>
      <button
        type="button"
        onClick={onSignIn}
        className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber"
      >
        Sign in again
      </button>
    </div>
  );
}

export function buildWatchlistRows(
  watchlist: readonly SeerrMediaItem[],
  provider: WatchlistResponse['provider'] | null,
  relink: WatchlistResponse['relink'],
  actions: WatchlistRowActions,
): UnifiedRowEntry[] {
  const { openSeerrDetail, signInAgain } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (watchlist.length > 0 || relink !== null) {
    const title = provider?.synced ? `Your ${provider.label} watchlist` : 'Your watchlist';
    entries.push({
      // Key kept for saved Discover layouts.
      key: 'seerr_watchlist',
      title,
      render: (isFocused, registerRow) => {
        const relinkNotice =
          relink !== null ? renderWatchlistRelinkNotice(relink.label, signInAgain) : null;

        if (watchlist.length === 0) {
          return (
            <section
              key="seerr_watchlist"
              ref={(el) => registerRow('seerr_watchlist', el)}
              aria-label={title}
              data-focused={isFocused ? 'true' : 'false'}
              className="w-full"
            >
              {relinkNotice}
            </section>
          );
        }

        const row = (
          <FeedRowFrame
            key="seerr_watchlist"
            rowKey="seerr_watchlist"
            title={title}
            isFocused={isFocused}
            registerRowRef={registerRow}
            cardDensity="poster"
            fullWidth
          >
            {watchlist.map((item) => (
              <MediaPosterCard
                key={`seerr_watchlist-${item.mediaType}-${item.id}`}
                item={item}
                onOpen={(selected) => openSeerrDetail(selected.mediaType, selected.id)}
              />
            ))}
          </FeedRowFrame>
        );

        return relinkNotice ? (
          <div key="seerr_watchlist" className="w-full space-y-2">
            {relinkNotice}
            {row}
          </div>
        ) : (
          row
        );
      },
    });
  }

  return entries;
}

export interface WatchlistRowState {
  readonly load: DiscoverLoadStep<WatchlistResult | void>;
  readonly watchlist: readonly SeerrMediaItem[];
  readonly provider: WatchlistResponse['provider'] | null;
  readonly relink: WatchlistResponse['relink'];
  /** True once a fetch has succeeded; the items are meaningless before that. */
  readonly loaded: boolean;
}

export function useWatchlistRow(): WatchlistRowState {
  const shared = useSharedWatchlist();
  const [watchlist, setWatchlist] = useState<SeerrMediaItem[]>([]);
  const [provider, setProvider] = useState<WatchlistResponse['provider'] | null>(null);
  const [relink, setRelink] = useState<WatchlistResponse['relink']>(null);
  const [loaded, setLoaded] = useState<boolean>(false);

  const sharedReload = shared?.reload;
  const load = useMemo<DiscoverLoadStep<WatchlistResult | void>>(
    () =>
      sharedReload !== undefined
        ? {
            start: () => sharedReload(),
            apply: () => undefined,
          }
        : {
            start: () => fetchWatchlist(),
            apply: (watchlistRes) => {
              if (watchlistRes.status === 'fulfilled' && watchlistRes.value !== undefined) {
                setWatchlist(watchlistRes.value.items);
                setProvider(watchlistRes.value.provider);
                setRelink(watchlistRes.value.relink);
                setLoaded(true);
              } else {
                setLoaded(false);
                setWatchlist([]);
                setProvider(null);
                setRelink(null);
              }
            },
          },
    [sharedReload],
  );

  if (shared !== null) {
    return {
      load,
      watchlist: shared.items,
      provider: shared.provider,
      relink: shared.relink,
      loaded: shared.loaded,
    };
  }

  return { load, watchlist, provider, relink, loaded };
}

export interface PatchedWatchlist {
  /** The watchlist with titles requested from a window shown as requested. */
  readonly items: readonly SeerrMediaItem[];
  /** Applying a fresh fetch drops the patches. */
  readonly load: WatchlistRowState['load'];
  readonly onItemChanged: (ref: DetailRef) => void;
  /** Undoes the patch and refetches. */
  readonly onItemCancelled: (ref: DetailRef) => void;
}

/** Keeps a watchlist in step with title-window mutations: the Discover row and the Watchlist page. */
export function usePatchedWatchlist(row: WatchlistRowState): PatchedWatchlist {
  const { patched, markChanged, unmark, clear } = useSeerrPatchSet();
  const load = useMemo<WatchlistRowState['load']>(
    () => ({
      start: () => row.load.start(),
      apply: (res) => {
        clear();
        row.load.apply(res);
      },
    }),
    [row.load, clear],
  );
  const items = useMemo(() => patchSeerrItemList(row.watchlist, patched), [row.watchlist, patched]);
  const onItemCancelled = useCallback(
    (ref: DetailRef): void => {
      if (!isMediaRef(ref)) return;
      unmark(ref);
      load.start().then(
        (value) => load.apply({ status: 'fulfilled', value }),
        (reason: unknown) => {
          console.warn('[watchlist] reload after cancel failed', reason);
        },
      );
    },
    [load, unmark],
  );
  return { items, load, onItemChanged: markChanged, onItemCancelled };
}
