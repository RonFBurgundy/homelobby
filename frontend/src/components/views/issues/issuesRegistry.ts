import {
  isIssuePosterPath,
  type CreateIssueRequest,
  IssueDetailField,
  IssueProviderCapabilities,
  IssueProviderInfo,
  IssueSummary,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  MusicLibraryTrack,
  RecentRequestItem,
} from '@homelobby/shared';

/** Provider-agnostic helpers for the issues UI. Everything is driven by the provider list the server returns. */

export const ALL_DOMAINS = 'all';

export interface IssueFilterChip {
  readonly id: string;
  readonly label: string;
}

const NO_CAPABILITIES: IssueProviderCapabilities = {
  create: false,
  threads: false,
  comment: false,
  setStatus: false,
  unread: false,
};

/** One chip per domain (labelled by the first provider registered in it), preceded by "All". */
export function buildFilterChips(providers: readonly IssueProviderInfo[]): readonly IssueFilterChip[] {
  const chips: IssueFilterChip[] = [{ id: ALL_DOMAINS, label: 'All' }];
  const seen = new Set<string>();
  for (const provider of providers) {
    if (seen.has(provider.domain)) continue;
    seen.add(provider.domain);
    chips.push({ id: provider.domain, label: provider.label });
  }
  return chips;
}

export function findProvider(
  providers: readonly IssueProviderInfo[],
  providerId: string,
): IssueProviderInfo | undefined {
  return providers.find((p) => p.id === providerId);
}

export function capabilitiesFor(
  providers: readonly IssueProviderInfo[],
  providerId: string,
): IssueProviderCapabilities {
  return findProvider(providers, providerId)?.capabilities ?? NO_CAPABILITIES;
}

export function domainFor(providers: readonly IssueProviderInfo[], providerId: string): string | null {
  return findProvider(providers, providerId)?.domain ?? null;
}

export function filterIssues(
  items: readonly IssueSummary[],
  providers: readonly IssueProviderInfo[],
  domain: string,
): readonly IssueSummary[] {
  if (domain === ALL_DOMAINS) return items;
  return items.filter((item) => domainFor(providers, item.provider) === domain);
}

/** Stable React key. Seerr can accept a create without returning an id, so fall back to provider + createdAt. */
export function issueKey(issue: Pick<IssueSummary, 'provider' | 'id' | 'createdAt'>): string {
  return issue.id === '' ? `${issue.provider}:pending:${issue.createdAt}` : `${issue.provider}:${issue.id}`;
}

export function hasIssueId(issue: Pick<IssueSummary, 'id'>): boolean {
  return issue.id !== '';
}

/** A conversation link needs a thread-capable provider and an id to address. */
export function canOpenThread(
  issue: Pick<IssueSummary, 'id'>,
  capabilities: IssueProviderCapabilities,
): boolean {
  return capabilities.threads && hasIssueId(issue);
}

/**
 * Inline resolve/reopen in the list, for providers that can change status but have no thread panel
 * to host the control. Role gating (the server enforces it too) is passed in by the caller.
 */
export function canToggleStatusInList(
  issue: Pick<IssueSummary, 'id'>,
  capabilities: IssueProviderCapabilities,
  isAdmin: boolean,
): boolean {
  return capabilities.setStatus && !capabilities.threads && hasIssueId(issue) && isAdmin;
}

export function showUnread(issue: Pick<IssueSummary, 'unread'>): boolean {
  return issue.unread === true;
}

export interface IssueStructureSeason {
  readonly number: number;
  readonly episodeCount?: number;
}

export interface IssueTargetStructure {
  readonly seasons: readonly IssueStructureSeason[];
}

/** Descriptor a caller builds to open the shared report modal. */
export interface ReportIssueDescriptor {
  readonly provider: string;
  readonly target: CreateIssueRequest['target'] & { readonly title: string };
  readonly structure?: IssueTargetStructure;
}

/** Accepts only allowed same-origin cover routes; external or arbitrary `/api/` URLs are dropped. */
export function sameOriginPoster(url: string | null | undefined): string | undefined {
  return typeof url === 'string' && isIssuePosterPath(url) ? url : undefined;
}

export function descriptor(
  provider: string,
  kind: string,
  id: string,
  title: string,
  subtitle?: string | null,
  structure?: IssueTargetStructure,
  posterUrl?: string | null,
  parent?: { readonly kind: string; readonly id: string } | null,
): ReportIssueDescriptor {
  // Clamped to the smallest server limit per field (title 300, local-media author 200).
  const cleanTitle = title.trim().slice(0, 300);
  const cleanSubtitle = (subtitle?.trim() ?? '').slice(0, 200);
  const cleanPoster = sameOriginPoster(posterUrl);
  return {
    provider,
    target: {
      kind,
      id,
      title: cleanTitle,
      ...(cleanSubtitle.length > 0 ? { subtitle: cleanSubtitle } : {}),
      ...(cleanPoster !== undefined ? { posterUrl: cleanPoster } : {}),
      ...(parent && parent.kind !== '' && parent.id !== ''
        ? { parent: { kind: parent.kind, id: parent.id } }
        : {}),
    },
    ...(structure !== undefined ? { structure } : {}),
  };
}

