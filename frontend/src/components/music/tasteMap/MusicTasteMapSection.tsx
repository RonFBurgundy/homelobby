import { Suspense, lazy, useCallback } from 'react';
import { LayoutList, Map as MapIcon } from 'lucide-react';
import type { TasteMapArtist } from '@homelobby/shared';
import { useTasteMap } from '../../../hooks/useTasteMap';
import { searchMusicUnified } from '../../../services/trackseerrApi';
import { resolveMusicDetailTarget } from '../../media';
import type { MusicViewMode } from './musicViewMode';

const LazyTasteMapPanel = lazy(() =>
  import('./TasteMapPanel').then((m) => ({ default: m.TasteMapPanel })),
);

export interface MusicViewToggleProps {
  readonly mode: MusicViewMode;
  readonly onChange: (mode: MusicViewMode) => void;
  /** False while the taste sources are loading: the keys hold their place but do nothing. */
  readonly ready?: boolean;
  /** False once loaded with no taste source, so there is no map to open. */
  readonly mapAvailable?: boolean;
}

/** Rows / Map switch for the Discover toolbar. */
export function MusicViewToggle({
  mode,
  onChange,
  ready = true,
  mapAvailable = true,
}: MusicViewToggleProps): JSX.Element {
  const items: ReadonlyArray<{ id: MusicViewMode; label: string; Icon: typeof MapIcon }> = [
    { id: 'rows', label: 'Rows', Icon: LayoutList },
    { id: 'map', label: 'Map', Icon: MapIcon },
  ];
  return (
    <div role="group" aria-label="Music view" className="flex shrink-0 gap-1">
      {items.map(({ id, label, Icon }) => {
        const active = mode === id;
        const blocked = !ready
          ? 'Loading…'
          : id === 'map' && !mapAvailable
            ? 'No listening history source for a map yet'
            : null;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            aria-label={`${label} view`}
            aria-disabled={blocked !== null}
            title={blocked ?? `${label} view`}
            data-active={active ? 'true' : undefined}
            onClick={() => {
              if (blocked === null) onChange(id);
            }}
            className={`tape-deck-btn inline-flex h-8 shrink-0 items-center justify-center px-2.5 ${active ? 'text-amber' : 'text-ink/90'} ${blocked !== null ? 'opacity-50' : ''}`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export interface MusicTasteMapViewProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
}

/** The taste map filling its parent. Mounted only in map mode, so nothing is fetched otherwise. */
export function MusicTasteMapView({ csrfToken, userId, openMusicDetail }: MusicTasteMapViewProps): JSX.Element {
  const taste = useTasteMap(true, csrfToken, userId);

  const openArtist = useCallback(
    (artist: TasteMapArtist): void => {
      if (artist.discoveryId) {
        openMusicDetail('artist', artist.discoveryId);
        return;
      }
      // Library-only artists carry no discovery id: find the artist by name the way search does.
      searchMusicUnified(artist.name)
        .then((res) => {
          const wanted = artist.name.trim().toLowerCase();
          const match =
            res.artists.find((a) => a.title.trim().toLowerCase() === wanted) ?? res.artists[0];
          if (!match) return;
          const target = resolveMusicDetailTarget(match);
          openMusicDetail(target.kind, target.id);
        })
        .catch((err: unknown) => {
          console.warn('Could not open artist from the taste map', err instanceof Error ? err.message : err);
        });
    },
    [openMusicDetail],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-3">
      <Suspense
        fallback={
          <div
            role="status"
            aria-label="Loading taste map"
            className="flex min-h-0 flex-1 items-center justify-center rounded-card border border-line-subtle bg-card"
          >
            <div className="h-24 w-48 animate-pulse rounded-ctl bg-surface" />
          </div>
        }
      >
        <LazyTasteMapPanel taste={taste} onOpenArtist={openArtist} />
      </Suspense>
    </div>
  );
}
