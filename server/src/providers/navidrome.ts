import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

/**
 * Navidrome / OpenSubsonic client, read-only. Authentication is the OpenSubsonic `apiKey`
 * extension when the operator gave a key (and, if a username and password are also set, the server
 * advertises the extension), otherwise the classic token scheme `t = md5(password + salt)` with a
 * fresh random salt per request. The plain password is never sent. Credentials ride in the query
 * string, so no URL or upstream body ever reaches an error message or a log line. Every response
 * goes through a whitelist schema: filesystem paths, bit rates, play counts and per-user state
 * never leave this file.
 */

const API_VERSION = '1.16.1';
const CLIENT_NAME = 'HomeLobby';
const API_TIMEOUT_MS = 15_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_SIZE = 500;
const API_KEY_EXTENSION = 'apiKeyAuthentication';
/** Subsonic "requested data was not found" error code. */
const NOT_FOUND_CODE = 70;
const AUTH_ERROR_CODES: ReadonlySet<number> = new Set([40, 41, 42, 43, 44]);
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

const IdSchema = z.string().min(1).max(256);

const EnvelopeSchema = z.object({
  'subsonic-response': z.object({
    status: z.enum(['ok', 'failed']),
    error: z.object({ code: z.number().optional(), message: z.string().optional() }).optional(),
  }).passthrough(),
});

const AlbumSchema = z.object({
  id: IdSchema,
  name: z.string().optional(),
  title: z.string().optional(),
  artist: z.string().optional(),
  artistId: IdSchema.optional(),
  year: z.number().int().optional(),
  genre: z.string().optional(),
  genres: z.array(z.object({ name: z.string().optional() })).optional(),
  songCount: z.number().int().nonnegative().optional(),
  duration: z.number().nonnegative().optional(),
  coverArt: IdSchema.optional(),
  musicBrainzId: z.string().optional(),
});

const SongSchema = z.object({
  id: IdSchema,
  title: z.string().optional(),
  track: z.number().int().nonnegative().optional(),
  discNumber: z.number().int().nonnegative().optional(),
  duration: z.number().nonnegative().optional(),
  artist: z.string().optional(),
});

const ArtistSchema = z.object({
  id: IdSchema,
  name: z.string().optional(),
  albumCount: z.number().int().nonnegative().optional(),
  coverArt: IdSchema.optional(),
  musicBrainzId: z.string().optional(),
});

const AlbumListPayload = z.object({ albumList2: z.object({ album: z.array(AlbumSchema).optional() }) });
const SearchPayload = z.object({
  searchResult3: z
    .object({
      album: z.array(AlbumSchema).optional(),
      artist: z.array(ArtistSchema).optional(),
    })
    .default({}),
});
const ArtistsPayload = z.object({
  artists: z.object({
    index: z.array(z.object({ artist: z.array(ArtistSchema).optional() })).optional(),
  }),
});
const AlbumPayload = z.object({
  album: AlbumSchema.extend({ song: z.array(SongSchema).optional() }),
});
const ArtistPayload = z.object({
  artist: ArtistSchema.extend({ album: z.array(AlbumSchema).optional() }),
});
const ExtensionsPayload = z.object({
  openSubsonicExtensions: z.array(z.object({ name: z.string() })).optional(),
});

export interface NavidromeAlbum {
  readonly id: string;
  readonly title: string;
  readonly artist: string | null;
  readonly artistId: string | null;
  readonly year: number | null;
  readonly genres: string[];
  readonly trackCount: number;
  readonly durationSeconds: number | null;
  readonly musicBrainzId: string | null;
  readonly coverArtId: string | null;
}

export interface NavidromeArtist {
  readonly id: string;
  readonly name: string;
  readonly albumCount: number;
  readonly musicBrainzId: string | null;
  readonly coverArtId: string | null;
}

export interface NavidromeTrack {
  readonly id: string;
  readonly title: string;
  readonly trackNumber: number | null;
  readonly discNumber: number | null;
  readonly durationSeconds: number | null;
  readonly artist: string | null;
}

export interface NavidromePage<T> {
  readonly items: T[];
  readonly hasMore: boolean;
}