export function buildBookReport(
  kind: 'book' | 'audiobook',
  id: string,
  title: string,
  author?: string | null,
  posterUrl?: string | null,
): ReportIssueDescriptor {
  return descriptor('books', kind, id, title, author, undefined, posterUrl);
}

export function buildComicReport(
  id: string,
  title: string,
  creator?: string | null,
  posterUrl?: string | null,
): ReportIssueDescriptor {
  return descriptor('books', 'comic', id, title, creator, undefined, posterUrl);
}

export function buildPodcastReport(
  id: string,
  title: string,
  author?: string | null,
  posterUrl?: string | null,
): ReportIssueDescriptor {
  return descriptor('books', 'podcast', id, title, author, undefined, posterUrl);
}

export function buildMusicLibraryReport(
  id: string,
  title: string,
  artist?: string | null,
  posterUrl?: string | null,
): ReportIssueDescriptor {
  return descriptor('books', 'music_library_item', id, title, artist, undefined, posterUrl);
}

export function buildMusicLibraryAlbumReport(
  album: Pick<MusicLibraryAlbum, 'sourceId' | 'id' | 'title' | 'artist' | 'coverUrl'>,
): ReportIssueDescriptor {
  return buildMusicLibraryReport(
    `album:${album.sourceId}:${album.id}`,
    album.title,
    album.artist,
    album.coverUrl,
  );
}

export function buildMusicLibraryArtistReport(
  artist: Pick<MusicLibraryArtist, 'sourceId' | 'id' | 'name' | 'coverUrl'>,
): ReportIssueDescriptor {
  return buildMusicLibraryReport(
    `artist:${artist.sourceId}:${artist.id}`,
    artist.name,
    artist.name,
    artist.coverUrl,
  );
}

export function buildMusicLibraryTrackReport(
  track: Pick<MusicLibraryTrack, 'id' | 'title' | 'artist'>,
  album?: Pick<MusicLibraryAlbum, 'sourceId' | 'id' | 'title' | 'artist' | 'coverUrl'>,
  fallbackId?: string,
): ReportIssueDescriptor {
  if (album !== undefined) {
    const artistLabel = track.artist?.trim() || album.artist?.trim() || '';
    const subtitle = artistLabel.length > 0 ? `${artistLabel} · ${album.title}` : album.title;
    return buildMusicLibraryReport(
      `track:${album.sourceId}:${album.id}:${track.id}`,
      track.title,
      subtitle,
      album.coverUrl,
    );
  }
  return buildMusicLibraryReport(fallbackId ?? track.id, track.title, track.artist);
}

/** TrackSeerr requires an artist; fall back to the title as the previous music form did. */
export function buildMusicReport(
  kind: 'request' | 'album' | 'track',
  id: string,
  title: string,
  artist?: string | null,
  posterUrl?: string | null,
  parent?: { readonly kind: string; readonly id: string } | null,
): ReportIssueDescriptor {
  const resolvedArtist = artist?.trim() ?? '';
  return descriptor(
    'trackseerr',
    kind,
    id,
    title,
    resolvedArtist.length > 0 ? resolvedArtist : title,
    undefined,
    posterUrl,
    parent,
  );
}

export type SeerrSeasonInput =
  | { readonly seasonNumber: number; readonly episodeCount?: number }
  | { readonly number: number; readonly episodeCount?: number };

/**
 * Builds a Movies & TV report descriptor for the active media issue provider (`seerr`, `ombi`, etc.).
 * Only attaches season/episode structure for providers that declare season/episode detail fields (Seerr);
 * Ombi rejects non-empty `details`.
 */
export function buildMediaReport(
  provider: string,
  targetId: number,
  title: string,
  mediaType: 'movie' | 'tv' = 'movie',
  seasons?: readonly SeerrSeasonInput[],
): ReportIssueDescriptor {
  let structure: IssueTargetStructure | undefined;
  if (provider === 'seerr' && mediaType === 'tv' && seasons && seasons.length > 0) {
    const normalized: IssueStructureSeason[] = seasons.map((s) => {
      const num = 'seasonNumber' in s ? s.seasonNumber : s.number;
      return s.episodeCount !== undefined
        ? { number: num, episodeCount: s.episodeCount }
        : { number: num };
    });
    structure = { seasons: normalized };
  }
  return descriptor(provider, mediaType, String(targetId), title, undefined, structure);
}

/** The target kind is the media type, so provider detail fields (season/episode) can be scoped to TV. */
export function buildSeerrReport(
  mediaDbId: number,
  title: string,
  mediaType: 'movie' | 'tv' = 'movie',
  seasons?: readonly SeerrSeasonInput[],
  provider: string = 'seerr',
): ReportIssueDescriptor {
  return buildMediaReport(provider, mediaDbId, title, mediaType, seasons);
}

