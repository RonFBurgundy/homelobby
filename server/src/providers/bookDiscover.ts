import type {
  BookDiscoverItem,
  BookDiscoverResponse,
  BookDiscoverRow,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { passthroughHardcoverLimiter, type HardcoverLimiter } from '../lib/hardcoverLimiter.js';
import { hardcoverGenres, openLibraryGenres } from './bookGenres.js';

const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';
const OPEN_LIBRARY_TRENDING_URL =
  'https://openlibrary.org/trending/weekly.json?limit=24' +
  // `subject` is not in the trending endpoint's default fields.
  '&fields=key,title,author_name,first_publish_year,cover_i,subject';
const OPEN_LIBRARY_SCIFI_URL = 'https://openlibrary.org/subjects/science_fiction.json?limit=20';
const OPEN_LIBRARY_MYSTERY_URL =
  'https://openlibrary.org/subjects/mystery_and_detective_stories.json?limit=20';

const REQUEST_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 30 * 60 * 1000;
/** A response missing rows because something failed is retried soon. */
const PARTIAL_CACHE_TTL_MS = 2 * 60 * 1000;

export interface BookDiscoverLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

export interface CreateBookDiscoverClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: BookDiscoverLogger;
  readonly now?: () => number;
  readonly hardcoverLimiter?: HardcoverLimiter;
}

export interface BookDiscoverProvider {
  getDiscoverRows(): Promise<BookDiscoverResponse>;
}

interface HardcoverFetchResult {
  readonly rows: BookDiscoverRow[];
  /** True when a query failed, so rows may be missing. */
  readonly partial: boolean;
}

interface RawHardcoverContribution {
  readonly author?: {
    readonly name?: string | null;
  } | null;
}

interface RawHardcoverEdition {
  readonly isbn_13?: string | null;
  readonly isbn_10?: string | null;
}

interface RawHardcoverBookSeries {
  readonly position?: number | null;
  readonly series?: {
    readonly name?: string | null;
  } | null;
}

interface RawHardcoverBook {
  readonly id?: string | number;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly release_year?: number | null;
  readonly rating?: number | null;
  readonly image?: {
    readonly url?: string | null;
  } | null;
  readonly contributions?: readonly RawHardcoverContribution[] | null;
  readonly authors?: readonly string[] | null;
  readonly editions?: readonly RawHardcoverEdition[] | null;
  readonly book_series?: readonly RawHardcoverBookSeries[] | null;
  readonly cached_tags?: unknown;
}

interface RawHardcoverGraphqlResponse {
  readonly data?: {
    readonly trending?: readonly RawHardcoverBook[] | null;
    readonly new_releases?: readonly RawHardcoverBook[] | null;
    readonly scifi_fantasy?: readonly RawHardcoverBook[] | null;
    readonly mystery_thriller?: readonly RawHardcoverBook[] | null;
    readonly popular_audiobooks?: readonly RawHardcoverBook[] | null;
    readonly new_audiobooks?: readonly RawHardcoverBook[] | null;
  } | null;
  readonly errors?: ReadonlyArray<{ readonly message?: string }> | null;
}

interface RawOpenLibraryAuthor {
  readonly name?: string;
}

interface RawOpenLibraryWork {
  readonly key?: string;
  readonly title?: string;
  readonly author_name?: readonly string[];
  readonly authors?: readonly RawOpenLibraryAuthor[];
  readonly first_publish_year?: number;
  readonly cover_i?: number;
  readonly cover_id?: number;
  readonly isbn?: readonly string[];
  readonly ratings_average?: number;
  readonly subject?: readonly string[];
  readonly subjects?: readonly string[];
}

