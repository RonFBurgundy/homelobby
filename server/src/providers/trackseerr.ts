import {
  type ArtistSuggestion,
  type AuthUser,
  type CreateMusicPlaylistRequest,
  type CreateMusicBatchResponse,
  type CreateMusicRequest,
  type CreateMusicRequestResponse,
  type MusicAccountResponse,
  type MusicDetailResponse,
  type MusicArtistProfile,
  type MusicProfileAlbum,
  type MusicProfileLibraryOnly,
  type MusicProfileTrack,
  type MusicDetailTrack,
  type MusicDiscoverResponse,
  type MusicDiscoveryItem,
  type MusicDiscoveryRow,
  type MusicFeed,
  type MusicForMeResponse,
  type MusicForMeRowPage,
  type MusicItemType,
  type MusicLayoutResponse,
  type MusicLayoutRow,
  type MusicPlaylist,
  type MusicPlaylistsResponse,
  type MusicPlaylistTrack,
  type MusicPlaylistTrackAvailability,
  type MusicPlaylistTrackRequestState,
  type MusicPlaylistTracksResponse,
  type PlexPlaylistItem,
  type PlexPlaylistItemsResponse,
  type PlexPlaylistSummary,
  type PlexPlaylistsResponse,
  type MusicRequestRecord,
  type RequestGroup,
  type MusicRequestsListResponse,
  type MusicUnifiedSearchResponse,
  type FavoriteArtist,
  type FavoriteArtistsResponse,
  type FavoriteArtistsUpdate,
  type FavoriteRatingStatus,
  type MusicForMeSetup,
  type RatingServer,
  type TrackseerrAutoApprove,
  type TrackseerrQuota,
  type TrackseerrConcertLocation,
  type TrackseerrConcertShow,
  type TrackseerrConcertsResponse,
  type TrackseerrStoreLink,
  type TrackseerrStoreLinksResponse,
  type TasteArtist,
  type TasteFeedbackKind,
  type TasteFeedbackRequest,
  type TasteFeedbackResponse,
  type TasteMap,
  type TasteMapWindow,
  type TasteSettings,
  type DiscoverItemEventKind,
  type CreateTrackseerrIssue,
  type CreateMusicMixRequest,
  type UpdateMusicMixRequest,
  type MusicMix,
  type MusicMixTrack,
  type MusicMixResult,
  type MusicMixResultResponse,
  type MusicMixPreviewResponse,
  type MusicMixGenerateResponse,
  type MusicMixesResponse,
  MUSIC_MIX_MAX_COUNT,
  MusicMixTypeSchema,
  type IssueComment,
  type IssueThreadResponse,
  type TrackseerrIssueItem,
  type TrackseerrIssuesResponse,
  type TrackseerrNotificationChannelItem,
  type TrackseerrNotificationInboxItem,
  type TrackseerrNotificationInboxResponse,
  type TrackseerrNotificationPrefItem,
  type TrackseerrPlaceSuggestion,
  type TrackseerrListensResponse,
  type TrackseerrScrobbleConfig,
  type TrackseerrScrobbleConfigUpdate,
  type UpdateMusicLayoutRequest,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import {
  MIN_TRACKSEERR_SECRET_LENGTH,
  signTrackseerrAssertion,
} from '../services/trackseerrGatewayAuth.js';
import type {
  AccountLinkResult,
  BookCoverPayload,
  MusicArtistProfileTarget,
  MusicRequestProvider,
} from './types.js';

const TRACKSEERR_TIMEOUT_MS = 10_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_CALENDAR_BYTES = 256 * 1024;
const TRACKSEERR_ADMIN_SIGNED_REFUSAL =
  'Admin accounts sign in on TrackSeerr Core, not the Requests site';
const KEY_MODE_TTL_MS = 6 * 60 * 60 * 1000;
const KEY_MODE_MAX_ENTRIES = 1000;
const DISCOVER_CACHE_TTL_MS = 30_000;
const REQUEST_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const PLEX_RATING_KEY_RE = /^[0-9]{1,20}$/;
const PLEX_PLAYLIST_ITEM_CAP = 500;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_:-]{1,120}$/;

export interface TrackseerrDiscoverParams {
  readonly feed: MusicFeed;
  readonly query?: string;
  readonly type?: MusicItemType;
}

export type TrackseerrClient = MusicRequestProvider & {
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
};

export interface CreateTrackseerrClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: {
    info?(obj: Record<string, unknown>, msg: string): void;
    warn?(obj: Record<string, unknown>, msg: string): void;
    debug?(obj: Record<string, unknown>, msg: string): void;
  };
}

interface RawTrackseerrItem {
  readonly id?: string | number;
  readonly item_type?: string;
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly cover_url?: string | null;
  readonly release_date?: string | null;
  readonly status?: string | null;
  readonly request_status?: string | null;
  readonly artist_discovery_id?: string | null;
  readonly album_discovery_id?: string | null;
  readonly genres?: unknown;
}

interface RawTrackseerrListResponse {
  readonly items?: RawTrackseerrItem[];
}

interface RawTrackseerrRow {
  readonly key?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly items?: RawTrackseerrItem[];
}

interface RawTrackseerrForMeResponse {
  readonly rows?: RawTrackseerrRow[];
  readonly setup?: unknown;
}

interface RawTrackseerrDetailTrack {
  readonly id?: string | number;
  readonly title?: string;
  readonly track_number?: number | null;
  readonly duration?: number | null;
  readonly duration_seconds?: number | null;
  readonly status?: string | null;
}

interface RawTrackseerrDetailResponse {
  readonly id?: string | number;
  readonly title?: string;
  readonly name?: string;
  readonly artist?: string | null;
  readonly artist_id?: string | null;
  readonly artist_discovery_id?: string | null;
  readonly cover_url?: string | null;
  readonly release_date?: string | null;
  readonly status?: string | null;
  readonly tracks?: RawTrackseerrDetailTrack[];
  readonly top_tracks?: RawTrackseerrDetailTrack[];
  readonly albums?: RawTrackseerrItem[];
  readonly singles_eps?: RawTrackseerrItem[];
  readonly compilations?: RawTrackseerrItem[];
}

interface RawTrackseerrRequest {
  readonly id?: string | number;
  readonly user_id?: string | number | null;
  readonly item_type?: string;
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly cover_url?: string | null;
  readonly status?: string | null;
  readonly current_quality?: string | null;
  readonly status_message?: string | null;
  readonly created_at?: string | null;
  readonly batch_id?: string | null;
  readonly batch_kind?: string | null;
  readonly trigger?: string | null;
  readonly trigger_ref?: string | null;
  readonly trigger_label?: string | null;
}

function cleanGroupField(value: unknown, max: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, max);
}

function normalizeRequestGroup(raw: RawTrackseerrRequest): RequestGroup | null {
  const label = cleanGroupField(raw.trigger_label, 300) || null;
  const batchId = cleanGroupField(raw.batch_id, 190);
  if (batchId.length > 0) {
    return {
      id: `batch:${batchId}`,
      kind: cleanGroupField(raw.batch_kind, 40) || 'batch',
      label,
    };
  }
  const trigger = cleanGroupField(raw.trigger, 40);
  const triggerRef = cleanGroupField(raw.trigger_ref, 150);
  if (trigger.length > 0 && triggerRef.length > 0) {
    return { id: `${trigger}:${triggerRef}`, kind: trigger, label };
  }
  return null;
}

interface RawTrackseerrServerState {
  readonly server_id?: string | number | null;
  readonly status?: string | null;
  readonly matched?: number | null;
  readonly missing?: number | null;
  readonly error?: string | null;
  readonly synced_at?: string | null;
}

interface RawTrackseerrPlaylist {
  readonly id?: string | number;
  readonly name?: string;
  readonly service?: string | null;
  readonly description?: string | null;
  readonly poster_url?: string | null;
  readonly enabled?: boolean;
  readonly track_count?: number | null;
  readonly tracks_json?: string | null;
  readonly server_states?: RawTrackseerrServerState[] | null;
}

interface RawTrackseerrPlaylistTrack {
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly position?: number | null;
  readonly status?: string | null;
  readonly monitor_state?: string | null;
}

interface RawTrackseerrPlaylistTracksEnvelope {
  readonly tracks?: RawTrackseerrPlaylistTrack[];
  readonly total?: number | null;
  readonly missing?: number | null;
  readonly synced?: boolean | null;
}

interface RawTrackseerrLayoutRow {
  readonly key?: string;
  readonly title?: string;
  readonly hidden?: boolean;
}

interface RawTrackseerrLayoutResponse {
  readonly rows?: RawTrackseerrLayoutRow[];
}

function isAllowedCoverPath(raw: string): boolean {
  if (raw.length === 0 || raw.length > 1000) {
    return false;
  }
  if (!raw.startsWith('/api/library/') && !raw.startsWith('/api/discovery/')) {
    return false;
  }
  if (
    raw.includes('..') ||
    raw.includes('\\') ||
    raw.includes('\r') ||
    raw.includes('\n') ||
    raw.includes('@') ||
    raw.includes('//')
  ) {
    return false;
  }
  return true;
}

export function normalizeTrackseerrCoverUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (isAllowedCoverPath(trimmed)) {
    return `/api/requests/music/cover?path=${encodeURIComponent(trimmed)}`;
  }
  return null;
}

function normalizeOptionalString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Genre names of an artist card: strings only, trimmed, non-empty, at most 10; undefined when none remain. */
export function normalizeGenres(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const genres: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim().slice(0, 100);
    if (trimmed.length > 0) genres.push(trimmed);
    if (genres.length >= 10) break;
  }
  return genres.length > 0 ? genres : undefined;
}

function normalizeItemType(raw: unknown): MusicItemType {
  if (raw === 'track') {
    return 'track';
  }
  if (raw === 'artist') {
    return 'artist';
  }
  return 'album';
}

function normalizeDiscoveryItem(raw: RawTrackseerrItem): MusicDiscoveryItem | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (id.length === 0 || title.length === 0) {
    return null;
  }

  const genres = normalizeGenres(raw.genres);
  return {
    id,
    itemType: normalizeItemType(raw.item_type),
    title,
    artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
    album: normalizeOptionalString(raw.album),
    coverUrl: normalizeTrackseerrCoverUrl(raw.cover_url),
    releaseDate: normalizeOptionalString(raw.release_date),
    status: typeof raw.status === 'string' ? raw.status : null,
    requestStatus: typeof raw.request_status === 'string' ? raw.request_status : null,
    artistDiscoveryId: normalizeOptionalString(raw.artist_discovery_id),
    albumDiscoveryId: normalizeOptionalString(raw.album_discovery_id),
    ...(genres ? { genres } : {}),
  };
}

function normalizeDetailTrack(raw: RawTrackseerrDetailTrack): MusicDetailTrack | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (id.length === 0 || title.length === 0) {
    return null;
  }

  const trackNumber =
    typeof raw.track_number === 'number' &&
    Number.isInteger(raw.track_number) &&
    raw.track_number >= 0
      ? raw.track_number
      : null;

  const rawDuration = raw.duration_seconds ?? raw.duration;
  const durationSeconds =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration >= 0
      ? Math.round(rawDuration)
      : null;

  return {
    id,
    title,
    trackNumber,
    durationSeconds,
    status: typeof raw.status === 'string' ? raw.status : null,
  };
}

function mapPlaylistTrackAvailability(status: unknown): MusicPlaylistTrackAvailability {
  switch (status) {
    case 'matched':
      return 'available';
    case 'missing':
      return 'missing';
    case 'ignored':
      return 'ignored';
    default:
      return 'pending';
  }
}

function mapPlaylistTrackRequestState(
  availability: MusicPlaylistTrackAvailability,
  monitorState: unknown,
): MusicPlaylistTrackRequestState | null {
  if (availability !== 'missing') {
    return null;
  }
  switch (monitorState) {
    case 'monitored':
    case 'requested':
      return 'requested';
    case 'grabbed':
      return 'downloading';
    case 'not_monitored':
      return 'not_requested';
    default:
      return null;
  }
}

function toPlaylistTrack(
  raw: RawTrackseerrPlaylistTrack,
  title: string,
): MusicPlaylistTrack {
  const availability = mapPlaylistTrackAvailability(raw.status);
  const requestState = mapPlaylistTrackRequestState(availability, raw.monitor_state);
  return {
    title,
    artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
    album: normalizeOptionalString(raw.album),
    position:
      typeof raw.position === 'number' && Number.isInteger(raw.position) ? raw.position : null,
    availability,
    requestState,
    requestable:
      availability === 'missing' &&
      requestState !== 'requested' &&
      requestState !== 'downloading',
  };
}

function optionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function profileString(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return normalizeOptionalString(raw);
}

function profileRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function normalizeProfileAlbum(raw: unknown): MusicProfileAlbum | null {
  const row = profileRecord(raw);
  const id = profileString(row['id']);
  const title = normalizeOptionalString(row['title']);
  if (id === null || title === null) return null;
  return {
    id,
    title,
    artist: normalizeOptionalString(row['artist']) ?? '',
    coverUrl: normalizeTrackseerrCoverUrl(row['cover_url']),
    releaseDate: normalizeOptionalString(row['release_date']),
    recordType: normalizeOptionalString(row['record_type']),
    status: normalizeOptionalString(row['status']) ?? 'none',
    requestId: profileString(row['request_id']),
    requestStatus: normalizeOptionalString(row['request_status']),
    haveTracks: optionalCount(row['have_tracks']),
    totalTracks: optionalCount(row['total_tracks']),
    artistDiscoveryId: profileString(row['artist_discovery_id']),
  };
}

function normalizeProfileAlbums(raw: unknown): MusicProfileAlbum[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const albums: MusicProfileAlbum[] = [];
  for (const entry of raw) {
    const album = normalizeProfileAlbum(entry);
    if (album && !seen.has(album.id)) {
      seen.add(album.id);
      albums.push(album);
    }
  }
  return albums;
}

function normalizeProfileTrack(raw: unknown): MusicProfileTrack | null {
  const row = profileRecord(raw);
  const id = profileString(row['id']);
  if (id === null) return null;
  const duration = row['duration'];
  return {
    id,
    title: normalizeOptionalString(row['title']) ?? '',
    album: normalizeOptionalString(row['album']),
    durationSeconds:
      typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration)
        : null,
    status: normalizeOptionalString(row['status']) ?? 'none',
    requestId: profileString(row['request_id']),
    requestStatus: normalizeOptionalString(row['request_status']),
  };
}

/** Attribution for artist photos hosted on Wikimedia, judged from the raw upstream URL (before any rewrite). */
export function artistImageCredit(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return host === 'commons.wikimedia.org' || host === 'upload.wikimedia.org'
      ? 'Photo: Wikimedia Commons'
      : null;
  } catch {
    return null;
  }
}

/**
 * Whitelist-maps TrackSeerr's artist profile into the requester-safe DTO. Admin-only fields (`library`,
 * `quality`, library ids, link confidence) and track `preview_url` are never copied, whatever the upstream sends.
 * Returns null when the payload has no usable artist name.
 */
export function normalizeArtistProfile(raw: unknown): MusicArtistProfile | null {
  const root = profileRecord(raw);
  const artist = profileRecord(root['artist']);
  const name = normalizeOptionalString(artist['name']);
  if (name === null) return null;

  const topTracks: MusicProfileTrack[] = [];
  if (Array.isArray(root['top_tracks'])) {
    for (const entry of root['top_tracks']) {
      const track = normalizeProfileTrack(entry);
      if (track) topTracks.push(track);
    }
  }

  const discography = profileRecord(root['discography']);
  const libraryOnly: MusicProfileLibraryOnly[] = [];
  if (Array.isArray(discography['library_only'])) {
    for (const entry of discography['library_only']) {
      const row = profileRecord(entry);
      const title = normalizeOptionalString(row['title']);
      if (title === null) continue;
      const year = row['year'];
      libraryOnly.push({
        title,
        year: typeof year === 'number' && Number.isInteger(year) ? year : null,
        status: normalizeOptionalString(row['status']) ?? 'none',
        haveTracks: optionalCount(row['have_tracks']),
        totalTracks: optionalCount(row['total_tracks']),
      });
    }
  }

  return {
    artist: {
      name,
      imageUrl: normalizeTrackseerrCoverUrl(artist['image_url']),
      imageCredit: artistImageCredit(artist['image_url']),
      discoveryId: profileString(artist['discovery_id']),
    },
    topTracks,
    discography: {
      albums: normalizeProfileAlbums(discography['albums']),
      singlesEps: normalizeProfileAlbums(discography['singles_eps']),
      compilations: normalizeProfileAlbums(discography['compilations']),
      libraryOnly,
    },
  };
}

interface TracksJsonLogger {
  readonly warn?: (fields: Record<string, unknown>, msg: string) => void;
}

function parseTracksJson(
  raw: unknown,
  logger?: TracksJsonLogger,
): MusicPlaylistTrack[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const tracks: MusicPlaylistTrack[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const rec = entry as RawTrackseerrPlaylistTrack;
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (title.length === 0) {
        continue;
      }
      // The stored snapshot carries no per-track state: unknown must never offer a request.
      tracks.push({
        title,
        artist: typeof rec.artist === 'string' ? rec.artist.trim() : '',
        album: normalizeOptionalString(rec.album),
        position: null,
        availability: 'pending',
        requestState: null,
        requestable: false,
      });
    }
    return tracks;
  } catch (err) {
    // Log only the failure reason, never the snapshot contents.
    logger?.warn?.(
      { err: err instanceof Error ? err.message : 'Unknown error', length: raw.length },
      'TrackSeerr playlist tracks_json snapshot is not valid JSON',
    );
    return [];
  }
}

/** Aggregate counts are only unambiguous when TrackSeerr reports exactly one server state. */
function singleServerCounts(raw: RawTrackseerrPlaylist): {
  availableCount: number | null;
  missingCount: number | null;
} {
  const states = Array.isArray(raw.server_states) ? raw.server_states : [];
  const only = states.length === 1 ? states[0] : undefined;
  if (!only) {
    return { availableCount: null, missingCount: null };
  }
  return { availableCount: optionalCount(only.matched), missingCount: optionalCount(only.missing) };
}

function normalizePlaylist(
  raw: RawTrackseerrPlaylist,
  logger?: TracksJsonLogger,
): MusicPlaylist | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (id.length === 0 || name.length === 0) {
    return null;
  }

  const trackCount =
    typeof raw.track_count === 'number' &&
    Number.isInteger(raw.track_count) &&
    raw.track_count >= 0
      ? raw.track_count
      : parseTracksJson(raw.tracks_json, logger).length;

  return {
    id,
    name,
    service: typeof raw.service === 'string' ? raw.service.trim() : '',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    posterUrl: normalizeTrackseerrCoverUrl(raw.poster_url),
    enabled: raw.enabled !== false,
    trackCount,
    ...singleServerCounts(raw),
  };
}

function normalizeLayoutRows(
  payload: RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[],
): MusicLayoutRow[] {
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.rows)
      ? payload.rows
      : [];

  const rows: MusicLayoutRow[] = [];
  for (const raw of rawRows) {
    const key = typeof raw.key === 'string' ? raw.key.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (key.length === 0 || title.length === 0) {
      continue;
    }
    rows.push({
      key,
      title,
      hidden: Boolean(raw.hidden),
    });
  }
  return rows;
}

export class TrackseerrForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackseerrForbiddenError';
  }
}

export class TrackseerrHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TrackseerrHttpError';
    this.status = status;
  }
}

export const TRACKSEERR_UNLINKED_MESSAGE = 'Music features need a linked Plex account';

/** Thrown before any upstream call when a user without a Plex identity hits a per-user TrackSeerr action. */
export class TrackseerrUnlinkedError extends TrackseerrHttpError {
  constructor() {
    super(409, TRACKSEERR_UNLINKED_MESSAGE);
    this.name = 'TrackseerrUnlinkedError';
  }
}

export class TrackseerrAuthRequiredError extends TrackseerrHttpError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'TrackseerrAuthRequiredError';
  }
}

export const TRACKSEERR_UNKNOWN_USER_DETAIL = 'Unknown user in X-Api-User';

/** The signed-in user has never signed in to TrackSeerr, so no account exists yet. */
export class TrackseerrAccountMissingError extends TrackseerrAuthRequiredError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'TrackseerrAccountMissingError';
  }
}

/** Only the internal secret is configured, so no admin API key is available to create accounts. */
export class TrackseerrProvisioningUnavailableError extends Error {
  constructor() {
    super('TrackSeerr API key not configured; cannot create accounts');
    this.name = 'TrackseerrProvisioningUnavailableError';
  }
}

const PLEX_ID_RE = /^\d+$/;
const PLEX_THUMB_RE = /^https:\/\/plex\.tv\//i;

type SearchParamsMulti = ReadonlyArray<readonly [string, string]>;

