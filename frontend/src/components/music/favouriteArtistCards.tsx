import { useCallback, useEffect, useState } from 'react';
import { Mic2, X } from 'lucide-react';
import type { FavoriteArtist, FavoriteArtistsResponse } from '@homelobby/shared';
import { musicRef, type DetailRef } from '../../detail';
import { fetchFavoriteArtists } from '../../services/accountApi';
import { searchMusicUnified } from '../../services/trackseerrApi';
import { resolveMusicDetailTarget } from '../media';
import { ArtCard, useToast } from '../ui';
import { favoriteArtistsStore, useFavoriteArtists } from './favoriteArtistsStore';

export interface UseFavouriteArtistListReturn {
  /** Null until the first load answers. */
  readonly data: FavoriteArtistsResponse | null;
  readonly artists: readonly FavoriteArtist[];
  readonly loading: boolean;
  readonly error: string | null;
  /** True while a change to the list is being stored. */
  readonly busy: boolean;
  readonly reload: () => void;
  readonly applySaved: (res: FavoriteArtistsResponse) => void;
}

/** The favourite artists, kept in step with the store the artist window writes to. */
export function useFavouriteArtistList(
  userId: number | null,
  refreshKey: number,
): UseFavouriteArtistListReturn {
  const [data, setData] = useState<FavoriteArtistsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<number>(0);
  const snapshot = useFavoriteArtists(userId, false);

  const applySaved = useCallback(
    (res: FavoriteArtistsResponse): void => {
      favoriteArtistsStore.seed(userId, res.artists);
      setData(res);
    },
    [userId],
  );

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchFavoriteArtists()
      .then((res) => {
        if (!cancelled) applySaved(res);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('Could not load favourite artists', err instanceof Error ? err.message : err);
        setError(err instanceof Error ? err.message : 'Unable to load favourite artists.');
      });
    return () => {
      cancelled = true;
    };
  }, [applySaved, refreshKey, attempt]);

  const reload = useCallback((): void => setAttempt((n) => n + 1), []);

  return {
    data,
    artists: data ? snapshot.artists : [],
    loading: data === null && error === null,
    error,
    busy: snapshot.busyNames.size > 0,
    reload,
    applySaved,
  };
}

export interface FavouriteArtistCardsProps {
  readonly artists: readonly FavoriteArtist[];
  readonly userId: number | null;
  readonly csrfToken: string | null;
  readonly busy: boolean;
  readonly openDetail: (ref: DetailRef) => void;
  readonly className?: string;
}

interface FavouriteArtistCardProps extends Omit<FavouriteArtistCardsProps, 'artists'> {
  readonly artist: FavoriteArtist;
  readonly last: boolean;
}

function FavouriteArtistCard({
  artist,
  last,
  userId,
  csrfToken,
  busy,
  openDetail,
  className = '',
}: FavouriteArtistCardProps): JSX.Element {
  const toast = useToast();
  const { name, deezerId, imageUrl } = artist;

  const open = async (): Promise<void> => {
    if (deezerId) {
      openDetail(musicRef('artist', deezerId));
      return;
    }
    const wanted = name.trim().toLowerCase();
    try {
      const res = await searchMusicUnified(name);
      const hit = res.artists.find(
        (item) => item.itemType === 'artist' && item.title.trim().toLowerCase() === wanted,
      );
      if (hit) {
        openDetail(musicRef('artist', resolveMusicDetailTarget(hit).id));
        return;
      }
    } catch (err: unknown) {
      console.warn('Artist lookup failed', err instanceof Error ? err.message : err);
    }
    toast.error(`Could not open ${name}`);
  };

  const remove = async (): Promise<void> => {
    if (csrfToken === null) return;
    try {
      await favoriteArtistsStore.toggle(userId, { name, deezerId, imageUrl }, csrfToken);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to save favourite artists.');
    }
  };

  return (
    <div className={`relative ${className}`}>
      <ArtCard
        aspect="square"
        imageUrl={imageUrl || null}
        imageAlt={`Photo of ${name}`}
        placeholderIcon={<Mic2 className="h-10 w-10 text-amber/60" aria-hidden="true" />}
        title={name}
        onOpen={() => void open()}
        className="h-full"
      />
      <button
        type="button"
        aria-label={`Remove ${name} from favourites`}
        title={last ? 'Keep at least one favourite artist' : `Remove ${name} from favourites`}
        disabled={last || busy || csrfToken === null}
        onClick={() => void remove()}
        className="absolute right-1 top-1 z-20 flex h-10 w-10 items-center justify-center rounded-ctl border border-line bg-obsidian/90 text-ink-secondary hover:text-amber disabled:opacity-40"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** One card per artist: tap opens the artist window, the corner key removes the favourite. */
export function favouriteArtistCards({
  artists,
  ...rest
}: FavouriteArtistCardsProps): JSX.Element[] {
  // The server refuses an empty list.
  const last = artists.length === 1;
  return artists.map((artist) => (
    <FavouriteArtistCard key={artist.name} artist={artist} last={last} {...rest} />
  ));
}
