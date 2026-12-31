import { useCallback, useState } from 'react';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { useOpenTitleDetail } from '../../actions';
import type { DetailRef } from '../../detail';
import type { PageContext } from '../../pages/types';
import { HorizontalRail, ViewToolbar } from '../ui';
import { ArtistPickerModal } from './ArtistPickerModal';
import { favouriteArtistCards, useFavouriteArtistList } from './favouriteArtistCards';
import { TasteGenresSection } from './TasteGenresSection';

export interface MusicSavedViewProps {
  readonly ctx: PageContext;
}

const CARD_WIDTH = 'w-32 shrink-0 sm:w-36';
const SKELETONS = [0, 1, 2, 3];
const HEADING = 'mb-2 font-mono text-xs font-bold uppercase tracking-wider text-ink/90';

const FEATURE_OFF = 'Favourites need TrackSeerr connected to this server.';
const UNLINKED = "Your account isn't linked to TrackSeerr yet. Ask the server admin to add you.";

/** The eye stays in the tool row in every state, so the row never shifts. */
function SavedToolbar(props: {
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
}): JSX.Element {
  return (
    <ViewToolbar
      {...props}
      refreshLabel="Refresh saved music"
      filtersLabel="Filters"
      filtersState="empty"
      filtersEmptyMessage="Saved music has no filters."
    />
  );
}

function Notice({ text }: { readonly text: string }): JSX.Element {
  return <p className="py-6 text-center text-xs text-ink-secondary">{text}</p>;
}

function Favourites({ ctx }: MusicSavedViewProps): JSX.Element {
  const { csrfToken } = ctx;
  const userId = ctx.user.id;
  const openTitle = useOpenTitleDetail();
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [genresSaved, setGenresSaved] = useState<number>(0);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const { data, artists, loading, error, busy, reload, applySaved } = useFavouriteArtistList(
    userId,
    refreshKey,
  );
  const openDetail = useCallback((ref: DetailRef): void => openTitle?.(ref), [openTitle]);
  const closePicker = useCallback((): void => setPickerOpen(false), []);

  const toolbar = (
    <SavedToolbar onRefresh={() => setRefreshKey((n) => n + 1)} refreshing={loading} />
  );

  // The server is set up (the view has the music feature), so this account is what's missing.
  if (data !== null && !(data.configured && data.accountLinked)) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {toolbar}
        <Notice text={UNLINKED} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {toolbar}
      <div className="min-h-0 flex-1 space-y-8 overflow-y-auto pb-6 pr-1">
        <HorizontalRail
          title="Favourite artists"
          className="min-h-[14rem]"
          action={
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              disabled={data === null || csrfToken === null || busy}
              className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add artists
            </button>
          }
        >
          {loading ? (
            <div role="status" aria-label="Loading favourite artists" className="flex gap-3">
              {SKELETONS.map((n) => (
                <div
                  key={n}
                  className={`h-[11.5rem] animate-pulse rounded-card bg-elevated ${CARD_WIDTH}`}
                />
              ))}
            </div>
          ) : null}
          {error !== null ? (
            <div
              role="alert"
              className="flex w-full items-center justify-between gap-3 self-start rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
            >
              <span>{error}</span>
              <button type="button" onClick={reload} className="tape-deck-btn h-8 px-3 text-micro">
                Retry
              </button>
            </div>
          ) : null}
          {data !== null && artists.length === 0 ? (
            <p className="text-xs text-ink-muted">No favourite artists yet.</p>
          ) : null}
          {favouriteArtistCards({
            artists,
            userId,
            csrfToken,
            busy,
            openDetail,
            className: CARD_WIDTH,
          })}
        </HorizontalRail>

        {loading ? null : (
          <section aria-label="Favourite genres">
            <h2 className={HEADING}>Favourite genres</h2>
            <TasteGenresSection
              csrfToken={csrfToken}
              userId={userId}
              refreshKey={refreshKey + genresSaved}
            />
          </section>
        )}

        <button
          type="button"
          onClick={() => ctx.navigate('account:music')}
          className="tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-micro"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          More taste settings
        </button>
      </div>

      <ArtistPickerModal
        open={pickerOpen}
        csrfToken={csrfToken}
        initial={artists}
        onClose={closePicker}
        onSaved={applySaved}
        onGenresSaved={() => setGenresSaved((n) => n + 1)}
      />
    </div>
  );
}

/** Music's saved things: favourite artists and genres. */
export function MusicSavedView({ ctx }: MusicSavedViewProps): JSX.Element {
  return ctx.availableFeatures.has(FEATURE_IDS.music) ? (
    <Favourites ctx={ctx} />
  ) : (
    <>
      <SavedToolbar />
      <Notice text={FEATURE_OFF} />
    </>
  );
}
