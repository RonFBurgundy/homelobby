import { useEffect, useId, useMemo, useState } from 'react';
import {
  TrackseerrAccountDataSchema,
  type TrackseerrConcertLocation,
  type TrackseerrPlaceSuggestion,
  type TrackseerrScrobbleConfig,
  type TrackseerrScrobbleConfigUpdate,
  type UpdateTrackseerrConcertLocation,
} from '@homelobby/shared';
import { CheckCircle2, MapPin, Radio, Search, SlidersHorizontal, Tags, Trash2 } from 'lucide-react';
import { runPanelSave, useMounted } from '../../../account/panelActions';
import { parsePanelData, type PanelNotice } from '../../../account/panels';
import {
  deleteTrackseerrLocation,
  searchTrackseerrLocations,
  updateTrackseerrLocation,
  updateTrackseerrScrobbles,
} from '../../../services/accountApi';
import {
  FavoriteArtistsSection,
  ListeningHistorySection,
  SpotifyHistoryImport,
  TasteGenresSection,
  TasteTuningSection,
} from '../../music';
import { ConfirmButton, Field, Select, SettingsCard, TextInput, ToggleRow } from '../../ui';

export interface MusicConcertsTabProps {
  /** `summary.integrations.trackseerr`; undefined when the integration is not configured. */
  readonly data: unknown;
  readonly csrfToken: string | null;
  /** Owner of the shared hidden set that Unhide updates. */
  readonly userId: number | null;
  readonly notify: (notice: PanelNotice) => void;
  /** Stores the confirmed payload after a save, so leaving and returning shows it. */
  readonly updateData: (next: unknown) => void;
}

const RADIUS_OPTIONS = [25, 50, 100, 250] as const;
export const MUSIC_TAB_DATA_ID = 'trackseerr.music';

