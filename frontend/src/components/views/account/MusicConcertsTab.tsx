import { useEffect, useId, useMemo, useState } from 'react';
import {
  TrackseerrAccountDataSchema,
  type TrackseerrConcertLocation,
  type TrackseerrPlaceSuggestion,
  type TrackseerrScrobbleConfig,
  type TrackseerrScrobbleConfigUpdate,
  type UpdateTrackseerrConcertLocation,
} from '@homelobby/shared';
import { CheckCircle2, MapPin, Radio, Search, Trash2 } from 'lucide-react';
import { runPanelAction, useMounted } from '../../../account/panelActions';
import { parsePanelData, type PanelNotice } from '../../../account/panels';
import {
  deleteTrackseerrLocation,
  searchTrackseerrLocations,
  updateTrackseerrLocation,
  updateTrackseerrScrobbles,
} from '../../../services/accountApi';
import { FavoriteArtistsSection, ListeningHistorySection } from '../../music';

export interface MusicConcertsTabProps {
  /** `summary.integrations.trackseerr`; undefined when the integration is not configured. */
  readonly data: unknown;
  readonly csrfToken: string | null;
  readonly notify: (notice: PanelNotice) => void;
}

const RADIUS_OPTIONS = [25, 50, 100, 250] as const;
export const MUSIC_TAB_DATA_ID = 'trackseerr.music';