/** Artists have no upstream record to link to; the artist name is both title and subtitle. */
export function buildArtistReport(artistId: string, artistName: string): ReportIssueDescriptor {
  return descriptor('trackseerr', 'artist', artistId, artistName, artistName);
}

/** Report descriptor for a music detail view: artists go unlinked, albums/tracks link to their discovery id. */
export function buildMusicDetailReport(detail: {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly artist?: string | null | undefined;
  readonly posterUrl?: string | null | undefined;
  readonly parent?: { readonly kind: string; readonly id: string } | null | undefined;
}): ReportIssueDescriptor | null {
  if (detail.kind === 'artist') return buildArtistReport(detail.id, detail.title);
  if (detail.kind === 'album') {
    return buildMusicReport('album', detail.id, detail.title, detail.artist, detail.posterUrl);
  }
  if (detail.kind === 'track' && detail.id.trim().length > 0) {
    return buildMusicReport(
      'track',
      detail.id,
      detail.title,
      detail.artist,
      detail.posterUrl,
      detail.parent,
    );
  }
  return null;
}

export interface RequestIssueTarget {
  readonly descriptor: ReportIssueDescriptor | null;
  readonly unavailableReason?: string;
}

export const SEERR_ISSUE_UNAVAILABLE_REASON =
  'Issues can be reported once this title is in the library.';

const GROUPED_ISSUE_UNAVAILABLE_REASON =
  'Report an issue on a single track or album from this group';

/** Builds a report descriptor (or disabled reason) for a `RecentRequestItem` in `RequestDetailModal`. */
export function buildRequestIssueReport(
  item: RecentRequestItem,
  mediaProvider?: string,
): RequestIssueTarget {
  if (item.domain === 'books') {
    const kind =
      item.mediaType === 'audiobook' || item.book?.kind === 'audiobook' ? 'audiobook' : 'book';
    const id = `request:${item.externalId ?? (item.book ? String(item.book.requestId) : item.id)}`;
    const author = item.book?.authors[0] ?? item.subtitle;
    return { descriptor: buildBookReport(kind, id, item.title, author) };
  }
  if (item.domain === 'music') {
    if (item.group !== null) {
      return { descriptor: null, unavailableReason: GROUPED_ISSUE_UNAVAILABLE_REASON };
    }
    // A single request reports by its request id; `externalId` is the catalogue id.
    const id = item.id.startsWith('music:')
      ? item.id.slice('music:'.length)
      : (item.externalId ?? item.id);
    return { descriptor: buildMusicReport('request', id, item.title, item.subtitle) };
  }
  if (item.domain === 'media') {
    const mediaId =
      item.externalId !== null && /^\d+$/.test(item.externalId) ? Number(item.externalId) : 0;
    if (Number.isSafeInteger(mediaId) && mediaId > 0) {
      const mediaType = item.mediaType === 'tv' ? 'tv' : 'movie';
      const provider = mediaProvider ?? (item.sourceId === 'ombi' ? 'ombi' : 'seerr');
      return { descriptor: buildMediaReport(provider, mediaId, item.title, mediaType) };
    }
    return { descriptor: null, unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON };
  }
  return { descriptor: null };
}

export const DEFAULT_MESSAGE_LIMIT = 2000;

/** Message length cap for a provider; falls back until its info has loaded. */
export function messageLimitFor(provider: Pick<IssueProviderInfo, 'maxMessageLength'> | undefined): number {
  return provider?.maxMessageLength ?? DEFAULT_MESSAGE_LIMIT;
}

/** The provider's detail fields that apply to this target kind. */
export function detailFieldsFor(
  provider: Pick<IssueProviderInfo, 'detailFields'> | undefined,
  targetKind: string,
): readonly IssueDetailField[] {
  return (provider?.detailFields ?? []).filter(
    (f) => f.appliesTo === undefined || f.appliesTo.includes(targetKind),
  );
}

/**
 * Turns raw form input into the `details` payload: blank values are dropped, numbers must be integers at or
 * above the field's minimum (invalid entries are dropped rather than sent).
 */
export function buildDetails(
  fields: readonly IssueDetailField[],
  values: Readonly<Record<string, string>>,
): Record<string, string | number> | undefined {
  const out: Record<string, string | number> = {};
  for (const field of fields) {
    const raw = (values[field.key] ?? '').trim();
    if (raw === '') continue;
    if (field.type === 'number' || field.type === 'season' || field.type === 'episode') {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= (field.min ?? Number.MIN_SAFE_INTEGER)) out[field.key] = n;
    } else {
      out[field.key] = raw.slice(0, 200);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function toCreateRequest(
  d: ReportIssueDescriptor,
  issueType: string,
  message: string,
  details?: Record<string, string | number>,
): CreateIssueRequest {
  return { target: d.target, issueType, message, ...(details ? { details } : {}) };
}