interface RawOpenLibraryListResponse {
  readonly works?: readonly RawOpenLibraryWork[];
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toSafeYear(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const int = Math.trunc(value);
  return int >= 1000 && int <= 2100 ? int : null;
}

function toSafeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function deduplicateItems(items: readonly BookDiscoverItem[]): BookDiscoverItem[] {
  const seen = new Set<string>();
  const result: BookDiscoverItem[] = [];
  for (const item of items) {
    const key = normalizeTitleKey(item.title);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(item);
  }
  return result;
}

type HardcoverRowKey = 'trending' | 'new_releases' | 'scifi_fantasy' | 'mystery_thriller';

interface HardcoverRowSpec {
  readonly key: HardcoverRowKey;
  readonly title: string;
  readonly where: string;
  readonly limit: number;
}

/**
 * Genre filter on the denormalized `cached_tags` JSON. Do not filter through
 * `taggings.tag.tag`: live on 2026-12-31 that took 15 s (HTTP 408) for Sci-Fi/Fantasy and
 * 7 s for Mystery/Thriller, against 280 ms and 160 ms for this shape.
 */
function cachedGenreFilter(genres: readonly string[]): string {
  const clauses = genres.map(
    (genre) => `{ cached_tags: { _contains: { Genre: [{ tag: "${genre}" }] } } }`,
  );
  return `_or: [${clauses.join(', ')}]`;
}

function hardcoverRowSpecs(currentYear: number): readonly HardcoverRowSpec[] {
  return [
    { key: 'trending', title: 'Trending Books', where: '', limit: 20 },
    {
      key: 'new_releases',
      title: 'New Releases',
      where: `release_year: { _gte: ${currentYear - 1} }`,
      limit: 18,
    },
    {
      key: 'scifi_fantasy',
      title: 'Sci-Fi & Fantasy',
      where: cachedGenreFilter(['Science Fiction', 'Fantasy']),
      limit: 18,
    },
    {
      key: 'mystery_thriller',
      title: 'Mystery & Thriller',
      where: cachedGenreFilter(['Mystery', 'Thriller']),
      limit: 18,
    },
  ];
}

/** One query per row, so a slow row cannot time out the others. */
function buildHardcoverRowQuery(spec: HardcoverRowSpec): string {
  return `
    query BookDiscoverRow {
      ${spec.key}: books(
        where: {
          ${spec.where}
          image: { url: { _is_null: false } }
        }
        order_by: { users_count: desc }
        limit: ${spec.limit}
      ) {
        id
        title
        description
        release_year
        rating
        cached_tags
        image { url }
        contributions(limit: 5) {
          author { name }
        }
        editions(limit: 1) {
          isbn_13
          isbn_10
        }
        book_series(limit: 1) {
          position
          series { name }
        }
      }
    }
  `;
}

function buildHardcoverAudiobookQuery(currentYear: number): string {
  const minReleaseYear = currentYear - 1;
  return `
    query BookDiscoverAudiobookRows {
      popular_audiobooks: books(
        where: {
          editions: { reading_format_id: { _eq: 2 } }
          image: { url: { _is_null: false } }
        }
        order_by: { users_count: desc }
        limit: 20
      ) {
        id
        title
        description
        release_year
        rating
        cached_tags
        image { url }
        contributions(limit: 5) {
          author { name }
        }
        editions(limit: 1) {
          isbn_13
          isbn_10
        }
        book_series(limit: 1) {
          position
          series { name }
        }
      }
      new_audiobooks: books(
        where: {
          release_year: { _gte: ${minReleaseYear} }
          editions: { reading_format_id: { _eq: 2 } }
          image: { url: { _is_null: false } }
        }
        order_by: { users_count: desc }
        limit: 18
      ) {
        id
        title
        description
        release_year
        rating
        cached_tags
        image { url }
        contributions(limit: 5) {
          author { name }
        }
        editions(limit: 1) {
          isbn_13
          isbn_10
        }
        book_series(limit: 1) {
          position
          series { name }
        }
      }
    }
  `;
}

function mapHardcoverBook(raw: RawHardcoverBook): BookDiscoverItem | null {
  const title = cleanText(raw.title);
  if (!title) {
    return null;
  }

  const rawId =
    typeof raw.id === 'number' && Number.isFinite(raw.id)
      ? String(raw.id)
      : cleanText(typeof raw.id === 'string' ? raw.id : null);
  const id = rawId ? `hardcover:${rawId}` : `hardcover:${normalizeTitleKey(title)}`;

  const contributionAuthors = (raw.contributions ?? [])
    .map((entry) => cleanText(entry.author?.name))
    .filter((name): name is string => name !== null);
  const fallbackAuthors = (raw.authors ?? [])
    .map((name) => cleanText(name))
    .filter((name): name is string => name !== null);
  const authors = Array.from(
    new Set(contributionAuthors.length > 0 ? contributionAuthors : fallbackAuthors),
  );

  const edition = raw.editions?.[0];
  const isbn = cleanText(edition?.isbn_13) ?? cleanText(edition?.isbn_10);
  const seriesEntry = raw.book_series?.[0];

  return {
    id,
    title,
    authors,
    year: toSafeYear(raw.release_year),
    coverUrl: cleanText(raw.image?.url),
    description: cleanText(raw.description),
    rating: toSafeNumber(raw.rating),
    isbn,
    seriesName: cleanText(seriesEntry?.series?.name),
    seriesPosition: toSafeNumber(seriesEntry?.position),
    provider: 'hardcover',
    genres: hardcoverGenres(raw.cached_tags),
  };
}

function mapOpenLibraryWork(raw: RawOpenLibraryWork): BookDiscoverItem | null {
  const title = cleanText(raw.title);
  if (!title) {
    return null;
  }

  const key = cleanText(raw.key);
  const id = key ? `openlibrary:${key}` : `openlibrary:${normalizeTitleKey(title)}`;

  const authorNames = (raw.author_name ?? [])
    .map((name) => cleanText(name))
    .filter((name): name is string => name !== null);
  const objectAuthors = (raw.authors ?? [])
    .map((author) => cleanText(author.name))
    .filter((name): name is string => name !== null);
  const authors = Array.from(new Set(authorNames.length > 0 ? authorNames : objectAuthors));

  const coverId =
    typeof raw.cover_i === 'number' && Number.isFinite(raw.cover_i) && raw.cover_i > 0
      ? Math.trunc(raw.cover_i)
      : typeof raw.cover_id === 'number' && Number.isFinite(raw.cover_id) && raw.cover_id > 0
        ? Math.trunc(raw.cover_id)
        : null;

  const isbn =
    (raw.isbn ?? [])
      .map((entry) => cleanText(entry))
      .find((entry): entry is string => entry !== null) ?? null;

  return {
    id,
    title,
    authors,
    year: toSafeYear(raw.first_publish_year),
    coverUrl: coverId !== null ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : null,
    description: null,
    rating: toSafeNumber(raw.ratings_average),
    isbn,
    seriesName: null,
    seriesPosition: null,
    provider: 'openlibrary',
    genres: openLibraryGenres(raw.subject ?? raw.subjects),
  };
}

function buildRow(
  key: string,
  title: string,
  items: readonly BookDiscoverItem[],
): BookDiscoverRow | null {
  const deduped = deduplicateItems(items);
  if (deduped.length === 0) {
    return null;
  }
  return {
    key,
    title,
    items: deduped,
  };
}

export function createBookDiscoverClient(
  options: CreateBookDiscoverClientOptions,
): BookDiscoverProvider {
  const { config, logger } = options;
  const fetchFn = options.fetchImpl ?? fetch;
  const nowFn = options.now ?? (() => Date.now());
  const limiter = options.hardcoverLimiter ?? passthroughHardcoverLimiter;
  const canRequest = config.shelfmarkUrl.trim().length > 0;

  let cachedResponse: BookDiscoverResponse | null = null;
  let cachedAtMs = 0;
  let cachedTtlMs = CACHE_TTL_MS;

  async function postHardcover(
    token: string,
    query: string,
  ): Promise<RawHardcoverGraphqlResponse['data']> {
    const authHeader = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
    const response = await limiter.run(() =>
      fetchFn(HARDCOVER_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    );

    if (!response.ok) {
      throw new Error(`Hardcover GraphQL returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as RawHardcoverGraphqlResponse;
    if (payload.errors && payload.errors.length > 0 && !payload.data) {
      const firstError = payload.errors[0]?.message ?? 'GraphQL error';
      throw new Error(`Hardcover GraphQL error: ${firstError}`);
    }
    return payload.data;
  }

  async function fetchHardcoverRows(): Promise<HardcoverFetchResult | null> {
    const token = config.hardcoverApiToken.trim();
    if (!token) {
      return null;
    }

    const currentYear = new Date(nowFn()).getUTCFullYear();
    const specs = hardcoverRowSpecs(currentYear);
    const settled = await Promise.allSettled(
      specs.map(async (spec) => {
        const data = await postHardcover(token, buildHardcoverRowQuery(spec));
        // Neither data nor errors is a failed row, not an empty one.
        if (!data) {
          throw new Error('Hardcover GraphQL returned no data');
        }
        return buildRow(
          spec.key,
          spec.title,
          (data[spec.key] ?? [])
            .map(mapHardcoverBook)
            .filter((item): item is BookDiscoverItem => item !== null),
        );
      }),
    );

    const rows: BookDiscoverRow[] = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        if (outcome.value !== null) {
          rows.push(outcome.value);
        }
      } else {
        logger?.warn(
          {
            rowKey: specs[index]?.key ?? 'unknown',
            err: outcome.reason instanceof Error ? outcome.reason.message : 'Unknown error',
          },
          'Hardcover discover row fetch failed',
        );
      }
    });
    return { rows, partial: settled.some((outcome) => outcome.status === 'rejected') };
  }

  async function fetchHardcoverAudiobookRows(): Promise<HardcoverFetchResult> {
    const token = config.hardcoverApiToken.trim();
    if (!token) {
      return { rows: [], partial: false };
    }
    try {
      const currentYear = new Date(nowFn()).getUTCFullYear();
      const data = await postHardcover(token, buildHardcoverAudiobookQuery(currentYear));
      if (!data) {
        return { rows: [], partial: true };
      }
      const toItems = (raw: readonly RawHardcoverBook[] | null | undefined): BookDiscoverItem[] =>
        (raw ?? [])
          .map(mapHardcoverBook)
          .filter((item): item is BookDiscoverItem => item !== null);
      const rows = [
        buildRow('audiobooks_popular', 'Popular Audiobooks', toItems(data.popular_audiobooks)),
        buildRow(
          'audiobooks_new_releases',
          'New Audiobook Releases',
          toItems(data.new_audiobooks),
        ),
      ];
      return {
        rows: rows.filter((row): row is BookDiscoverRow => row !== null),
        partial: false,
      };
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error' },
        'Hardcover audiobook discover failed; audiobook rows omitted',
      );
      return { rows: [], partial: true };
    }
  }

  async function fetchOpenLibraryRow(
    key: string,
    title: string,
    url: string,
  ): Promise<BookDiscoverRow | null> {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Open Library returned HTTP ${response.status} for ${key}`);
    }

    const payload = (await response.json()) as RawOpenLibraryListResponse;
    const mapped = (payload.works ?? [])
      .map(mapOpenLibraryWork)
      .filter((item): item is BookDiscoverItem => item !== null);

    // Prioritize items with cover art while keeping fallback items if needed
    const prioritized = [
      ...mapped.filter((item) => item.coverUrl !== null),
      ...mapped.filter((item) => item.coverUrl === null),
    ];

    return buildRow(key, title, prioritized);
  }

  async function fetchOpenLibraryRows(): Promise<BookDiscoverRow[]> {
    const specs = [
      { key: 'trending', title: 'Trending Books', url: OPEN_LIBRARY_TRENDING_URL },
      { key: 'scifi_fantasy', title: 'Sci-Fi & Fantasy', url: OPEN_LIBRARY_SCIFI_URL },
      { key: 'mystery_thriller', title: 'Mystery & Thriller', url: OPEN_LIBRARY_MYSTERY_URL },
    ] as const;

    const settled = await Promise.allSettled(
      specs.map((spec) => fetchOpenLibraryRow(spec.key, spec.title, spec.url)),
    );

    const rows: BookDiscoverRow[] = [];
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i];
      if (!outcome) {
        continue;
      }
      if (outcome.status === 'fulfilled') {
        if (outcome.value !== null) {
          rows.push(outcome.value);
        }
      } else {
        logger?.warn(
          {
            rowKey: specs[i]?.key ?? 'unknown',
            err: outcome.reason instanceof Error ? outcome.reason.message : 'Unknown error',
          },
          'Open Library discover row fetch failed',
        );
      }
    }
    return rows;
  }

