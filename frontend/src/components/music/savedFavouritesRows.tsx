import { useMemo } from 'react';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  registerSavedRowSource,
  type SavedRowInput,
  type SavedRowSourceArgs,
  type SavedRowSourceResult,
} from '../views/saved/savedRowSources';
import { favouriteArtistCards, useFavouriteArtistList } from './favouriteArtistCards';
import { useTasteGenres } from './useTasteGenres';

/** Favourite artists and liked genres as rows of the All saved page. */
export function useSavedFavouritesRows({
  userId,
  csrfToken,
  refreshKey,
  openDetail,
  navigate,
}: SavedRowSourceArgs): SavedRowSourceResult {
  const favourites = useFavouriteArtistList(userId, refreshKey);
  const genres = useTasteGenres(csrfToken, userId, refreshKey);
  const { artists, busy } = favourites;
  // False for an account TrackSeerr is set up for but this user cannot use: no rows, no message.
  const usable =
    favourites.data === null || (favourites.data.configured && favourites.data.accountLinked);
  const likedGenres = genres.settings?.likedGenres;
  const loading =
    favourites.loading ||
    (usable && genres.settings === null && !genres.noSource && genres.loadError === null);

  const rows = useMemo(() => {
    const out: SavedRowInput[] = [];
    if (!usable) return out;
    if (artists.length > 0) {
      out.push({
        id: 'favourite-artists',
        label: 'Favourite artists',
        title: 'Favourite artists',
        density: 'square',
        seeAll: { filterId: 'music', sectionId: 'saved' },
        cards: favouriteArtistCards({ artists, userId, csrfToken, busy, openDetail }),
      });
    }
    if (likedGenres && likedGenres.length > 0) {
      out.push({
        id: 'favourite-genres',
        label: 'Favourite genres',
        title: 'Favourite genres',
        density: 'square',
        cards: likedGenres.map((genre) => (
          <button
            key={genre}
            type="button"
            onClick={() => navigate({ tab: 'discover', filter: 'music', section: 'saved' })}
            className="flex min-h-[4rem] snap-start items-center justify-center rounded-card border border-line-subtle bg-card px-3 py-2 text-center text-xs font-semibold text-ink hover:border-amber/45 hover:bg-card-hover"
          >
            {genre}
          </button>
        )),
      });
    }
    return out;
  }, [usable, artists, likedGenres, userId, csrfToken, busy, openDetail, navigate]);

  return {
    rows,
    loading,
    error: usable ? (favourites.error ?? genres.loadError) : null,
  };
}

/** Returns an unregister function. */
export function registerSavedFavouritesRows(): () => void {
  return registerSavedRowSource({
    id: 'music-favourites',
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.music],
    useRows: useSavedFavouritesRows,
  });
}