export function MusicConcertsTab({ data, csrfToken, userId, notify, updateData }: MusicConcertsTabProps): JSX.Element {
  const formId = useId();
  const parsed = useMemo(
    () => (data === undefined ? null : parsePanelData(MUSIC_TAB_DATA_ID, TrackseerrAccountDataSchema, data)),
    [data],
  );
  const scrobbles: TrackseerrScrobbleConfig | null = parsed?.scrobbles ?? null;
  const location: TrackseerrConcertLocation | null = parsed?.location ?? null;
  const [saving, setSaving] = useState(false);
  const isMounted = useMounted();
  // Two keys so a card never reloads itself after its own save.
  const [tasteRefreshKey, setTasteRefreshKey] = useState(0);
  const [genresRefreshKey, setGenresRefreshKey] = useState(0);
  const [scrobblingOn, setScrobblingOn] = useState(parsed?.scrobbles?.scrobblingEnabled ?? false);
  const [lbToken, setLbToken] = useState('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<TrackseerrPlaceSuggestion[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<TrackseerrPlaceSuggestion | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(parsed?.location?.radiusKm ?? 50);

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
      <div className="rounded-card border border-line-subtle bg-card p-6 text-sm text-ink-muted">
        TrackSeerr is not configured on this server.
      </div>
    );
  }

  if (!parsed) {
    return (
      <div className="rounded-card border border-line-subtle bg-card p-6 text-sm text-ink-muted">
        Music settings are unavailable right now.
      </div>
    );
  }

  const tasteCard = (
    <SettingsCard
      className="xl:col-span-2"
      icon={<SlidersHorizontal className="h-4 w-4 text-amber" aria-hidden="true" />}
      title="Hidden and boosted"
    >
      <TasteTuningSection
        csrfToken={csrfToken}
        userId={userId}
        refreshKey={tasteRefreshKey}
        onChanged={() => setGenresRefreshKey((key) => key + 1)}
      />
    </SettingsCard>
  );

  const genresCard = (
    <SettingsCard
      className="xl:col-span-2"
      icon={<Tags className="h-4 w-4 text-amber" aria-hidden="true" />}
      title="Genres"
    >
      <TasteGenresSection
        csrfToken={csrfToken}
        userId={userId}
        refreshKey={genresRefreshKey}
        onSaved={() => setTasteRefreshKey((key) => key + 1)}
      />
    </SettingsCard>
  );

  if (parsed.requiresUserAuth) {
    return (
      <div className="space-y-4">
        <div className="rounded-card border border-amber/40 bg-amber/10 p-4 text-xs text-amber">
          Per-user TrackSeerr scrobbling and concert location settings require a non-admin Plex gateway user.
        </div>
        {genresCard}
        {tasteCard}
      </div>
    );
  }

  const saveScrobbles = async (patch: TrackseerrScrobbleConfigUpdate): Promise<boolean> => {
    return runPanelSave(
      {
        csrfToken,
        notify,
        setSaving,
        isMounted,
        run: (token) => updateTrackseerrScrobbles(patch, token),
        done: () => ({ kind: 'success', message: 'Scrobble settings saved.' }),
        failure: 'Failed to save scrobble settings.',
      },
      (updated) => updateData({ ...parsed, scrobbles: updated }),
    );
  };

  const saveLocation = async (loc: UpdateTrackseerrConcertLocation): Promise<boolean> => {
    return runPanelSave(
      {
        csrfToken,
        notify,
        setSaving,
        isMounted,
        run: (token) => updateTrackseerrLocation(loc, token),
        done: () => ({ kind: 'success', message: 'Concert location saved.' }),
        failure: 'Failed to save concert location.',
      },
      (updated) => updateData({ ...parsed, location: updated }),
    );
  };

  const clearLocation = async (): Promise<boolean> => {
    return runPanelSave(
      {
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
      },
      () => updateData({ ...parsed, location: null }),
    );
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
      <FavoriteArtistsSection
        csrfToken={csrfToken}
        onGenresSaved={() => {
          setTasteRefreshKey((key) => key + 1);
          setGenresRefreshKey((key) => key + 1);
        }}
      />
      {genresCard}
      {tasteCard}
      <ListeningHistorySection />
      <SettingsCard icon={<Radio className="h-4 w-4 text-amber" aria-hidden="true" />} title="Music scrobbling">

        <form onSubmit={(e) => void handleSaveScrobbles(e)} className="space-y-3">
          <ToggleRow
            id={`${formId}-scrobbling`}
            name="scrobblingEnabled"
            label={<span className="font-medium">Scrobbling {scrobblingOn ? 'on' : 'off'}</span>}
            checked={scrobblingOn}
            onChange={setScrobblingOn}
          />

          <div className="space-y-2 rounded-ctl border border-line-subtle bg-card p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">ListenBrainz</span>
              {scrobbles?.listenbrainzConnected && (
                <span className="rounded-ctl border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 text-micro font-semibold uppercase text-status-success">
                  {scrobbles.listenbrainzUsername
                    ? `Connected as ${scrobbles.listenbrainzUsername}`
                    : 'Connected'}
                </span>
              )}
            </div>
            <Field
              label={
                scrobbles?.listenbrainzConnected
                  ? 'Replace user token (leave blank to keep existing)'
                  : 'User token'
              }
            >
              <TextInput
                name="listenbrainzToken"
                type="password"
                value={lbToken}
                onChange={(e) => setLbToken(e.target.value)}
                placeholder={scrobbles?.listenbrainzConnected ? '••••••••••••' : 'Paste ListenBrainz token'}
              />
            </Field>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-ctl border border-line-subtle bg-card px-3 py-2 text-xs">
            <span className="text-ink-secondary">Last.fm</span>
            {scrobbles?.lastfmConnected ? (
              <span className="flex items-center gap-2">
                <span className="rounded-ctl border border-status-success/40 bg-status-success/10 px-2 py-0.5 text-micro font-semibold uppercase text-status-success">
                  {scrobbles.lastfmUsername ? `Connected as ${scrobbles.lastfmUsername}` : 'Connected'}
                </span>
                <ConfirmButton
                  variant="danger"
                  disabled={saving}
                  ariaLabel="Unlink"
                  onConfirm={handleUnlinkLastfm}
                  className="text-tiny text-ink-secondary underline hover:text-ink disabled:opacity-50"
                >
                  Unlink
                </ConfirmButton>
              </span>
            ) : (
              <span className="text-tiny text-ink-muted">Connect Last.fm in TrackSeerr</span>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="tape-deck-btn inline-flex items-center gap-2 px-4 py-2 text-xs text-ink disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Save scrobble settings
          </button>
        </form>
      </SettingsCard>

      <SettingsCard icon={<MapPin className="h-4 w-4 text-amber" aria-hidden="true" />} title="Concert location">

        {location?.city ? (
          <div className="mb-3 flex items-center justify-between rounded-ctl border border-amber/30 bg-amber/10 px-3 py-2 text-xs">
            <div>
              <span className="font-semibold text-ink">
                {location.label ?? `${location.city}${location.region ? `, ${location.region}` : ''}`}
              </span>
              {location.radiusKm && (
                <span className="ml-2 text-ink-secondary">({location.radiusKm} km radius)</span>
              )}
            </div>
            <ConfirmButton
              variant="danger"
              disabled={saving}
              ariaLabel="Clear"
              onConfirm={async () => {
                await clearLocation();
              }}
              className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-tiny text-status-error hover:bg-elevated disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </ConfirmButton>
          </div>
        ) : (
          <p className="mb-3 text-xs text-ink-muted">No concert location configured yet.</p>
        )}

        <form onSubmit={(e) => void handleSearchPlaces(e)} className="flex gap-2">
          <div className="flex-1">
            <label htmlFor={`${formId}-place-search`} className="sr-only">
              Search city or place
            </label>
            <TextInput
              id={`${formId}-place-search`}
              name="concertLocationQuery"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search city (e.g. Austin, TX)"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-ink disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            {searching ? 'Searching…' : 'Search'}
          </button>
        </form>

        <div className="mt-1 min-h-[1.25rem] text-xs text-status-error">
          {searchError ? <p role="alert">{searchError}</p> : null}
        </div>

        {suggestions.length > 0 && (
          <ul className="mt-2 max-h-44 divide-y divide-line-subtle overflow-y-auto rounded-ctl border border-line bg-card">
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
                      isSelected ? 'bg-amber/15 text-amber' : 'text-ink hover:bg-card-hover'
                    }`}
                  >
                    <span>{place.label}</span>
                    {isSelected && <span className="text-micro uppercase">Selected</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label="Radius">
            <Select
              name="concertRadiusKm"
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
            >
              {RADIUS_OPTIONS.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </Select>
          </Field>
          <button
            type="button"
            disabled={saving || !selectedPlace}
            onClick={() => void handleSaveLocation()}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-4 py-1.5 text-xs text-ink disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Save location
          </button>
        </div>
      </SettingsCard>
      <SpotifyHistoryImport
        csrfToken={csrfToken}
        canSendToListenbrainz={scrobbles?.listenbrainzConnected === true}
      />
    </div>
  );
}