  function hasNonEmptyRows(response: BookDiscoverResponse): boolean {
    return response.rows.some((row) => row.items.length > 0);
  }

  /** The load every caller that missed the cache is waiting on. */
  let pending: Promise<BookDiscoverResponse> | null = null;

  async function loadDiscoverRows(): Promise<BookDiscoverResponse> {
    if (config.hardcoverApiToken.trim().length > 0) {
      try {
        const [bookSettled, audiobooks] = await Promise.all([
          fetchHardcoverRows().then(
            (rows) => ({ ok: true as const, rows }),
            (err: unknown) => ({ ok: false as const, err }),
          ),
          fetchHardcoverAudiobookRows(),
        ]);
        if (!bookSettled.ok) {
          throw bookSettled.err;
        }
        const books = bookSettled.rows;
        if (books && books.rows.some((row) => row.items.length > 0)) {
          const result: BookDiscoverResponse = {
            configured: true,
            provider: 'hardcover',
            canRequest,
            rows: books.rows,
            audiobookRows: audiobooks.rows,
          };
          cachedResponse = result;
          cachedAtMs = nowFn();
          cachedTtlMs = books.partial || audiobooks.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS;
          return result;
        }
        logger?.warn({}, 'Hardcover discover returned zero rows; falling back to Open Library');
      } catch (err) {
        logger?.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Hardcover discover failed; falling back to Open Library',
        );
      }
    }

    const openLibraryRows = await fetchOpenLibraryRows();
    const fallbackResult: BookDiscoverResponse = {
      configured: true,
      provider: 'openlibrary',
      canRequest,
      rows: openLibraryRows,
      audiobookRows: [],
    };
    if (hasNonEmptyRows(fallbackResult)) {
      cachedResponse = fallbackResult;
      cachedAtMs = nowFn();
      // With a token configured, reaching Open Library means Hardcover did not deliver.
      cachedTtlMs =
        config.hardcoverApiToken.trim().length > 0 ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS;
    }
    return fallbackResult;
  }

  return {
    getDiscoverRows(): Promise<BookDiscoverResponse> {
      if (
        cachedResponse !== null &&
        hasNonEmptyRows(cachedResponse) &&
        nowFn() - cachedAtMs < cachedTtlMs
      ) {
        return Promise.resolve(cachedResponse);
      }
      pending ??= loadDiscoverRows().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
