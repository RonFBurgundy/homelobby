import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LayoutList, Map as MapIcon } from 'lucide-react';
import type { TasteMapArtist } from '@homelobby/shared';
import { useTasteMap } from '../../../hooks/useTasteMap';
import { fetchTasteSources } from '../../../services/musicTasteApi';
import { searchMusicUnified } from '../../../services/trackseerrApi';
import { resolveMusicDetailTarget } from '../../media';
import { TasteMapPanel } from './TasteMapPanel';

const VIEW_KEY = 'homelobby.discover.music.view';

function readMapPreference(): boolean {
  try {
    return localStorage.getItem(VIEW_KEY) === 'map';
  } catch (err: unknown) {
    console.warn('Could not read the saved Music view', err instanceof Error ? err.message : err);
    return false;
  }
}

function writeMapPreference(map: boolean): void {
  try {
    localStorage.setItem(VIEW_KEY, map ? 'map' : 'rows');
  } catch (err: unknown) {
    console.warn('Could not save the Music view', err instanceof Error ? err.message : err);
  }
}

export interface MusicTasteMapSectionProps {
  readonly csrfToken: string | null;
  readonly openMusicDetail: (kind: 'album' | 'artist', id: string) => void;
  /** The regular picks rows, shown when the map is off or no taste source is available. */
  readonly children: ReactNode;
}

/**
 * Adds a Rows / Map switch to the Music tab when at least one taste source is registered.
 * With none, it renders the rows untouched.
 */
export function MusicTasteMapSection({ csrfToken, openMusicDetail, children }: MusicTasteMapSectionProps): JSX.Element {
  const [available, setAvailable] = useState<boolean>(false);
  const [showMap, setShowMap] = useState<boolean>(readMapPreference);
  const mapActive = available && showMap;
  const taste = useTasteMap(mapActive, csrfToken);

  useEffect(() => {
    let cancelled = false;
    fetchTasteSources()
      .then((res) => {
        if (!cancelled) setAvailable(res.sources.length > 0);
      })
      .catch((err: unknown) => {
        console.warn('Could not check taste map sources', err instanceof Error ? err.message : err);
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = useCallback((map: boolean): void => {
    setShowMap(map);
    writeMapPreference(map);
  }, []);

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

  if (!available) return <>{children}</>;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Music view" className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={!showMap}
          data-active={!showMap ? 'true' : undefined}
          onClick={() => choose(false)}
          className={`tape-deck-btn inline-flex min-h-[40px] items-center gap-1.5 px-3 text-micro sm:min-h-8 ${!showMap ? 'text-amber' : 'text-neutral-200'}`}
        >
          <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
          Rows
        </button>
        <button
          type="button"
          aria-pressed={showMap}
          data-active={showMap ? 'true' : undefined}
          onClick={() => choose(true)}
          className={`tape-deck-btn inline-flex min-h-[40px] items-center gap-1.5 px-3 text-micro sm:min-h-8 ${showMap ? 'text-amber' : 'text-neutral-200'}`}
        >
          <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
          Map
        </button>
      </div>
      {showMap ? <TasteMapPanel taste={taste} onOpenArtist={openArtist} /> : children}
    </div>
  );
}