function asRec(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonNegInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function normalizeQuota(raw: unknown): TrackseerrQuota | null {
  const q = asRec(raw);
  if (!q) {
    return null;
  }
  const used = asRec(q['used']);
  const windowDays = nonNegInt(q['window_days']);
  return {
    tracks: nonNegInt(q['tracks']),
    albums: nonNegInt(q['albums']),
    discographies: nonNegInt(q['discographies']),
    windowDays: windowDays !== null && windowDays >= 1 ? windowDays : 1,
    used: {
      tracks: nonNegInt(used?.['tracks']) ?? 0,
      albums: nonNegInt(used?.['albums']) ?? 0,
      discographies: nonNegInt(used?.['discographies']) ?? 0,
    },
  };
}

function normalizeAutoApprove(raw: unknown): TrackseerrAutoApprove | null {
  const a = asRec(raw);
  if (!a) {
    return null;
  }
  return {
    tracks: a['tracks'] === true,
    albums: a['albums'] === true,
    discographies: a['discographies'] === true,
  };
}

function normalizeFavoriteArtist(raw: unknown): FavoriteArtist | null {
  const a = asRec(raw);
  if (!a || typeof a['name'] !== 'string') {
    return null;
  }
  const name = a['name'].trim();
  if (name.length === 0 || name.length > 200) {
    return null;
  }
  const rating = nonNegInt(a['rating']);
  return {
    name,
    deezerId: typeof a['deezer_id'] === 'string' ? a['deezer_id'].slice(0, 64) : '',
    imageUrl: typeof a['image_url'] === 'string' ? a['image_url'].slice(0, 1000) : '',
    rating: rating !== null && rating >= 1 && rating <= 5 ? rating : 5,
  };
}

function normalizeRatingServer(raw: unknown): RatingServer | null {
  const r = asRec(raw);
  if (!r || typeof r['server_id'] !== 'string' || r['server_id'].length === 0) {
    return null;
  }
  return {
    serverId: r['server_id'],
    name: typeof r['name'] === 'string' ? r['name'] : '',
    kind: typeof r['kind'] === 'string' ? r['kind'] : '',
    stars: r['stars'] === true,
  };
}

function normalizeFavoriteArtistsPayload(raw: unknown): FavoriteArtistsResponse {
  const p = asRec(raw) ?? {};
  const artists: FavoriteArtist[] = [];
  for (const item of Array.isArray(p['artists']) ? p['artists'] : []) {
    const n = normalizeFavoriteArtist(item);
    if (n) {
      artists.push(n);
    }
  }
  const ratingServers: RatingServer[] = [];
  for (const item of Array.isArray(p['rating_servers']) ? p['rating_servers'] : []) {
    const n = normalizeRatingServer(item);
    if (n) {
      ratingServers.push(n);
    }
  }
  return {
    configured: true,
    accountLinked: true,
    artists,
    onboardingDone: p['onboarding_done'] === true,
    shareRatings: p['share_ratings'] === true,
    ratingServers,
  };
}

function normalizeForMeSetup(raw: unknown): MusicForMeSetup | null {
  const s = asRec(raw);
  if (!s) {
    return null;
  }
  return {
    hasPicks: s['has_picks'] === true,
    hasListens: s['has_listens'] === true,
    listenbrainzConnected: s['listenbrainz_connected'] === true,
  };
}

const RATING_STATUSES: ReadonlySet<string> = new Set([
  'sent',
  'not_on_server',
  'no_account',
  'failed',
]);

function normalizeRatingStatus(raw: unknown): FavoriteRatingStatus | null {
  const r = asRec(raw);
  if (!r || typeof r['artist_name'] !== 'string' || typeof r['server_id'] !== 'string') {
    return null;
  }
  const status = r['status'];
  const rating = nonNegInt(r['rating']);
  if (typeof status !== 'string' || !RATING_STATUSES.has(status) || rating === null) {
    return null;
  }
  return {
    artistName: r['artist_name'],
    serverId: r['server_id'],
    status: status as FavoriteRatingStatus['status'],
    detail: typeof r['detail'] === 'string' ? r['detail'] : '',
    rating,
    updatedAt: typeof r['updated_at'] === 'string' ? r['updated_at'] : '',
  };
}

function normalizeArtistSuggestion(raw: unknown): ArtistSuggestion | null {
  const a = asRec(raw);
  if (!a || typeof a['name'] !== 'string' || a['name'].trim().length === 0) {
    return null;
  }
  return {
    name: a['name'].trim(),
    deezerId: typeof a['deezer_id'] === 'string' ? a['deezer_id'] : '',
    imageUrl: typeof a['image_url'] === 'string' ? a['image_url'] : '',
  };
}

export function createTrackseerrClient(
  options: CreateTrackseerrClientOptions,
): TrackseerrClient {
  const { config } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const keyModeUsers = new Map<string, number>();
  const discoverCache = new Map<string, { readonly value: unknown; readonly expiresAt: number }>();

  function discoverCacheGet<T>(key: string): T | undefined {
    const hit = discoverCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value as T;
    discoverCache.delete(key);
    return undefined;
  }

  function discoverCacheSet(key: string, value: unknown): void {
    discoverCache.set(key, { value, expiresAt: Date.now() + DISCOVER_CACHE_TTL_MS });
  }

  const trimmedUrl = config.trackseerrUrl.trim();
  const apiKey = config.trackseerrApiKey.trim();
  const internalSecret = config.trackseerrInternalSecret.trim();
  const isConfigured =
    trimmedUrl.length > 0 &&
    (apiKey.length > 0 || internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH);

  /** TrackSeerr identifies users by Plex id; users without one are treated as not linked. */
  function linkedPlexId(user: AuthUser): string | null {
    return user.plexUserId !== null && user.plexUserId.length > 0 ? user.plexUserId : null;
  }

  /** True when a user was supplied and has no Plex identity, so TrackSeerr holds no data for them. */
  function isUnlinked(user: AuthUser | undefined): boolean {
    return user !== undefined && linkedPlexId(user) === null;
  }

  function requireLinkedPlexId(user: AuthUser): string {
    const plexId = linkedPlexId(user);
    if (plexId === null) {
      throw new TrackseerrUnlinkedError();
    }
    return plexId;
  }

  function isKeyModeUser(user: AuthUser): boolean {
    if (apiKey.length === 0) return false;
    const plexId = linkedPlexId(user);
    if (plexId === null) return false;
    const expiry = keyModeUsers.get(plexId);
    if (expiry === undefined) return false;
    if (expiry <= Date.now()) {
      keyModeUsers.delete(plexId);
      return false;
    }
    return true;
  }

  function rememberKeyModeUser(user: AuthUser): void {
    const plexId = linkedPlexId(user);
    if (plexId === null) return;
    keyModeUsers.delete(plexId);
    while (keyModeUsers.size >= KEY_MODE_MAX_ENTRIES) {
      const oldest = keyModeUsers.keys().next();
      if (oldest.done) break;
      keyModeUsers.delete(oldest.value);
    }
    keyModeUsers.set(plexId, Date.now() + KEY_MODE_TTL_MS);
  }

  function buildAuthHeaders(
    user: AuthUser,
    method: string,
    url: URL,
    body?: string,
    mode?: 'signed' | 'key',
  ): Record<string, string> {
    const plexId = requireLinkedPlexId(user);
    const secretValid = internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH;
    const effectiveMode = mode ?? (isKeyModeUser(user) ? 'key' : 'signed');
    if (effectiveMode !== 'key' && secretValid) {
      return signTrackseerrAssertion({
        secret: internalSecret,
        method,
        target: url.pathname + url.search,
        userId: plexId,
        userName: user.username,
        body,
      });
    }
    return {
      'X-Api-Key': apiKey,
      'X-Api-User': plexId,
    };
  }

  function resolveValidatedUrl(
    pathname: string,
    searchParams?: Record<string, string>,
    searchParamsMulti?: SearchParamsMulti,
  ): URL {
    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      throw new Error(`Invalid TRACKSEERR_URL: ${baseValidation.reason ?? 'blocked'}`);
    }
    const base = baseValidation.url.toString().replace(/\/+$/, '');
    const target = new URL(`${base}${pathname}`);
    if (searchParams) {
      for (const [k, v] of Object.entries(searchParams)) {
        target.searchParams.set(k, v);
      }
    }
    if (searchParamsMulti) {
      for (const [k, v] of searchParamsMulti) {
        target.searchParams.append(k, v);
      }
    }
    const finalValidation = validateServiceUrl(target.toString());
    if (!finalValidation.ok || !finalValidation.url) {
      throw new Error(`Blocked TrackSeerr request URL: ${finalValidation.reason ?? 'blocked'}`);
    }
    return finalValidation.url;
  }

  async function requestRaw(
    user: AuthUser,
    pathname: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      readonly searchParams?: Record<string, string>;
      readonly searchParamsMulti?: SearchParamsMulti;
      readonly body?: unknown;
      /** Caller cancellation, combined with the request timeout. */
      readonly signal?: AbortSignal | undefined;
    } = {},
  ): Promise<Response> {
    const method = init.method ?? 'GET';
    const url = resolveValidatedUrl(pathname, init.searchParams, init.searchParamsMulti);
    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      serializedBody = JSON.stringify(init.body);
    }

    const send = (mode: 'signed' | 'key'): Promise<Response> => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...buildAuthHeaders(user, method, url, serializedBody, mode),
      };
      if (serializedBody !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      return fetchImpl(url.toString(), {
        method,
        headers,
        body: serializedBody,
        redirect: 'manual',
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS)])
          : AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
      });
    };

    const secretValid = internalSecret.length >= MIN_TRACKSEERR_SECRET_LENGTH;
    const firstMode: 'signed' | 'key' =
      !secretValid || isKeyModeUser(user) ? 'key' : 'signed';
    const response = await send(firstMode);
    if (!(await shouldRetryInKeyMode(user, response, firstMode))) {
      return response;
    }
    return send('key');
  }

  /** True (and the user is remembered) when a signed request got the admin-refusal 401. */
  async function shouldRetryInKeyMode(
    user: AuthUser,
    response: Response,
    sentMode: 'signed' | 'key',
  ): Promise<boolean> {
    if (sentMode !== 'signed' || response.status !== 401 || apiKey.length === 0) {
      return false;
    }
    const detail = await readErrorDetail(response.clone());
    if (detail !== TRACKSEERR_ADMIN_SIGNED_REFUSAL) {
      return false;
    }
    rememberKeyModeUser(user);
    options.logger?.info?.({ userId: user.id }, 'TrackSeerr admin account: using API key mode');
    return true;
  }

  async function readErrorDetail(response: Response): Promise<string> {
    let detail = `HTTP ${response.status}`;
    try {
      const errPayload = (await response.json()) as { detail?: string; error?: string };
      if (typeof errPayload.detail === 'string' && errPayload.detail.length > 0) {
        detail = errPayload.detail;
      } else if (typeof errPayload.error === 'string' && errPayload.error.length > 0) {
        detail = errPayload.error;
      }
    } catch {
      // Body was not JSON; the status-only detail ("HTTP <status>") is the logged root cause.
    }
    return detail;
  }

  /**
   * Admin-key request (no X-Api-User, no X-TS-* signing). Used ONLY by provisionPlexUser.
   */
  async function requestAsService(
    pathname: string,
    init: { readonly method: 'POST'; readonly body: unknown },
  ): Promise<Response> {
    if (apiKey.length === 0) {
      throw new TrackseerrProvisioningUnavailableError();
    }
    const url = resolveValidatedUrl(pathname);
    return fetchImpl(url.toString(), {
      method: init.method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify(init.body),
      redirect: 'manual',
      signal: AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
    });
  }

  async function provisionPlexUser(user: AuthUser): Promise<'created' | 'exists'> {
    const plexId = linkedPlexId(user);
    if (plexId === null || !PLEX_ID_RE.test(plexId)) {
      throw new TrackseerrHttpError(422, 'TrackSeerr provisioning failed: invalid Plex user id');
    }
    const base: Record<string, string> = {
      plex_id: plexId,
      username: user.username,
    };
    if (user.thumb && PLEX_THUMB_RE.test(user.thumb)) {
      base['thumb'] = user.thumb;
    }
    const withEmail = user.email ? { ...base, email: user.email } : null;

    let response = await requestAsService('/api/admin/users/plex', {
      method: 'POST',
      body: withEmail ?? base,
    });
    if (response.status === 422 && withEmail) {
      response = await requestAsService('/api/admin/users/plex', { method: 'POST', body: base });
    }
    if (response.status === 201) return 'created';
    if (response.status === 200) return 'exists';
    const detail = await readErrorDetail(response);
    throw new TrackseerrHttpError(response.status, `TrackSeerr provisioning failed: ${detail}`);
  }

  async function requestJson<T>(
    user: AuthUser,
    pathname: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      readonly searchParams?: Record<string, string>;
      readonly searchParamsMulti?: SearchParamsMulti;
      readonly body?: unknown;
      readonly signal?: AbortSignal | undefined;
    } = {},
  ): Promise<T> {
    const response = await requestRaw(user, pathname, init);

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      if (response.status === 401 && detail === TRACKSEERR_UNKNOWN_USER_DETAIL) {
        throw new TrackseerrAccountMissingError(401, `TrackSeerr API error: ${detail}`);
      }
      if (response.status === 401 || response.status === 403) {
        throw new TrackseerrAuthRequiredError(response.status, `TrackSeerr API error: ${detail}`);
      }
      throw new TrackseerrHttpError(response.status, `TrackSeerr API error: ${detail}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  async function discover(
    user: AuthUser,
    params: TrackseerrDiscoverParams,
  ): Promise<MusicDiscoverResponse> {
    const query = (params.query ?? '').trim();

    if (!isConfigured || isUnlinked(user)) {
      return {
        configured: false,
        feed: params.feed,
        query,
        items: [],
      };
    }

    let pathname: string;
    const searchParams: Record<string, string> = {};

    if (query.length > 0) {
      pathname = '/api/discovery/search';
      searchParams['q'] = query;
      searchParams['type'] = params.type ?? 'album';
    } else if (params.feed === 'new_releases') {
      pathname = '/api/discovery/new-releases';
    } else {
      pathname = '/api/discovery/trending';
    }

    const cacheKey = `discover:${user.id}:${pathname}:${searchParams['q'] ?? ''}:${searchParams['type'] ?? ''}`;
    const cached = discoverCacheGet<MusicDiscoverResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const payload = await requestJson<RawTrackseerrListResponse>(user, pathname, { searchParams });
    const rawItems = Array.isArray(payload.items) ? payload.items : [];

    const items: MusicDiscoveryItem[] = [];
    for (const raw of rawItems) {
      const normalized = normalizeDiscoveryItem(raw);
      if (normalized) {
        items.push(normalized);
      }
    }

    const result: MusicDiscoverResponse = {
      configured: true,
      feed: params.feed,
      query,
      items,
    };
    discoverCacheSet(cacheKey, result);
    return result;
  }

  function toUpstreamMusicRequest(input: CreateMusicRequest): Record<string, unknown> {
    return {
      item_type: input.itemType,
      title: input.title,
      artist: input.artist,
      album: input.album ?? (input.itemType === 'album' ? input.title : null),
      cover_url: input.coverUrl,
      release_date: input.releaseDate,
      foreign_id: input.foreignId,
    };
  }

  async function createBatchRequest(
    user: AuthUser,
    items: readonly CreateMusicRequest[],
  ): Promise<CreateMusicBatchResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const created = await requestJson<{ count?: number }>(user, '/api/requests/batch', {
      method: 'POST',
      body: { requests: items.map(toUpstreamMusicRequest) },
    });

    const count =
      typeof created?.count === 'number' && Number.isInteger(created.count) && created.count >= 0
        ? Math.min(created.count, items.length)
        : 0;
    return { ok: true, requested: count, skipped: items.length - count };
  }

  async function createRequest(
    user: AuthUser,
    input: CreateMusicRequest,
  ): Promise<CreateMusicRequestResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const created = await requestJson<{ id?: string; status?: string }>(user, '/api/requests', {
      method: 'POST',
      body: toUpstreamMusicRequest(input),
    });

    return {
      ok: true,
      requestId: typeof created.id === 'string' ? created.id : null,
      status: typeof created.status === 'string' ? created.status : 'pending',
    };
  }

  async function fetchCover(user: AuthUser, coverPath: string): Promise<BookCoverPayload | null> {
    if (!isConfigured || !isAllowedCoverPath(coverPath) || linkedPlexId(user) === null) {
      return null;
    }

    let targetUrl: URL;
    try {
      targetUrl = resolveValidatedUrl(coverPath);
    } catch (err) {
      options.logger?.debug?.(
        { errorName: err instanceof Error ? err.name : typeof err },
        'TrackSeerr cover path rejected by URL validation',
      );
      return null;
    }

    try {
      const sendCover = (mode: 'signed' | 'key'): Promise<Response> =>
        fetchImpl(targetUrl.toString(), {
          method: 'GET',
          headers: {
            Accept: 'image/*',
            ...buildAuthHeaders(user, 'GET', targetUrl, undefined, mode),
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
        });
      const coverMode: 'signed' | 'key' =
        internalSecret.length < MIN_TRACKSEERR_SECRET_LENGTH || isKeyModeUser(user)
          ? 'key'
          : 'signed';
      let response = await sendCover(coverMode);
      if (await shouldRetryInKeyMode(user, response, coverMode)) {
        response = await sendCover('key');
      }

      if (!response.ok) {
        return null;
      }

      const rawContentType = response.headers.get('content-type') ?? '';
      const contentType = (rawContentType.split(';')[0] ?? '').trim().toLowerCase();
      if (!contentType.startsWith('image/')) {
        return null;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_COVER_BYTES) {
        return null;
      }

      return {
        buffer: Buffer.from(arrayBuffer),
        contentType,
      };
    } catch (err) {
      options.logger?.debug?.(
        { errorName: err instanceof Error ? err.name : typeof err },
        'TrackSeerr cover fetch failed',
      );
      return null;
    }
  }

  async function getForMeRowPage(
    user: AuthUser,
    key: string,
    offset: number,
    limit: number,
  ): Promise<MusicForMeRowPage> {
    if (!isConfigured || isUnlinked(user)) {
      return { key, title: key, kind: 'albums', items: [], offset, hasMore: false };
    }

    const payload = await requestJson<RawTrackseerrRow>(
      user,
      `/api/discovery/for-me/rows/${encodeURIComponent(key)}`,
      { searchParams: { offset: String(offset), limit: String(limit) } },
    );

    const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
    const rawKind = typeof payload.kind === 'string' ? payload.kind.trim() : '';
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const items: MusicDiscoveryItem[] = [];
    for (const rawItem of rawItems) {
      const normalized = normalizeDiscoveryItem(rawItem);
      if (normalized) {
        items.push(normalized);
      }
    }

    return {
      key,
      title: rawTitle.length > 0 ? rawTitle : key,
      kind: rawKind.length > 0 ? rawKind : 'albums',
      items,
      offset,
      hasMore: rawItems.length === limit,
    };
  }

  async function discoverForMe(user: AuthUser): Promise<MusicForMeResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return {
        configured: false,
        rows: [],
        setup: null,
      };
    }

    const cacheKey = `forMe:${user.id}`;
    const cached = discoverCacheGet<MusicForMeResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const payload = await requestJson<RawTrackseerrForMeResponse | RawTrackseerrRow[]>(
      user,
      '/api/discovery/for-me',
    );
    const rawRows = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.rows)
        ? payload.rows
        : [];

    const rows: MusicDiscoveryRow[] = [];
    for (const rawRow of rawRows) {
      const key = typeof rawRow.key === 'string' ? rawRow.key.trim() : '';
      const title = typeof rawRow.title === 'string' ? rawRow.title.trim() : '';
      const kind = typeof rawRow.kind === 'string' && rawRow.kind.trim().length > 0
        ? rawRow.kind.trim()
        : 'albums';

      if (key.length === 0 || title.length === 0) {
        continue;
      }

      const rawItems = Array.isArray(rawRow.items) ? rawRow.items : [];
      const items: MusicDiscoveryItem[] = [];
      for (const rawItem of rawItems) {
        const normalized = normalizeDiscoveryItem(rawItem);
        if (normalized) {
          items.push(normalized);
        }
      }

      if (items.length === 0) {
        continue;
      }

      rows.push({
        key,
        title,
        kind,
        items,
      });
    }

    const result: MusicForMeResponse = {
      configured: true,
      rows,
      setup: Array.isArray(payload) ? null : normalizeForMeSetup(payload.setup),
    };
    discoverCacheSet(cacheKey, result);
    return result;
  }

  async function getDetail(
    user: AuthUser,
    kind: 'album' | 'artist',
    id: string,
  ): Promise<MusicDetailResponse | null> {
    if (!isConfigured || isUnlinked(user)) {
      return null;
    }

    const trimmedId = id.trim();
    if (
      trimmedId.length === 0 ||
      trimmedId.length > 200 ||
      trimmedId.includes('..') ||
      trimmedId.includes('/') ||
      trimmedId.includes('\\')
    ) {
      return null;
    }

    const response = await requestRaw(
      user,
      `/api/discovery/${kind}/${encodeURIComponent(trimmedId)}`,
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`TrackSeerr API error: HTTP ${response.status}`);
    }

    const payload = (await response.json()) as RawTrackseerrDetailResponse;
    const resolvedId =
      payload.id !== undefined && payload.id !== null
        ? String(payload.id).trim() || trimmedId
        : trimmedId;
    const title =
      normalizeOptionalString(payload.title) ?? normalizeOptionalString(payload.name) ?? resolvedId;

    const rawTracks =
      kind === 'album'
        ? Array.isArray(payload.tracks)
          ? payload.tracks
          : []
        : Array.isArray(payload.top_tracks)
          ? payload.top_tracks
          : Array.isArray(payload.tracks)
            ? payload.tracks
            : [];

    const tracks: MusicDetailTrack[] = [];
    for (const rawTrack of rawTracks) {
      const normalized = normalizeDetailTrack(rawTrack);
      if (normalized) {
        tracks.push(normalized);
      }
    }

    const artistDiscoveryId =
      normalizeOptionalString(payload.artist_discovery_id) ??
      normalizeOptionalString(payload.artist_id);

    const albums: MusicDiscoveryItem[] = [];
    if (kind === 'artist') {
      const seenAlbumIds = new Set<string>();
      for (const group of [payload.albums, payload.singles_eps, payload.compilations]) {
        if (!Array.isArray(group)) continue;
        for (const rawAlbum of group) {
          const normalized = normalizeDiscoveryItem(rawAlbum);
          if (normalized && !seenAlbumIds.has(normalized.id)) {
            seenAlbumIds.add(normalized.id);
            albums.push(normalized);
          }
        }
      }
    }

    return {
      kind,
      id: resolvedId,
      title,
      artist: normalizeOptionalString(payload.artist),
      coverUrl: normalizeTrackseerrCoverUrl(payload.cover_url),
      releaseDate: normalizeOptionalString(payload.release_date),
      status: typeof payload.status === 'string' ? payload.status : null,
      artistDiscoveryId,
      tracks,
      albums,
    };
  }

  async function getArtistProfile(
    user: AuthUser,
    target: MusicArtistProfileTarget,
  ): Promise<MusicArtistProfile | null> {
    if (!isConfigured || isUnlinked(user)) {
      return null;
    }

    const isDiscovery = 'discoveryId' in target;
    const trimmedId = (isDiscovery ? target.discoveryId : target.libraryArtistId).trim();
    if (
      trimmedId.length === 0 ||
      trimmedId.length > 200 ||
      trimmedId.includes('..') ||
      trimmedId.includes('/') ||
      trimmedId.includes('\\')
    ) {
      return null;
    }

    const response = await requestRaw(user, '/api/discovery/artist-profile', {
      searchParams: isDiscovery ? { discovery_id: trimmedId } : { library_artist_id: trimmedId },
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`TrackSeerr API error: HTTP ${response.status}`);
    }

    return normalizeArtistProfile(await response.json());
  }

  async function listRequests(
    user: AuthUser,
    params: {
      readonly allUsers?: boolean;
      readonly page?: number;
      readonly pageSize?: number;
    } = {},
  ): Promise<MusicRequestsListResponse> {
    const adminTrackseerrUrl = user.role === 'admin' && trimmedUrl.length > 0 ? trimmedUrl : null;

    if (!isConfigured) {
      return {
        configured: false,
        scope: 'mine',
        requests: [],
        total: null,
        hasMore: false,
        trackseerrUrl: adminTrackseerrUrl,
      };
    }

    if (linkedPlexId(user) === null) {
      return {
        configured: true,
        scope: 'mine',
        requests: [],
        total: null,
        hasMore: false,
        trackseerrUrl: adminTrackseerrUrl,
      };
    }

    const paged = params.page !== undefined || params.pageSize !== undefined;
    const page = Math.max(Math.floor(params.page ?? 1), 1);
    const pageSize = Math.min(Math.max(Math.floor(params.pageSize ?? 20), 1), 100);
    const searchParams: Record<string, string> | undefined = paged
      ? { page: String(page), page_size: String(pageSize) }
      : undefined;

    const payload = await requestJson<
      | {
          readonly requests?: RawTrackseerrRequest[];
          readonly total?: number;
        }
      | RawTrackseerrRequest[]
    >(user, '/api/requests', searchParams ? { searchParams } : {});

    const rawRequests = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.requests)
        ? payload.requests
        : [];

    const requests: MusicRequestRecord[] = [];
    for (const raw of rawRequests) {
      const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      if (id.length === 0 || title.length === 0) {
        continue;
      }

      const rawUserId =
        raw.user_id !== undefined && raw.user_id !== null ? String(raw.user_id).trim() : null;
      const userId = rawUserId && rawUserId.length > 0 ? rawUserId : null;

      if (params.allUsers !== true && userId !== user.plexUserId) {
        continue;
      }

      requests.push({
        id,
        userId,
        itemType: normalizeItemType(raw.item_type),
        title,
        artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
        album: normalizeOptionalString(raw.album),
        coverUrl: normalizeTrackseerrCoverUrl(raw.cover_url),
        status: typeof raw.status === 'string' && raw.status.length > 0 ? raw.status : 'pending',
        currentQuality: normalizeOptionalString(raw.current_quality),
        statusMessage: normalizeOptionalString(raw.status_message),
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
        group: normalizeRequestGroup(raw),
      });
    }

    let total: number | null = null;
    let hasMore = false;
    if (paged) {
      const rawTotal = Array.isArray(payload) ? undefined : payload.total;
      if (typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal >= 0) {
        total = Math.floor(rawTotal);
        hasMore = page * pageSize < total;
      } else {
        hasMore = rawRequests.length === pageSize;
      }
    }

    return {
      configured: true,
      scope: 'mine',
      requests,
      total,
      hasMore,
      trackseerrUrl: adminTrackseerrUrl,
    };
  }

  const DELETE_LOOKUP_PAGE_SIZE = 200;
  const DELETE_LOOKUP_MAX_PAGES = 50;

  async function deleteRequest(user: AuthUser, requestId: string): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    if (!REQUEST_ID_RE.test(requestId)) {
      throw new Error('Invalid request ID');
    }

    // TrackSeerr has no GET /api/requests/{id}; page through the caller's list (bounded).
    let target: RawTrackseerrRequest | undefined;
    for (let page = 1; page <= DELETE_LOOKUP_MAX_PAGES && !target; page += 1) {
      const payload = await requestJson<
        | { readonly requests?: RawTrackseerrRequest[]; readonly total?: number }
        | RawTrackseerrRequest[]
      >(user, '/api/requests', {
        searchParams: { page: String(page), page_size: String(DELETE_LOOKUP_PAGE_SIZE) },
      });
      const rawRequests = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.requests)
          ? payload.requests
          : [];
      target = rawRequests.find(
        (r) => r.id !== undefined && r.id !== null && String(r.id).trim() === requestId,
      );
      const total = !Array.isArray(payload) && typeof payload.total === 'number' ? payload.total : null;
      const exhausted =
        rawRequests.length < DELETE_LOOKUP_PAGE_SIZE ||
        (total !== null && page * DELETE_LOOKUP_PAGE_SIZE >= total);
      if (exhausted) {
        break;
      }
    }
    const ownerId =
      target && target.user_id !== undefined && target.user_id !== null
        ? String(target.user_id).trim()
        : null;
    if (!target || ownerId === null || ownerId !== linkedPlexId(user)) {
      throw new TrackseerrForbiddenError('Not allowed to remove this request');
    }

    await requestJson<unknown>(user, `/api/requests/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    });

    return { ok: true };
  }

  async function fetchRawPlaylists(user: AuthUser): Promise<RawTrackseerrPlaylist[]> {
    const payload = await requestJson<
      RawTrackseerrPlaylist[] | { readonly playlists?: RawTrackseerrPlaylist[] }
    >(user, '/api/playlists');
    return Array.isArray(payload)
      ? payload
      : Array.isArray(payload.playlists)
        ? payload.playlists
        : [];
  }

  async function listPlaylists(user: AuthUser): Promise<MusicPlaylistsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return {
        configured: false,
        playlists: [],
        trackseerrUrl: null,
      };
    }

    const rawPlaylists = await fetchRawPlaylists(user);
    const playlists: MusicPlaylist[] = [];

    for (const raw of rawPlaylists) {
      const normalized = normalizePlaylist(raw, options.logger);
      if (normalized) {
        playlists.push(normalized);
      }
    }

    return {
      configured: true,
      playlists,
      trackseerrUrl: trimmedUrl || null,
    };
  }

  // --- Tailored mixes (per-user, scoped upstream by X-Api-User) ---

  function mixNum(val: unknown, fallback: number): number {
    return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  }

  function normalizeMix(raw: Record<string, unknown>): MusicMix | null {
    const id = raw['id'];
    const idStr = typeof id === 'string' || typeof id === 'number' ? String(id) : '';
    const mixType = MusicMixTypeSchema.safeParse(raw['mix_type']);
    if (idStr.length === 0 || !mixType.success) {
      return null;
    }
    const genres = Array.isArray(raw['excluded_genres'])
      ? raw['excluded_genres'].filter((g): g is string => typeof g === 'string')
      : [];
    return {
      id: idStr,
      mixType: mixType.data,
      name: typeof raw['name'] === 'string' ? raw['name'] : '',
      seedArtist: asStr(raw['seed_artist']),
      trackCount: Math.trunc(mixNum(raw['track_count'], 30)),
      discoveryRatio: mixNum(raw['discovery_ratio'], 0.7),
      seedWindowDays: Math.trunc(mixNum(raw['seed_window_days'], 14)),
      excludedGenres: genres,
      autoAcquireMissing: raw['auto_acquire_missing'] === true,
      maxWeeklyAcquisitions: Math.trunc(mixNum(raw['max_weekly_acquisitions'], 0)),
      enabled: raw['enabled'] !== false,
      lastGeneratedAt: asStr(raw['last_generated_at']),
    };
  }

  function normalizeMixTrack(raw: Record<string, unknown>): MusicMixTrack {
    return {
      artist: typeof raw['artist'] === 'string' ? raw['artist'] : '',
      title: typeof raw['title'] === 'string' ? raw['title'] : '',
      album: asStr(raw['album']),
      origin: typeof raw['origin'] === 'string' ? raw['origin'] : '',
      status: asStr(raw['status']),
    };
  }

  function normalizeMixTracks(raw: unknown): MusicMixTrack[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
      .map(normalizeMixTrack);
  }

  function normalizeMixResult(raw: Record<string, unknown>, mixId: string): MusicMixResult {
    const quota = raw['quota_remaining'];
    return {
      mixId: raw['mix_id'] !== undefined && raw['mix_id'] !== null ? String(raw['mix_id']) : mixId,
      generatedAt: asStr(raw['generated_at']),
      total: Math.trunc(mixNum(raw['total'], 0)),
      available: Math.trunc(mixNum(raw['available'], 0)),
      missing: Math.trunc(mixNum(raw['missing'], 0)),
      acquisitionsQueued: Math.trunc(mixNum(raw['acquisitions_queued'], 0)),
      quotaRemaining: typeof quota === 'number' && Number.isFinite(quota) ? Math.trunc(quota) : null,
      synced: raw['synced'] === true,
      syncError: asStr(raw['sync_error']),
      tracks: normalizeMixTracks(raw['tracks']),
    };
  }

  /** Explicit allow-list: never forwards user_id / quality_profile_id. */
  function buildMixBody(
    input: CreateMusicMixRequest | UpdateMusicMixRequest,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    if (input.mixType !== undefined) body['mix_type'] = input.mixType;
    if (input.name !== undefined) body['name'] = input.name;
    if (input.seedArtist !== undefined) body['seed_artist'] = input.seedArtist;
    if (input.trackCount !== undefined) body['track_count'] = input.trackCount;
    if (input.discoveryRatio !== undefined) body['discovery_ratio'] = input.discoveryRatio;
    if (input.seedWindowDays !== undefined) body['seed_window_days'] = input.seedWindowDays;
    if (input.excludedGenres !== undefined) body['excluded_genres'] = input.excludedGenres;
    if (input.autoAcquireMissing !== undefined) {
      body['auto_acquire_missing'] = input.autoAcquireMissing;
    }
    if (input.maxWeeklyAcquisitions !== undefined) {
      body['max_weekly_acquisitions'] = input.maxWeeklyAcquisitions;
    }
    if (input.enabled !== undefined) body['enabled'] = input.enabled;
    return body;
  }

  function mixPath(id: string, suffix = ''): string {
    return `/api/mixes/${encodeURIComponent(id)}${suffix}`;
  }

  function requireMix(raw: Record<string, unknown>): MusicMix {
    const mix = normalizeMix(raw);
    if (!mix) {
      throw new Error('TrackSeerr returned an invalid mix');
    }
    return mix;
  }

  async function listMixes(user: AuthUser): Promise<MusicMixesResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, mixes: [], maxMixes: MUSIC_MIX_MAX_COUNT };
    }
    const payload = await requestJson<Record<string, unknown>[] | undefined>(
      resolveUser(user),
      '/api/mixes',
    );
    const mixes: MusicMix[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const mix = typeof raw === 'object' && raw !== null ? normalizeMix(raw) : null;
      if (mix) {
        mixes.push(mix);
      }
    }
    return { configured: true, mixes, maxMixes: MUSIC_MIX_MAX_COUNT };
  }

  async function createMix(user: AuthUser, input: CreateMusicMixRequest): Promise<MusicMix> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await requestJson<Record<string, unknown>>(resolveUser(user), '/api/mixes', {
      method: 'POST',
      body: buildMixBody(input),
    });
    return requireMix(created);
  }

  async function updateMix(
    user: AuthUser,
    id: string,
    input: UpdateMusicMixRequest,
  ): Promise<MusicMix> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const updated = await requestJson<Record<string, unknown>>(resolveUser(user), mixPath(id), {
      method: 'PUT',
      body: buildMixBody(input),
    });
    return requireMix(updated);
  }

  async function deleteMix(user: AuthUser, id: string): Promise<void> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await requestJson<unknown>(resolveUser(user), mixPath(id), { method: 'DELETE' });
  }

  async function previewMix(user: AuthUser, id: string): Promise<MusicMixPreviewResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const payload = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      mixPath(id, '/preview'),
      { method: 'POST' },
    );
    return { tracks: normalizeMixTracks(payload?.['tracks']) };
  }

  async function generateMix(user: AuthUser, id: string): Promise<MusicMixGenerateResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await requestJson<unknown>(resolveUser(user), mixPath(id, '/generate'), { method: 'POST' });
    return { status: 'queued' };
  }

  async function getMixResult(user: AuthUser, id: string): Promise<MusicMixResultResponse> {
    if (isConfigured && isUnlinked(user)) {
      return { result: null };
    }
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    try {
      const raw = await requestJson<Record<string, unknown>>(
        resolveUser(user),
        mixPath(id, '/result'),
      );
      return { result: normalizeMixResult(raw ?? {}, id) };
    } catch (err) {
      if (err instanceof TrackseerrHttpError && err.status === 404) {
        return { result: null };
      }
      throw err;
    }
  }

  async function getPlaylistTracks(
    user: AuthUser,
    playlistId: string,
  ): Promise<MusicPlaylistTracksResponse> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!isConfigured || isUnlinked(user)) {
      return {
        playlistId,
        tracks: [],
        total: null,
        missing: null,
        synced: null,
      };
    }

    try {
      const payload = await requestJson<
        RawTrackseerrPlaylistTrack[] | RawTrackseerrPlaylistTracksEnvelope
      >(user, `/api/playlists/${encodeURIComponent(playlistId)}/tracks`);

      const envelope: RawTrackseerrPlaylistTracksEnvelope = Array.isArray(payload) ? {} : payload;
      const rawTracks = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.tracks)
          ? payload.tracks
          : [];

      const tracks: MusicPlaylistTrack[] = [];
      for (const raw of rawTracks) {
        const title = typeof raw.title === 'string' ? raw.title.trim() : '';
        if (title.length === 0) {
          continue;
        }
        tracks.push(toPlaylistTrack(raw, title));
      }

      if (tracks.length > 0) {
        return {
          playlistId,
          tracks,
          total: optionalCount(envelope.total),
          missing: optionalCount(envelope.missing),
          synced: typeof envelope.synced === 'boolean' ? envelope.synced : null,
        };
      }
    } catch (err) {
      // Fall back to tracks_json from GET /api/playlists
      const fields = {
        playlistId,
        err: err instanceof Error ? err.message : 'Unknown error',
      };
      if (options.logger?.warn) {
        options.logger.warn(fields, 'TrackSeerr playlist tracks fetch failed, using stored snapshot');
      } else {
        console.warn(
          JSON.stringify({
            level: 'warn',
            msg: 'TrackSeerr playlist tracks fetch failed, using stored snapshot',
            ...fields,
          }),
        );
      }
    }

    const rawPlaylists = await fetchRawPlaylists(user);
    const matching = rawPlaylists.find(
      (p) => p.id !== undefined && p.id !== null && String(p.id).trim() === playlistId,
    );
    const fallbackTracks = matching ? parseTracksJson(matching.tracks_json, options.logger) : [];

    return {
      playlistId,
      tracks: fallbackTracks,
      total: null,
      missing: null,
      synced: null,
    };
  }

  function asNonNegativeInt(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : 0;
  }

  async function listPlexPlaylists(user: AuthUser): Promise<PlexPlaylistsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, playlists: [] };
    }
    // Own playlists only: never send the admin-only `user` or `include_ignored` params.
    let payload: unknown;
    try {
      payload = await requestJson<unknown>(user, '/api/plex-playlists');
    } catch (err) {
      if (err instanceof TrackseerrHttpError && err.status === 503) {
        return { configured: false, playlists: [] };
      }
      throw err;
    }
    const rows = Array.isArray(payload) ? payload : [];
    const playlists: PlexPlaylistSummary[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) {
        continue;
      }
      const raw = row as Record<string, unknown>;
      const ratingKey = raw.rating_key === undefined || raw.rating_key === null ? '' : String(raw.rating_key).trim();
      if (!PLEX_RATING_KEY_RE.test(ratingKey)) {
        continue;
      }
      playlists.push({
        ratingKey,
        title: typeof raw.title === 'string' ? raw.title.trim() : '',
        kind: typeof raw.kind === 'string' ? raw.kind : 'regular',
        trackCount: asNonNegativeInt(raw.track_count),
        durationMs: asNonNegativeInt(raw.duration_ms),
        // Only TrackSeerr-relative paths we can proxy; raw Plex URLs carry tokens.
        thumbUrl: normalizeTrackseerrCoverUrl(
          typeof raw.thumb_url === 'string' && raw.thumb_url.startsWith('/') ? raw.thumb_url : null,
        ),
        updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
      });
    }
    return { configured: true, playlists };
  }

  async function getPlexPlaylistItems(
    user: AuthUser,
    ratingKey: string,
  ): Promise<PlexPlaylistItemsResponse> {
    if (!PLEX_RATING_KEY_RE.test(ratingKey)) {
      throw new Error('Invalid playlist key');
    }
    if (!isConfigured || isUnlinked(user)) {
      return { items: [] };
    }
    const payload = await requestJson<unknown>(
      user,
      `/api/plex-playlists/${encodeURIComponent(ratingKey)}/items`,
    );
    const rows = Array.isArray(payload) ? payload : [];
    const items: PlexPlaylistItem[] = [];
    for (const row of rows) {
      if (items.length >= PLEX_PLAYLIST_ITEM_CAP) {
        break;
      }
      if (typeof row !== 'object' || row === null) {
        continue;
      }
      const raw = row as Record<string, unknown>;
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      if (title.length === 0) {
        continue;
      }
      items.push({
        id:
          raw.playlist_item_id !== undefined && raw.playlist_item_id !== null
            ? String(raw.playlist_item_id)
            : String(items.length),
        title,
        artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
        album: typeof raw.album === 'string' ? raw.album.trim() : '',
        durationMs: asNonNegativeInt(raw.duration_ms),
      });
    }
    return { items };
  }

  async function getAccountSummary(user: AuthUser): Promise<MusicAccountResponse> {
    if (!isConfigured || linkedPlexId(user) === null) {
      return {
        configured: false,
        trackseerrUrl: null,
        username: user.username,
        plexUserId: user.plexUserId,
        accountApiAvailable: false,
        totalRequests: 0,
        availableRequests: 0,
        pendingRequests: 0,
        playlistCount: 0,
      };
    }

    const [requestsResult, playlistsResult, accountProbeResult] = await Promise.allSettled([
      listRequests(user),
      listPlaylists(user),
      requestRaw(user, '/api/account'),
    ]);

    const requests =
      requestsResult.status === 'fulfilled' ? requestsResult.value.requests : [];
    const playlists =
      playlistsResult.status === 'fulfilled' ? playlistsResult.value.playlists : [];

    let accountApiAvailable = false;
    if (accountProbeResult.status === 'fulfilled') {
      const status = accountProbeResult.value.status;
      if (status !== 401 && status !== 403 && status !== 404 && accountProbeResult.value.ok) {
        accountApiAvailable = true;
      }
    }

    const totalRequests = requests.length;
    const availableRequests = requests.filter((r) => r.status === 'available').length;
    const pendingRequests = requests.filter(
      (r) =>
        r.status === 'pending' ||
        r.status === 'approved' ||
        r.status === 'downloading' ||
        r.status === 'processing' ||
        r.status === 'requested',
    ).length;

    return {
      configured: true,
      trackseerrUrl: trimmedUrl || null,
      username: user.username,
      plexUserId: user.plexUserId,
      accountApiAvailable,
      totalRequests,
      availableRequests,
      pendingRequests,
      playlistCount: playlists.length,
    };
  }

  async function searchUnified(
    user: AuthUser,
    query: string,
  ): Promise<MusicUnifiedSearchResponse> {
    const trimmedQuery = query.trim();
    if (!isConfigured || isUnlinked(user) || trimmedQuery.length === 0) {
      return {
        configured: isConfigured,
        query: trimmedQuery,
        artists: [],
        albums: [],
        tracks: [],
      };
    }

    const [artistsRes, albumsRes, tracksRes] = await Promise.allSettled([
      requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'artist' },
      }),
      requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'album' },
      }),
      requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'track' },
      }),
    ]);

    function extractItems(
      result: PromiseSettledResult<RawTrackseerrListResponse>,
    ): MusicDiscoveryItem[] {
      if (result.status !== 'fulfilled') {
        return [];
      }
      const rawItems = Array.isArray(result.value.items) ? result.value.items : [];
      const items: MusicDiscoveryItem[] = [];
      for (const raw of rawItems) {
        const normalized = normalizeDiscoveryItem(raw);
        if (normalized) {
          items.push(normalized);
        }
      }
      return items;
    }

    return {
      configured: true,
      query: trimmedQuery,
      artists: extractItems(artistsRes),
      albums: extractItems(albumsRes),
      tracks: extractItems(tracksRes),
    };
  }

  async function getLayout(user: AuthUser): Promise<MusicLayoutResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return {
        configured: false,
        rows: [],
      };
    }

    const payload = await requestJson<
      RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[]
    >(user, '/api/discovery/for-me/layout');

    return {
      configured: true,
      rows: normalizeLayoutRows(payload),
    };
  }

  async function updateLayout(
    user: AuthUser,
    input: UpdateMusicLayoutRequest,
  ): Promise<MusicLayoutResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const payload = await requestJson<
      RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[]
    >(user, '/api/discovery/for-me/layout', {
      method: 'PUT',
      body: { rows: input.rows },
    });

    return {
      configured: true,
      rows: normalizeLayoutRows(payload),
    };
  }

  async function refreshForMe(user: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await requestJson<unknown>(user, '/api/discovery/for-me/refresh', {
      method: 'POST',
    });

    return { ok: true };
  }

  async function createPlaylist(
    user: AuthUser,
    input: CreateMusicPlaylistRequest,
  ): Promise<MusicPlaylist> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const payload = await requestJson<
      RawTrackseerrPlaylist | { readonly playlist?: RawTrackseerrPlaylist }
    >(user, '/api/playlists', {
      method: 'POST',
      body: {
        url_or_id: input.urlOrId,
        ...(input.service ? { service: input.service } : {}),
      },
    });

    const raw =
      'playlist' in payload && payload.playlist ? payload.playlist : (payload as RawTrackseerrPlaylist);
    const normalized = normalizePlaylist(raw, options.logger);
    if (!normalized) {
      throw new Error('Invalid playlist response from TrackSeerr');
    }
    return normalized;
  }

  async function setPlaylistEnabled(
    user: AuthUser,
    playlistId: string,
    enabled: boolean,
  ): Promise<{ readonly ok: true; readonly enabled: boolean }> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await requestJson<unknown>(
      user,
      `/api/playlists/${encodeURIComponent(playlistId)}/enabled`,
      {
        method: 'PUT',
        body: { enabled },
      },
    );

    return { ok: true, enabled };
  }

  async function deletePlaylist(
    user: AuthUser,
    playlistId: string,
  ): Promise<{ readonly ok: true }> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await requestJson<unknown>(
      user,
      `/api/playlists/${encodeURIComponent(playlistId)}`,
      {
        method: 'DELETE',
      },
    );

    return { ok: true };
  }

  const ANONYMOUS_USER: AuthUser = {
    id: 0,
    plexUserId: '0',
    authProvider: 'plex',
    subject: null,
    username: 'anonymous',
    email: null,
    thumb: null,
    role: 'user',
  };
  const SAFE_PATH_ID_RE = /^[a-zA-Z0-9_.:-]{1,160}$/;

  function resolveUser(user?: AuthUser): AuthUser {
    return user ?? ANONYMOUS_USER;
  }

  function assertSafePathId(id: string, label: string): string {
    const trimmed = id.trim();
    if (!SAFE_PATH_ID_RE.test(trimmed)) {
      throw new Error(`Invalid ${label}`);
    }
    return trimmed;
  }

  function asStr(val: unknown): string | null {
    return typeof val === 'string' && val.length > 0 ? val : null;
  }

  function asNum(val: unknown): number | null {
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
  }

  function normalizeScrobbleConfig(raw: Record<string, unknown> | null | undefined): TrackseerrScrobbleConfig {
    return {
      scrobblingEnabled: raw?.['scrobbling_enabled'] === true || raw?.['scrobblingEnabled'] === true,
      lastfmConnected: raw?.['lastfm_connected'] === true || raw?.['lastfmConnected'] === true,
      lastfmUsername: asStr(raw?.['lastfm_username'] ?? raw?.['lastfmUsername']),
      listenbrainzConnected:
        raw?.['listenbrainz_connected'] === true || raw?.['listenbrainzConnected'] === true,
      listenbrainzUsername: asStr(raw?.['listenbrainz_username'] ?? raw?.['listenbrainzUsername']),
    };
  }

  function normalizeConcertLocation(
    raw: Record<string, unknown> | null | undefined,
  ): TrackseerrConcertLocation {
    return {
      city: asStr(raw?.['city']),
      region: asStr(raw?.['region']),
      countryCode: asStr(raw?.['country_code'] ?? raw?.['countryCode']),
      latitude: asNum(raw?.['latitude']),
      longitude: asNum(raw?.['longitude']),
      radiusKm: asNum(raw?.['radius_km'] ?? raw?.['radiusKm']),
      label: asStr(raw?.['label']),
    };
  }

  function normalizeInboxItem(raw: Record<string, unknown>): TrackseerrNotificationInboxItem {
    return {
      id: String(raw['id'] ?? ''),
      event: String(raw['event'] ?? ''),
      title: String(raw['title'] ?? ''),
      message: String(raw['message'] ?? ''),
      link: asStr(raw['link']),
      createdAt: String(raw['created_at'] ?? raw['createdAt'] ?? ''),
      readAt: asStr(raw['read_at'] ?? raw['readAt']),
    };
  }

  function normalizeNotificationPref(raw: Record<string, unknown>): TrackseerrNotificationPrefItem {
    return {
      event: String(raw['event'] ?? ''),
      inApp: Boolean(raw['in_app'] ?? raw['inApp']),
      external: Boolean(raw['external']),
    };
  }

  function normalizeNotificationChannel(
    raw: Record<string, unknown>,
  ): TrackseerrNotificationChannelItem {
    const rawEvents = raw['events'];
    const events = Array.isArray(rawEvents)
      ? rawEvents.filter((item): item is string => typeof item === 'string')
      : [];
    return {
      id: String(raw['id'] ?? ''),
      name: String(raw['name'] ?? ''),
      type: String(raw['type'] ?? ''),
      enabled: Boolean(raw['enabled']),
      events,
    };
  }

  function normalizeConcertShow(raw: Record<string, unknown>): TrackseerrConcertShow {
    return {
      id: String(raw['id'] ?? ''),
      name: String(raw['name'] ?? ''),
      artistName: asStr(raw['artist_name'] ?? raw['artistName']),
      localDate: asStr(raw['local_date'] ?? raw['localDate']),
      startsAt: asStr(raw['starts_at'] ?? raw['startsAt']),
      venueName: asStr(raw['venue_name'] ?? raw['venueName']),
      city: asStr(raw['city']),
      region: asStr(raw['region']),
      countryCode: asStr(raw['country_code'] ?? raw['countryCode']),
      distanceKm: asNum(raw['distance_km'] ?? raw['distanceKm']),
      ticketUrl: asStr(raw['ticket_url'] ?? raw['ticketUrl']),
      imageUrl: asStr(raw['image_url'] ?? raw['imageUrl']),
      saved: Boolean(raw['saved']),
    };
  }

  function normalizeIssueItem(raw: Record<string, unknown>): TrackseerrIssueItem {
    return {
      id: String(raw['id'] ?? ''),
      issueType: String(raw['issue_type'] ?? raw['issueType'] ?? 'other'),
      status: String(raw['status'] ?? 'open'),
      title: String(raw['media_title'] ?? raw['title'] ?? ''),
      message: String(raw['problem_details'] ?? raw['message'] ?? ''),
      artistName: asStr(raw['artist'] ?? raw['artist_name'] ?? raw['artistName']),
      albumTitle: asStr(raw['album_title'] ?? raw['albumTitle']),
      createdAt: String(raw['created_at'] ?? raw['createdAt'] ?? ''),
      updatedAt: asStr(raw['updated_at'] ?? raw['updatedAt']),
      commentCount: asNum(raw['comment_count']) ?? 0,
      unread: raw['unread'] === true,
      lastActivityAt: asStr(raw['last_activity_at']),
    };
  }

  async function getScrobbleConfig(
    user?: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<TrackseerrScrobbleConfig | null> {
    if (!isConfigured || isUnlinked(user)) {
      return null;
    }
    const payload = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      '/api/scrobbles/config',
      { signal: opts?.signal },
    );
    return normalizeScrobbleConfig(payload);
  }

  async function listListens(
    user: AuthUser,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<TrackseerrListensResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [], hasMore: false };
    }
    const limit = Math.min(50, Math.max(1, Math.floor(page.limit)));
    const offset = Math.max(0, Math.floor(page.offset));
    // Never forward a user_id: the upstream scopes to the calling user (X-Api-User).
    const payload = await requestJson<unknown>(resolveUser(user), '/api/scrobbles/listens', {
      searchParams: { limit: String(limit + 1), offset: String(offset) },
    });
    const rows = Array.isArray(payload) ? payload : [];
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const items = rows
      .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
      .slice(0, limit)
      .map((r) => ({
        id: String(r['id'] ?? ''),
        artist: str(r['artist']),
        title: str(r['title']),
        album: typeof r['album'] === 'string' && r['album'].length > 0 ? r['album'] : null,
        playedAt: str(r['played_at']),
        source: str(r['source']),
        lastfmStatus: str(r['lastfm_status']),
        listenbrainzStatus: str(r['listenbrainz_status']),
      }));
    return { configured: true, items, hasMore: rows.length > limit };
  }

  async function updateScrobbleConfig(
    patch: TrackseerrScrobbleConfigUpdate,
    user?: AuthUser,
  ): Promise<TrackseerrScrobbleConfig> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {};
    if (patch.scrobblingEnabled !== undefined) {
      body['scrobbling_enabled'] = patch.scrobblingEnabled;
    }
    if (patch.listenbrainzToken !== undefined) {
      body['listenbrainz_token'] = patch.listenbrainzToken;
    }
    if (patch.unlinkLastfm !== undefined) {
      body['unlink_lastfm'] = patch.unlinkLastfm;
    }

    const payload = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      '/api/scrobbles/config',
      {
        method: 'PUT',
        body,
      },
    );
    return normalizeScrobbleConfig(payload);
  }

  async function getAccount(
    user: AuthUser,
  ): Promise<{ readonly quota: TrackseerrQuota | null; readonly autoApprove: TrackseerrAutoApprove | null }> {
    if (!isConfigured || linkedPlexId(user) === null) {
      return { quota: null, autoApprove: null };
    }
    const payload = asRec(await requestJson<unknown>(user, '/api/account'));
    return {
      quota: normalizeQuota(payload?.['quotas']),
      autoApprove: normalizeAutoApprove(payload?.['auto_approve']),
    };
  }

  async function provisionMissingAccount(user: AuthUser, plexId: string): Promise<AccountLinkResult> {
    try {
      const outcome = await provisionPlexUser(user);
      await getAccount(user);
      return {
        service: 'trackseerr',
        status: outcome === 'created' ? 'created' : 'linked',
        identity: trackseerrIdentity(user, plexId),
      };
    } catch (error) {
      if (error instanceof TrackseerrProvisioningUnavailableError) {
        return { service: 'trackseerr', status: 'missing', detail: error.message };
      }
      if (error instanceof TrackseerrHttpError) {
        if (error.status === 409) {
          return {
            service: 'trackseerr',
            status: 'failed',
            detail: 'TrackSeerr username belongs to another or removed account',
          };
        }
        if (error.status === 404 || error.status === 405) {
          return {
            service: 'trackseerr',
            status: 'missing',
            detail: 'TrackSeerr does not support account creation yet',
          };
        }
      }
      return {
        service: 'trackseerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** TrackSeerr accounts are keyed by the Plex user id; no separate upstream id is exposed. */
  function trackseerrIdentity(user: AuthUser, plexId: string): NonNullable<AccountLinkResult['identity']> {
    return {
      externalId: plexId,
      username: user.username,
      ...(user.email ? { email: user.email } : {}),
    };
  }

  async function ensureAccount(user: AuthUser): Promise<AccountLinkResult> {
    if (!isConfigured) {
      return { service: 'trackseerr', status: 'unavailable' };
    }
    const plexId = linkedPlexId(user);
    if (plexId === null) {
      return { service: 'trackseerr', status: 'unavailable', detail: 'No Plex account linked' };
    }
    try {
      await getAccount(user);
      return { service: 'trackseerr', status: 'linked', identity: trackseerrIdentity(user, plexId) };
    } catch (error) {
      if (error instanceof TrackseerrAccountMissingError) {
        return provisionMissingAccount(user, plexId);
      }
      return {
        service: 'trackseerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  function unconfiguredFavorites(): FavoriteArtistsResponse {
    return {
      configured: false,
      accountLinked: false,
      artists: [],
      onboardingDone: true,
      shareRatings: false,
      ratingServers: [],
    };
  }

  async function getFavoriteArtists(
    user: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<FavoriteArtistsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return unconfiguredFavorites();
    }
    return normalizeFavoriteArtistsPayload(
      await requestJson<unknown>(user, '/api/account/favorite-artists', { signal: opts?.signal }),
    );
  }

  async function putFavoriteArtists(
    user: AuthUser,
    update: FavoriteArtistsUpdate,
  ): Promise<FavoriteArtistsResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      artists: update.artists.map((a) => ({
        name: a.name,
        deezer_id: a.deezerId ?? '',
        image_url: a.imageUrl ?? '',
        rating: a.rating ?? 5,
      })),
    };
    if (update.shareRatings !== undefined) {
      body['share_ratings'] = update.shareRatings;
    }
    return normalizeFavoriteArtistsPayload(
      await requestJson<unknown>(user, '/api/account/favorite-artists', { method: 'PUT', body }),
    );
  }

  async function skipOnboarding(user: AuthUser): Promise<FavoriteArtistsResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    return normalizeFavoriteArtistsPayload(
      await requestJson<unknown>(user, '/api/account/onboarding/skip', { method: 'POST' }),
    );
  }

  async function getArtistSuggestions(
    user: AuthUser,
    params: { readonly q?: string; readonly seeds?: readonly string[] },
  ): Promise<ArtistSuggestion[]> {
    if (!isConfigured || isUnlinked(user)) {
      return [];
    }
    const q = (params.q ?? '').trim().slice(0, 200);
    const seeds = (params.seeds ?? [])
      .map((seed) => seed.trim().slice(0, 200))
      .filter((seed) => seed.length > 0)
      .slice(0, 10);
    const payload = await requestJson<unknown>(user, '/api/account/favorite-artists/suggestions', {
      ...(q.length > 0 ? { searchParams: { q } } : {}),
      ...(seeds.length > 0
        ? { searchParamsMulti: seeds.map((seed) => ['seed', seed] as const) }
        : {}),
    });
    const items: ArtistSuggestion[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const n = normalizeArtistSuggestion(raw);
      if (n) {
        items.push(n);
      }
    }
    return items;
  }

  async function getFavoriteRatings(user: AuthUser): Promise<FavoriteRatingStatus[]> {
    if (!isConfigured || isUnlinked(user)) {
      return [];
    }
    const payload = await requestJson<unknown>(user, '/api/account/favorite-artists/ratings');
    const items: FavoriteRatingStatus[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const n = normalizeRatingStatus(raw);
      if (n) {
        items.push(n);
      }
    }
    return items;
  }

  async function getConcertLocation(user?: AuthUser): Promise<TrackseerrConcertLocation | null> {
    if (!isConfigured || isUnlinked(user)) {
      return null;
    }
    const payload = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      '/api/account/location',
    );
    return normalizeConcertLocation(payload);
  }

  async function updateConcertLocation(
    loc: {
      readonly city: string;
      readonly region?: string | null;
      readonly countryCode?: string | null;
      readonly latitude: number;
      readonly longitude: number;
      readonly radiusKm?: number;
    },
    user?: AuthUser,
  ): Promise<TrackseerrConcertLocation> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      city: loc.city,
      latitude: loc.latitude,
      longitude: loc.longitude,
    };
    if (loc.region !== undefined) {
      body['region'] = loc.region;
    }
    if (loc.countryCode !== undefined) {
      body['country_code'] = loc.countryCode;
    }
    if (loc.radiusKm !== undefined) {
      body['radius_km'] = loc.radiusKm;
    }

    const payload = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      '/api/account/location',
      {
        method: 'PUT',
        body,
      },
    );
    return normalizeConcertLocation(payload);
  }

  async function deleteConcertLocation(user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await requestJson<unknown>(resolveUser(user), '/api/account/location', {
      method: 'DELETE',
    });
    return { ok: true };
  }

  async function searchConcertLocations(
    query: string,
    user?: AuthUser,
  ): Promise<TrackseerrPlaceSuggestion[]> {
    if (!isConfigured || isUnlinked(user)) {
      return [];
    }
    const q = query.trim();
    if (!q) {
      return [];
    }
    const payload = await requestJson<
      { readonly items?: Record<string, unknown>[]; readonly results?: Record<string, unknown>[] } | Record<string, unknown>[]
    >(resolveUser(user), '/api/account/location/search', {
      searchParams: { q },
    });
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : Array.isArray(payload?.results)
          ? payload.results
          : [];
    return rawList
      .map((item) => ({
        label: String(item['label'] ?? item['city'] ?? ''),
        city: String(item['city'] ?? ''),
        region: asStr(item['region']),
        countryCode: asStr(item['country_code'] ?? item['countryCode']),
        latitude: asNum(item['latitude']) ?? 0,
        longitude: asNum(item['longitude']) ?? 0,
      }))
      .filter((item) => item.city.length > 0 || item.label.length > 0);
  }

  async function getNotificationInbox(
    user?: AuthUser,
  ): Promise<TrackseerrNotificationInboxResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [], total: 0, unread: 0 };
    }
    try {
      const payload = await requestJson<{
        readonly items?: Record<string, unknown>[];
        readonly total?: number;
        readonly unread?: number;
      }>(resolveUser(user), '/api/account/notifications/inbox');
      const items = Array.isArray(payload?.items)
        ? payload.items.map(normalizeInboxItem).filter((i) => i.id.length > 0)
        : [];
      return {
        configured: true,
        items,
        total: typeof payload?.total === 'number' ? payload.total : items.length,
        unread:
          typeof payload?.unread === 'number'
            ? payload.unread
            : items.filter((i) => i.readAt === null).length,
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, items: [], total: 0, unread: 0 };
      }
      throw err;
    }
  }

  async function getNotificationUnreadCount(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly unread: number;
  }> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, unread: 0 };
    }
    try {
      const payload = await requestJson<{ readonly unread?: number; readonly count?: number }>(
        resolveUser(user),
        '/api/account/notifications/inbox/unread-count',
      );
      const unread =
        typeof payload?.unread === 'number'
          ? payload.unread
          : typeof payload?.count === 'number'
            ? payload.count
            : 0;
      return { configured: true, unread };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, unread: 0 };
      }
      throw err;
    }
  }

  async function markNotificationRead(
    id: string,
    user?: AuthUser,
  ): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(id, 'notification ID');
    await requestJson<unknown>(
      resolveUser(user),
      `/api/account/notifications/inbox/${encodeURIComponent(safeId)}/read`,
      { method: 'POST' },
    );
    return { ok: true };
  }

  async function markAllNotificationsRead(user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await requestJson<unknown>(
      resolveUser(user),
      '/api/account/notifications/inbox/read-all',
      { method: 'POST' },
    );
    return { ok: true };
  }

  async function deleteNotification(id: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(id, 'notification ID');
    await requestJson<unknown>(
      resolveUser(user),
      `/api/account/notifications/inbox/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  async function getNotificationPrefs(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly prefs: TrackseerrNotificationPrefItem[];
  }> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, prefs: [] };
    }
    try {
      const payload = await requestJson<
        { readonly prefs?: Record<string, unknown>[]; readonly items?: Record<string, unknown>[] } | Record<string, unknown>[]
      >(resolveUser(user), '/api/account/notifications/prefs');
      const rawList = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.prefs)
          ? payload.prefs
          : Array.isArray(payload?.items)
            ? payload.items
            : [];
      return {
        configured: true,
        prefs: rawList.map(normalizeNotificationPref).filter((p) => p.event.length > 0),
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, prefs: [] };
      }
      throw err;
    }
  }

  async function updateNotificationPrefs(
    prefs: TrackseerrNotificationPrefItem[],
    user?: AuthUser,
  ): Promise<{ readonly ok: true; readonly prefs: TrackseerrNotificationPrefItem[] }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body = {
      prefs: prefs.map((p) => ({
        event: p.event,
        in_app: p.inApp,
        external: p.external,
      })),
    };
    const payload = await requestJson<
      { readonly prefs?: Record<string, unknown>[] } | Record<string, unknown>[]
    >(resolveUser(user), '/api/account/notifications/prefs', {
      method: 'PUT',
      body,
    });
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.prefs)
        ? payload.prefs
        : null;
    return {
      ok: true,
      prefs: rawList
        ? rawList.map(normalizeNotificationPref).filter((p) => p.event.length > 0)
        : prefs,
    };
  }

  async function listNotificationChannels(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly channels: TrackseerrNotificationChannelItem[];
  }> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, channels: [] };
    }
    try {
      const payload = await requestJson<
        { readonly channels?: Record<string, unknown>[]; readonly items?: Record<string, unknown>[] } | Record<string, unknown>[]
      >(resolveUser(user), '/api/account/notifications/channels');
      const rawList = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.channels)
          ? payload.channels
          : Array.isArray(payload?.items)
            ? payload.items
            : [];
      return {
        configured: true,
        channels: rawList.map(normalizeNotificationChannel).filter((c) => c.id.length > 0),
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, channels: [] };
      }
      throw err;
    }
  }

  async function createNotificationChannel(
    payload: {
      readonly name: string;
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
      readonly events?: string[];
    },
    user?: AuthUser,
  ): Promise<TrackseerrNotificationChannelItem> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      '/api/account/notifications/channels',
      {
        method: 'POST',
        body: payload,
      },
    );
    return normalizeNotificationChannel(created);
  }

  async function deleteNotificationChannel(
    id: string,
    user?: AuthUser,
  ): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(id, 'channel ID');
    await requestJson<unknown>(
      resolveUser(user),
      `/api/account/notifications/channels/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  async function testNotificationChannel(
    payload: {
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
    },
    user?: AuthUser,
  ): Promise<{ readonly ok: boolean; readonly message?: string }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const result = await requestJson<{ readonly ok?: boolean; readonly message?: string }>(
      resolveUser(user),
      '/api/account/notifications/channels/test',
      {
        method: 'POST',
        body: payload,
      },
    );
    return {
      ok: result?.ok !== false,
      ...(typeof result?.message === 'string' ? { message: result.message } : {}),
    };
  }

  async function getConcertsNearMe(user?: AuthUser): Promise<TrackseerrConcertsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await requestJson<{
      readonly items?: Record<string, unknown>[];
      readonly location_configured?: boolean;
      readonly locationConfigured?: boolean;
    }>(resolveUser(user), '/api/concerts/near-me');
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    const locationConfigured = payload?.locationConfigured ?? payload?.location_configured;
    return {
      configured: true,
      items,
      ...(typeof locationConfigured === 'boolean' ? { locationConfigured } : {}),
    };
  }

  async function getSavedConcerts(user?: AuthUser): Promise<TrackseerrConcertsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await requestJson<{ readonly items?: Record<string, unknown>[] }>(
      resolveUser(user),
      '/api/concerts/saved',
    );
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    return { configured: true, items };
  }

  async function listArtistConcerts(
    name: string,
    user?: AuthUser,
  ): Promise<TrackseerrConcertsResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await requestJson<{
      readonly items?: Record<string, unknown>[];
      readonly location_configured?: boolean;
      readonly locationConfigured?: boolean;
    }>(resolveUser(user), '/api/concerts/artist', { searchParams: { name } });
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    const locationConfigured = payload?.locationConfigured ?? payload?.location_configured;
    return {
      configured: true,
      items,
      ...(typeof locationConfigured === 'boolean' ? { locationConfigured } : {}),
    };
  }

  async function fetchShowCalendar(
    eventId: string,
    user?: AuthUser,
  ): Promise<{ readonly body: string; readonly filename: string }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(eventId, 'event ID');
    const response = await requestRaw(
      resolveUser(user),
      `/api/concerts/${encodeURIComponent(safeId)}/calendar.ics`,
    );
    if (!response.ok) {
      throw new TrackseerrHttpError(
        response.status,
        `TrackSeerr API error: HTTP ${response.status}`,
      );
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('text/calendar')) {
      throw new Error('TrackSeerr calendar response was not text/calendar');
    }
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > MAX_CALENDAR_BYTES) {
      throw new Error('TrackSeerr calendar response too large');
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_CALENDAR_BYTES) {
      throw new Error('TrackSeerr calendar response too large');
    }
    const filename = safeId.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80);
    return {
      body: new TextDecoder('utf-8').decode(bytes),
      filename: `${filename.length > 0 ? filename : 'show'}.ics`,
    };
  }

  function tasteString(val: unknown, max = 300): string | null {
    return typeof val === 'string' && val.trim().length > 0 && val.length <= max ? val : null;
  }

  function tasteNum(val: unknown): number {
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  }

  function tasteStringList(val: unknown): string[] {
    const out: string[] = [];
    for (const item of Array.isArray(val) ? val : []) {
      const name = tasteString(item);
      if (name !== null) out.push(name);
    }
    return out;
  }

  function tasteArtistList(val: unknown): TasteArtist[] {
    const out: TasteArtist[] = [];
    for (const item of Array.isArray(val) ? val : []) {
      const rec = asRec(item);
      const key = rec ? tasteString(rec['key']) : null;
      const name = rec ? tasteString(rec['name']) : null;
      if (key !== null && name !== null) out.push({ key, name });
    }
    return out;
  }

  function normalizeTasteSettings(raw: unknown): TasteSettings {
    const rec = asRec(raw) ?? {};
    return {
      likedGenres: tasteStringList(rec['liked_genres']),
      hiddenGenres: tasteStringList(rec['hidden_genres']),
      moreArtists: tasteArtistList(rec['more_artists']),
      hiddenArtists: tasteArtistList(rec['hidden_artists']),
      suggestedGenres: tasteStringList(rec['suggested_genres']),
    };
  }

  function normalizeTasteMap(raw: unknown): TasteMap {
    const rec = asRec(raw) ?? {};
    const genres: TasteMap['genres'] = [];
    for (const item of Array.isArray(rec['genres']) ? rec['genres'] : []) {
      const g = asRec(item);
      const name = g ? tasteString(g['name']) : null;
      if (!g || name === null) continue;
      genres.push({
        name,
        weight: tasteNum(g['weight']),
        x: tasteNum(g['x']),
        y: tasteNum(g['y']),
        radius: tasteNum(g['radius']),
        liked: g['liked'] === true,
      });
    }
    const artists: TasteMap['artists'] = [];
    for (const item of Array.isArray(rec['artists']) ? rec['artists'] : []) {
      const a = asRec(item);
      const key = a ? tasteString(a['key']) : null;
      const name = a ? tasteString(a['name']) : null;
      if (!a || key === null || name === null) continue;
      artists.push({
        key,
        name,
        genre: tasteString(a['genre']) ?? '',
        x: tasteNum(a['x']),
        y: tasteNum(a['y']),
        weight: tasteNum(a['weight']),
        owned: a['owned'] === true,
        liked: a['liked'] === true,
        reason: tasteString(a['reason'], 500),
        libraryArtistId: tasteString(a['library_artist_id'], 200),
        discoveryId: tasteString(a['discovery_id'], 200),
      });
    }
    const links: TasteMap['links'] = [];
    for (const item of Array.isArray(rec['links']) ? rec['links'] : []) {
      const l = asRec(item);
      const a = l ? tasteString(l['a']) : null;
      const b = l ? tasteString(l['b']) : null;
      if (!l || a === null || b === null) continue;
      links.push({ a, b, score: tasteNum(l['score']) });
    }
    return {
      genres,
      artists,
      links,
      window: tasteString(rec['window'], 32) ?? '',
      builtAt: tasteString(rec['built_at'], 64) ?? '',
      status: rec['status'] === 'building' ? 'building' : 'ready',
      name: tasteString(rec['name']) ?? '',
      deezerId: tasteString(rec['deezer_id'], 100) ?? '',
      imageUrl: tasteString(rec['image_url'], 2000) ?? '',
    };
  }

  function normalizeTasteFeedback(raw: unknown): TasteFeedbackResponse {
    const rec = asRec(raw) ?? {};
    const effect = asRec(rec['effect']) ?? {};
    const count = (val: unknown): number =>
      typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : 0;
    return {
      ...normalizeTasteSettings(raw),
      effect: {
        lifted: count(effect['lifted']),
        hidden: count(effect['hidden']),
        favouriteAdded: effect['favourite_added'] === true,
        favouritesFull: effect['favourites_full'] === true,
        ratingSentTo: tasteStringList(effect['rating_sent_to']),
      },
    };
  }

  async function getTasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap> {
    const raw = await requestJson<unknown>(user, '/api/discovery/map', {
      searchParams: { window },
    });
    return normalizeTasteMap(raw);
  }

  async function getTasteSettings(user: AuthUser): Promise<TasteSettings> {
    return normalizeTasteSettings(await requestJson<unknown>(user, '/api/account/taste'));
  }

  async function putTasteGenres(
    user: AuthUser,
    liked: readonly string[],
    hidden: readonly string[],
  ): Promise<TasteSettings> {
    const raw = await requestJson<unknown>(user, '/api/account/taste/genres', {
      method: 'PUT',
      body: { liked, hidden },
    });
    return normalizeTasteSettings(raw);
  }

  async function postTasteFeedback(
    user: AuthUser,
    request: TasteFeedbackRequest,
  ): Promise<TasteFeedbackResponse> {
    const raw = await requestJson<unknown>(user, '/api/account/taste/feedback', {
      method: 'POST',
      body: { kind: request.kind, name: request.name },
    });
    return normalizeTasteFeedback(raw);
  }

  async function deleteTasteFeedback(
    user: AuthUser,
    kind: TasteFeedbackKind,
    key: string,
  ): Promise<TasteSettings> {
    const raw = await requestJson<unknown>(
      user,
      `/api/account/taste/feedback/${encodeURIComponent(kind)}/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    );
    return normalizeTasteSettings(raw);
  }

  async function postGemEvent(
    user: AuthUser,
    event: { readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void> {
    await requestJson<unknown>(user, '/api/account/discovery/gem-events', {
      method: 'POST',
      body: { artist: event.artist, event: event.event },
    });
  }

  async function postDiscoverEvent(
    user: AuthUser,
    event: { readonly row: string; readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void> {
    await requestJson<unknown>(user, '/api/account/discovery/events', {
      method: 'POST',
      body: { row: event.row, artist: event.artist, event: event.event },
    });
  }

  function isTasteAvailableFor(user: AuthUser): boolean {
    return isConfigured && !isUnlinked(user);
  }

  async function getStoreLinks(
    params: {
      readonly artist?: string;
      readonly album?: string;
      readonly releaseGroupMbid?: string;
      readonly artistMbid?: string;
    },
    user?: AuthUser,
  ): Promise<TrackseerrStoreLinksResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { links: [] };
    }
    const searchParams: Record<string, string> = {};
    if (params.artist !== undefined && params.artist.length > 0) {
      searchParams['artist'] = params.artist;
    }
    if (params.album !== undefined && params.album.length > 0) {
      searchParams['album'] = params.album;
    }
    if (params.releaseGroupMbid !== undefined && params.releaseGroupMbid.length > 0) {
      searchParams['release_group_mbid'] = params.releaseGroupMbid;
    }
    if (params.artistMbid !== undefined && params.artistMbid.length > 0) {
      searchParams['artist_mbid'] = params.artistMbid;
    }
    const payload = await requestJson<{ readonly links?: Record<string, unknown>[] }>(
      resolveUser(user),
      '/api/store-links',
      { searchParams },
    );
    const links: TrackseerrStoreLink[] = [];
    for (const raw of Array.isArray(payload?.links) ? payload.links : []) {
      const url = asStr(raw['url']);
      if (url === null) {
        continue;
      }
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      if (parsed.protocol !== 'https:') {
        continue;
      }
      const store = String(raw['store'] ?? '');
      links.push({
        store,
        label: String(raw['label'] ?? store),
        url: parsed.toString(),
        kind: raw['kind'] === 'direct' ? 'direct' : 'search',
        listen: raw['listen'] === true,
      });
    }
    return { links };
  }

  async function saveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(eventId, 'event ID');
    await requestJson<unknown>(
      resolveUser(user),
      `/api/concerts/saved/${encodeURIComponent(safeId)}`,
      { method: 'PUT' },
    );
    return { ok: true };
  }

  async function unsaveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = assertSafePathId(eventId, 'event ID');
    await requestJson<unknown>(
      resolveUser(user),
      `/api/concerts/saved/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  async function listIssues(user?: AuthUser): Promise<TrackseerrIssuesResponse> {
    if (!isConfigured || isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await requestJson<
      { readonly items?: Record<string, unknown>[] } | Record<string, unknown>[]
    >(resolveUser(user), '/api/issues');
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : [];
    return {
      configured: true,
      items: rawList.map(normalizeIssueItem).filter((i) => i.id.length > 0),
    };
  }

  async function createIssue(
    payload: CreateTrackseerrIssue,
    user?: AuthUser,
  ): Promise<TrackseerrIssueItem> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      media_title: payload.mediaTitle,
      artist: payload.artist,
      issue_type: payload.issueType,
      problem_details: payload.message,
    };
    if (payload.requestId !== undefined) {
      body['request_id'] = payload.requestId;
    }
    if (payload.discoveryId !== undefined) {
      body['discovery_id'] = payload.discoveryId;
    }
    if (payload.itemType !== undefined) {
      body['item_type'] = payload.itemType;
    }

    const created = await requestJson<Record<string, unknown>>(resolveUser(user), '/api/issues', {
      method: 'POST',
      body,
    });
    return normalizeIssueItem(created);
  }

  function mapIssueComment(raw: Record<string, unknown>): IssueComment {
    const mine = raw['mine'] === true;
    return {
      id: String(raw['id'] ?? ''),
      body: String(raw['body'] ?? ''),
      authorName: asStr(raw['username']),
      isStaff: raw['is_admin'] === true && !mine,
      mine,
      createdAt: String(raw['created_at'] ?? ''),
    };
  }

  async function getIssueThread(
    user: AuthUser | undefined,
    issueId: string,
  ): Promise<IssueThreadResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const resolved = resolveUser(user);
    const encoded = encodeURIComponent(issueId);
    const [issue, comments] = await Promise.all([
      requestJson<Record<string, unknown>>(resolved, `/api/issues/${encoded}`),
      requestJson<Record<string, unknown>[]>(resolved, `/api/issues/${encoded}/comments`),
    ]);
    try {
      await requestJson<unknown>(resolved, `/api/issues/${encoded}/seen`, { method: 'POST' });
    } catch (err) {
      const fields = {
        issueId,
        err: err instanceof Error ? err.message : 'Unknown error',
      };
      if (options.logger?.warn) {
        options.logger.warn(fields, 'TrackSeerr issue seen marker failed');
      } else {
        console.warn(
          JSON.stringify({ level: 'warn', msg: 'TrackSeerr issue seen marker failed', ...fields }),
        );
      }
    }
    const status = String(issue['status'] ?? 'open');
    return {
      issueId: String(issue['id'] ?? issueId),
      status,
      comments: (Array.isArray(comments) ? comments : []).map(mapIssueComment),
      canReopen: status === 'resolved' || status === 'wont_fix',
      canClose: status === 'open' || status === 'in_progress',
    };
  }

  async function addIssueComment(
    user: AuthUser | undefined,
    issueId: string,
    body: string,
  ): Promise<IssueComment> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await requestJson<Record<string, unknown>>(
      resolveUser(user),
      `/api/issues/${encodeURIComponent(issueId)}/comments`,
      { method: 'POST', body: { body } },
    );
    return mapIssueComment(created);
  }

  async function setIssueStatus(
    user: AuthUser | undefined,
    issueId: string,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse> {
    if (!isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await requestJson<unknown>(
      resolveUser(user),
      `/api/issues/${encodeURIComponent(issueId)}/status`,
      { method: 'POST', body: { status } },
    );
    return getIssueThread(user, issueId);
  }

  return {
    isConfigured,
    ensureAccount,
    discover,
    createRequest,
    createBatchRequest,
    discoverForMe,
    getForMeRowPage,
    getDetail,
    getArtistProfile,
    listRequests,
    deleteRequest,
    listPlaylists,
    listMixes,
    createMix,
    updateMix,
    deleteMix,
    previewMix,
    generateMix,
    getMixResult,
    getPlaylistTracks,
    listPlexPlaylists,
    getPlexPlaylistItems,
    getAccountSummary,
    fetchCover,
    searchUnified,
    getLayout,
    updateLayout,
    refreshForMe,
    createPlaylist,
    setPlaylistEnabled,
    deletePlaylist,
    getScrobbleConfig,
    listListens,
    updateScrobbleConfig,
    getAccount,
    getFavoriteArtists,
    putFavoriteArtists,
    skipOnboarding,
    getArtistSuggestions,
    getFavoriteRatings,
    getConcertLocation,
    updateConcertLocation,
    deleteConcertLocation,
    searchConcertLocations,
    getNotificationInbox,
    getNotificationUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    getNotificationPrefs,
    updateNotificationPrefs,
    listNotificationChannels,
    createNotificationChannel,
    deleteNotificationChannel,
    testNotificationChannel,
    getConcertsNearMe,
    getSavedConcerts,
    listArtistConcerts,
    fetchShowCalendar,
    getStoreLinks,
    getTasteMap,
    getTasteSettings,
    putTasteGenres,
    postTasteFeedback,
    deleteTasteFeedback,
    postGemEvent,
    postDiscoverEvent,
    isTasteAvailableFor,
    saveConcert,
    unsaveConcert,
    listIssues,
    createIssue,
    getIssueThread,
    addIssueComment,
    setIssueStatus,
  };
}