export interface NavidromeCover {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export type NavidromeAlbumListType = 'newest' | 'alphabeticalByName';

export interface NavidromePageParams {
  readonly offset: number;
  readonly size: number;
}

export interface NavidromeClient {
  /** True when a base URL and either an API key or a username with a password are set. */
  readonly isConfigured: boolean;
  /** True when the server answers `ping` with `status: ok` (false on any failure, including a bad credential). */
  health(): Promise<boolean>;
  listAlbums(params: NavidromePageParams & { readonly type: NavidromeAlbumListType }): Promise<NavidromePage<NavidromeAlbum>>;
  searchAlbums(params: NavidromePageParams & { readonly query: string }): Promise<NavidromePage<NavidromeAlbum>>;
  /** Every artist, A to Z. The API has no paging for this call. */
  listArtists(): Promise<NavidromeArtist[]>;
  searchArtists(params: NavidromePageParams & { readonly query: string }): Promise<NavidromePage<NavidromeArtist>>;
  getAlbum(albumId: string): Promise<{ readonly album: NavidromeAlbum; readonly tracks: NavidromeTrack[] } | null>;
  getArtist(artistId: string): Promise<{ readonly artist: NavidromeArtist; readonly albums: NavidromeAlbum[] } | null>;
  fetchCover(coverArtId: string, size: number): Promise<NavidromeCover | null>;
}

/** An upstream failure. The message never carries the URL, the credentials or the upstream body. */
export class NavidromeError extends Error {
  readonly status: number | null;
  readonly code: number | null;
  constructor(message: string, status: number | null = null, code: number | null = null) {
    super(message);
    this.name = 'NavidromeError';
    this.status = status;
    this.code = code;
  }
}

export interface CreateNavidromeClientOptions {
  /** Already SSRF-validated, no trailing slash; '' means not configured. */
  readonly baseUrl: string;
  readonly username?: string;
  readonly password?: string;
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
  /** Test seam: the per-request salt. Defaults to 16 random hex characters. */
  readonly saltFactory?: () => string;
}

type AuthMode = 'apiKey' | 'token';

/** The Subsonic token: `md5(password + salt)` as lowercase hex. MD5 is what the protocol specifies. */
export function subsonicToken(password: string, salt: string): string {
  return createHash('md5').update(`${password}${salt}`, 'utf8').digest('hex');
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function trimmed(value: string | undefined): string | null {
  const text = value?.trim();
  return text && text.length > 0 ? text : null;
}

/** Ids end up in HomeLobby URL paths, so one outside the path-safe charset is skipped, not forwarded. */
function safeId(value: string | undefined): string | null {
  return value !== undefined && SAFE_ID.test(value) ? value : null;
}

export function toNavidromeAlbum(raw: z.infer<typeof AlbumSchema>): NavidromeAlbum | null {
  const id = safeId(raw.id);
  const title = trimmed(raw.name) ?? trimmed(raw.title);
  if (!id || !title) return null;
  const genres: string[] = [];
  for (const name of [raw.genre, ...(raw.genres ?? []).map((g) => g.name)]) {
    const genre = trimmed(name);
    if (genre && !genres.some((existing) => existing.toLowerCase() === genre.toLowerCase())) genres.push(genre);
  }
  return {
    id,
    title,
    artist: trimmed(raw.artist),
    artistId: safeId(raw.artistId),
    year: raw.year !== undefined && raw.year > 0 ? raw.year : null,
    genres,
    trackCount: raw.songCount ?? 0,
    durationSeconds: raw.duration !== undefined ? Math.trunc(raw.duration) : null,
    musicBrainzId: trimmed(raw.musicBrainzId),
    coverArtId: safeId(raw.coverArt),
  };
}

export function toNavidromeArtist(raw: z.infer<typeof ArtistSchema>): NavidromeArtist | null {
  const id = safeId(raw.id);
  const name = trimmed(raw.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    albumCount: raw.albumCount ?? 0,
    musicBrainzId: trimmed(raw.musicBrainzId),
    coverArtId: safeId(raw.coverArt),
  };
}

export function toNavidromeTrack(raw: z.infer<typeof SongSchema>): NavidromeTrack | null {
  const id = safeId(raw.id);
  const title = trimmed(raw.title);
  if (!id || !title) return null;
  return {
    id,
    title,
    trackNumber: raw.track ?? null,
    discNumber: raw.discNumber ?? null,
    durationSeconds: raw.duration !== undefined ? Math.trunc(raw.duration) : null,
    artist: trimmed(raw.artist),
  };
}

function mapAll<R, T>(rows: readonly R[] | undefined, map: (row: R) => T | null): T[] {
  const out: T[] = [];
  for (const row of rows ?? []) {
    const mapped = map(row);
    if (mapped) out.push(mapped);
  }
  return out;
}

/** Callers ask for `size + 1` rows; the extra row only says there is another page. */
function pageOf<T>(rows: T[], size: number): NavidromePage<T> {
  return { items: rows.slice(0, size), hasMore: rows.length > size };
}

export function createNavidromeClient(options: CreateNavidromeClientOptions): NavidromeClient {
  const { baseUrl } = options;
  const username = options.username?.trim() ?? '';
  const password = options.password ?? '';
  const apiKey = options.apiKey?.trim() ?? '';
  const fetchImpl = options.fetchImpl ?? fetch;
  const saltFactory = options.saltFactory ?? ((): string => randomBytes(8).toString('hex'));
  const hasPassword = username !== '' && password !== '';
  const isConfigured = baseUrl !== '' && (apiKey !== '' || hasPassword);
  let authModePromise: Promise<AuthMode> | null = null;

  function ensureConfigured(): void {
    if (!isConfigured) throw new NavidromeError('Navidrome is not configured');
  }

  function endpoint(name: string, params: Record<string, string>, auth: AuthMode | null): URL {
    const target = new URL(`${baseUrl}/rest/${name}`);
    const query = target.searchParams;
    query.set('v', API_VERSION);
    query.set('c', CLIENT_NAME);
    query.set('f', 'json');
    if (auth === 'apiKey') {
      // The extension forbids `u` next to `apiKey`.
      query.set('apiKey', apiKey);
    } else if (auth === 'token') {
      const salt = saltFactory();
      query.set('u', username);
      query.set('t', subsonicToken(password, salt));
      query.set('s', salt);
    }
    for (const [key, value] of Object.entries(params)) query.set(key, value);
    return target;
  }

  async function send(url: URL): Promise<Response> {
    try {
      return await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
    } catch (err) {
      // The fetch error can quote the URL (and with it the credentials); keep only its category.
      throw new NavidromeError(`Navidrome request failed (${err instanceof Error ? err.name : 'network error'})`);
    }
  }

  /** Reads the envelope. Returns the inner response, or null when the server says "not found". */
  async function readEnvelope(response: Response, allowNotFound: boolean): Promise<Record<string, unknown> | null> {
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new NavidromeError(`Navidrome returned HTTP ${response.status}`, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new NavidromeError('Navidrome returned a non-JSON response', response.status);
    }
    const envelope = EnvelopeSchema.safeParse(payload);
    if (!envelope.success) {
      throw new NavidromeError('Navidrome returned an unexpected payload', response.status);
    }
    const inner = envelope.data['subsonic-response'];
    if (inner.status === 'failed') {
      const code = inner.error?.code ?? null;
      if (code === NOT_FOUND_CODE && allowNotFound) return null;
      if (code !== null && AUTH_ERROR_CODES.has(code)) {
        throw new NavidromeError('Navidrome rejected the credentials', response.status, code);
      }
      throw new NavidromeError(`Navidrome reported an error${code !== null ? ` (code ${code})` : ''}`, response.status, code);
    }
    return inner;
  }

  async function resolveAuthMode(): Promise<AuthMode> {
    if (apiKey === '') return 'token';
    if (!hasPassword) return 'apiKey';
    // Both were given: prefer the key, but only when the server says it understands it.
    authModePromise ??= (async (): Promise<AuthMode> => {
      try {
        const inner = await readEnvelope(await send(endpoint('getOpenSubsonicExtensions', {}, null)), false);
        const parsed = ExtensionsPayload.safeParse(inner);
        const advertised = parsed.success && (parsed.data.openSubsonicExtensions ?? []).some((e) => e.name === API_KEY_EXTENSION);
        return advertised ? 'apiKey' : 'token';
      } catch (err) {
        if (err instanceof NavidromeError) return 'token';
        throw err;
      }
    })();
    return authModePromise;
  }

  async function call(
    name: string,
    params: Record<string, string> = {},
    allowNotFound = false,
  ): Promise<Record<string, unknown> | null> {
    ensureConfigured();
    const auth = await resolveAuthMode();
    return readEnvelope(await send(endpoint(name, params, auth)), allowNotFound);
  }

  async function callParsed<T>(
    name: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    params: Record<string, string> = {},
  ): Promise<T> {
    const inner = await call(name, params);
    const parsed = schema.safeParse(inner);
    if (!parsed.success) throw new NavidromeError('Navidrome returned an unexpected payload');
    return parsed.data;
  }

  return {
    isConfigured,

    async health() {
      if (!isConfigured) return false;
      try {
        await call('ping');
        return true;
      } catch (err) {
        if (err instanceof NavidromeError) return false;
        throw err;
      }
    },

    async listAlbums({ type, offset, size }) {
      const take = clamp(size, 1, MAX_PAGE_SIZE - 1);
      const payload = await callParsed('getAlbumList2', AlbumListPayload, {
        type,
        size: String(take + 1),
        offset: String(clamp(offset, 0, 1_000_000)),
      });
      return pageOf(mapAll(payload.albumList2.album, toNavidromeAlbum), take);
    },

    async searchAlbums({ query, offset, size }) {
      const take = clamp(size, 1, MAX_PAGE_SIZE - 1);
      const payload = await callParsed('search3', SearchPayload, {
        query,
        artistCount: '0',
        songCount: '0',
        albumCount: String(take + 1),
        albumOffset: String(clamp(offset, 0, 1_000_000)),
      });
      return pageOf(mapAll(payload.searchResult3.album, toNavidromeAlbum), take);
    },

    async listArtists() {
      const payload = await callParsed('getArtists', ArtistsPayload);
      const rows = (payload.artists.index ?? []).flatMap((group) => group.artist ?? []);
      return mapAll(rows, toNavidromeArtist);
    },

    async searchArtists({ query, offset, size }) {
      const take = clamp(size, 1, MAX_PAGE_SIZE - 1);
      const payload = await callParsed('search3', SearchPayload, {
        query,
        albumCount: '0',
        songCount: '0',
        artistCount: String(take + 1),
        artistOffset: String(clamp(offset, 0, 1_000_000)),
      });
      return pageOf(mapAll(payload.searchResult3.artist, toNavidromeArtist), take);
    },

    async getAlbum(albumId) {
      ensureConfigured();
      const inner = await call('getAlbum', { id: albumId }, true);
      if (inner === null) return null;
      const parsed = AlbumPayload.safeParse(inner);
      if (!parsed.success) throw new NavidromeError('Navidrome returned an unexpected payload');
      const album = toNavidromeAlbum(parsed.data.album);
      if (!album) return null;
      return { album, tracks: mapAll(parsed.data.album.song, toNavidromeTrack) };
    },

    async getArtist(artistId) {
      ensureConfigured();
      const inner = await call('getArtist', { id: artistId }, true);
      if (inner === null) return null;
      const parsed = ArtistPayload.safeParse(inner);
      if (!parsed.success) throw new NavidromeError('Navidrome returned an unexpected payload');
      const artist = toNavidromeArtist(parsed.data.artist);
      if (!artist) return null;
      return { artist, albums: mapAll(parsed.data.artist.album, toNavidromeAlbum) };
    },

    async fetchCover(coverArtId, size) {
      ensureConfigured();
      const auth = await resolveAuthMode();
      const response = await send(
        endpoint('getCoverArt', { id: coverArtId, size: String(clamp(size, 32, 1200)) }, auth),
      );
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new NavidromeError(`Navidrome cover responded with HTTP ${response.status}`, response.status);
      }
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (!contentType.startsWith('image/')) {
        // Subsonic reports a missing cover as a 200 JSON envelope (error 70), not an image.
        await readEnvelope(response, true);
        return null;
      }
      const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
      if (Number.isFinite(declared) && declared > MAX_COVER_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        throw new NavidromeError('Navidrome cover exceeds the maximum allowed size');
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_COVER_BYTES) {
        throw new NavidromeError('Navidrome cover exceeds the maximum allowed size');
      }
      return { buffer, contentType };
    },
  };
}