export function MusicConcertsTab({ data, csrfToken, notify }: MusicConcertsTabProps): JSX.Element {
  const formId = useId();
  const parsed = useMemo(
    () => (data === undefined ? null : parsePanelData(MUSIC_TAB_DATA_ID, TrackseerrAccountDataSchema, data)),
    [data],
  );
  const [scrobbles, setScrobbles] = useState<TrackseerrScrobbleConfig | null>(parsed?.scrobbles ?? null);
  const [location, setLocation] = useState<TrackseerrConcertLocation | null>(parsed?.location ?? null);
  const [saving, setSaving] = useState(false);
  const isMounted = useMounted();
  const [scrobblingOn, setScrobblingOn] = useState(parsed?.scrobbles?.scrobblingEnabled ?? false);
  const [lbToken, setLbToken] = useState('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<TrackseerrPlaceSuggestion[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<TrackseerrPlaceSuggestion | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(parsed?.location?.radiusKm ?? 50);

  useEffect(() => {
    setScrobbles(parsed?.scrobbles ?? null);
    setLocation(parsed?.location ?? null);
  }, [parsed]);

  useEffect(() => {
    if (scrobbles) {
      setScrobblingOn(scrobbles.scrobblingEnabled);
    }
  }, [scrobbles]);

  useEffect(() => {
    if (location?.radiusKm) {
      setRadiusKm(location.radiusKm);
    }
  }, [location]);

  if (data === undefined) {
    return (
      <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-sm text-ink-muted">
        TrackSeerr is not configured on this server.
      </div>
    );
  }

  if (!parsed) {
    return (
      <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-sm text-ink-muted">
        Music settings are unavailable right now.
      </div>
    );
  }

  if (parsed.requiresUserAuth) {
    return (
      <div className="rounded-[4px] border border-amber/40 bg-amber/10 p-4 text-xs text-amber">
        Per-user TrackSeerr scrobbling and concert location settings require a non-admin Plex gateway user.
      </div>
    );
  }

  const saveScrobbles = async (patch: TrackseerrScrobbleConfigUpdate): Promise<boolean> => {
    const updated = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => updateTrackseerrScrobbles(patch, token),
      done: () => ({ kind: 'success', message: 'Scrobble settings saved.' }),
      failure: 'Failed to save scrobble settings.',
    });
    if (updated === null) return false;
    if (isMounted()) setScrobbles(updated);
    return true;
  };

  const saveLocation = async (loc: UpdateTrackseerrConcertLocation): Promise<boolean> => {
    const updated = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: (token) => updateTrackseerrLocation(loc, token),
      done: () => ({ kind: 'success', message: 'Concert location saved.' }),
      failure: 'Failed to save concert location.',
    });
    if (updated === null) return false;
    if (isMounted()) setLocation(updated);
    return true;
  };

  const clearLocation = async (): Promise<boolean> => {
    const cleared = await runPanelAction({
      csrfToken,
      notify,
      setSaving,
      isMounted,
      run: async (token) => {
        await deleteTrackseerrLocation(token);
        return true;
      },
      done: () => ({ kind: 'success', message: 'Concert location cleared.' }),
      failure: 'Failed to clear concert location.',
    });
    if (cleared === null) return false;
    if (isMounted()) setLocation(null);
    return true;
  };

  const handleSaveScrobbles = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const patch: TrackseerrScrobbleConfigUpdate = {
      scrobblingEnabled: scrobblingOn,
    };
    if (lbToken.trim().length > 0) {
      patch.listenbrainzToken = lbToken.trim();
    }
    const ok = await saveScrobbles(patch);
    if (ok) {
      setLbToken('');
    }
  };

  const handleUnlinkLastfm = async (): Promise<void> => {
    await saveScrobbles({ unlinkLastfm: true });
  };

  const handleSearchPlaces = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const results = await searchTrackseerrLocations(query.trim());
      setSuggestions(results);
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Location search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleSaveLocation = async (): Promise<void> => {
    if (!selectedPlace) return;
    const ok = await saveLocation({
      city: selectedPlace.city,
      region: selectedPlace.region,
      countryCode: selectedPlace.countryCode,
      latitude: selectedPlace.latitude,
      longitude: selectedPlace.longitude,
      radiusKm,
    });
    if (ok) {
      setSuggestions([]);
      setSelectedPlace(null);
      setQuery('');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <FavoriteArtistsSection csrfToken={csrfToken} />
      <ListeningHistorySection />
      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <Radio className="h-4 w-4 text-amber" aria-hidden="true" />
          Music Scrobbling
        </h2>

        <form onSubmit={(e) => void handleSaveScrobbles(e)} className="space-y-3">
          <div className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2">
            <label htmlFor={`${formId}-scrobbling`} className="text-xs font-medium text-white">
              Scrobbling {scrobblingOn ? 'on' : 'off'}
            </label>
            <input
              id={`${formId}-scrobbling`}
              name="scrobblingEnabled"
              type="checkbox"
              checked={scrobblingOn}
              onChange={(e) => setScrobblingOn(e.target.checked)}
              className="h-4 w-4 accent-amber"
            />
          </div>

          <div className="space-y-2 rounded-[3px] border border-line-subtle bg-card p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-white">ListenBrainz</span>
              {scrobbles?.listenbrainzConnected && (
                <span className="rounded-[3px] border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-status-success">
                  {scrobbles.listenbrainzUsername
                    ? `Connected as ${scrobbles.listenbrainzUsername}`
                    : 'Connected'}
                </span>
              )}
            </div>
            <div>
              <label htmlFor={`${formId}-lb-token`} className="mb-1 block text-[11px] text-ink-secondary">
                {scrobbles?.listenbrainzConnected
                  ? 'Replace user token (leave blank to keep existing)'
                  : 'User token'}
              </label>
              <input
                id={`${formId}-lb-token`}
                name="listenbrainzToken"
                type="password"
                value={lbToken}
                onChange={(e) => setLbToken(e.target.value)}
                placeholder={scrobbles?.listenbrainzConnected ? '••••••••••••' : 'Paste ListenBrainz token'}
                className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs">
            <span className="text-ink-secondary">Last.fm</span>
            {scrobbles?.lastfmConnected ? (
              <span className="flex items-center gap-2">
                <span className="rounded-[3px] border border-status-success/40 bg-status-success/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-status-success">
                  {scrobbles.lastfmUsername ? `Connected as ${scrobbles.lastfmUsername}` : 'Connected'}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleUnlinkLastfm()}
                  className="text-[11px] text-ink-secondary underline hover:text-white disabled:opacity-50"
                >
                  Unlink
                </button>
              </span>
            ) : (
              <span className="text-[11px] text-ink-muted">Connect Last.fm in TrackSeerr</span>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="tape-deck-btn inline-flex items-center gap-2 px-4 py-2 text-xs text-white disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Save Scrobble Settings
          </button>
        </form>
      </section>

      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <MapPin className="h-4 w-4 text-amber" aria-hidden="true" />
          Concert Location
        </h2>

        {location?.city ? (
          <div className="mb-3 flex items-center justify-between rounded-[3px] border border-amber/30 bg-amber/10 px-3 py-2 text-xs">
            <div>
              <span className="font-semibold text-white">
                {location.label ?? `${location.city}${location.region ? `, ${location.region}` : ''}`}
              </span>
              {location.radiusKm && (
                <span className="ml-2 text-ink-secondary">({location.radiusKm} km radius)</span>
              )}
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void clearLocation()}
              className="inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] text-status-error hover:bg-elevated disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          </div>
        ) : (
          <p className="mb-3 text-xs text-ink-muted">No concert location configured yet.</p>
        )}

        <form onSubmit={(e) => void handleSearchPlaces(e)} className="flex gap-2">
          <div className="flex-1">
            <label htmlFor={`${formId}-place-search`} className="sr-only">
              Search city or place
            </label>
            <input
              id={`${formId}-place-search`}
              name="concertLocationQuery"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search city (e.g. Austin, TX)"
              className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-white disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>

        {searchError && <p className="mt-2 text-xs text-status-error">{searchError}</p>}

        {suggestions.length > 0 && (
          <ul className="mt-2 max-h-44 divide-y divide-line-subtle overflow-y-auto rounded-[3px] border border-line bg-card">
            {suggestions.map((place) => {
              const isSelected =
                selectedPlace?.latitude === place.latitude &&
                selectedPlace?.longitude === place.longitude;
              return (
                <li key={`${place.label}-${place.latitude}-${place.longitude}`}>
                  <button
                    type="button"
                    onClick={() => setSelectedPlace(place)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                      isSelected ? 'bg-amber/15 text-amber' : 'text-white hover:bg-card-hover'
                    }`}
                  >
                    <span>{place.label}</span>
                    {isSelected && <span className="text-[10px] uppercase">Selected</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={`${formId}-radius`} className="mb-1 block text-[11px] text-ink-secondary">
              Radius
            </label>
            <select
              id={`${formId}-radius`}
              name="concertRadiusKm"
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              className="rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
            >
              {RADIUS_OPTIONS.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={saving || !selectedPlace}
            onClick={() => void handleSaveLocation()}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-4 py-1.5 text-xs text-white disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Save Location
          </button>
        </div>
      </section>
    </div>
  );
}
