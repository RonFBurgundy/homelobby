import type {
  BookDiscoverItem,
  BookDiscoverResponse,
  BookDiscoverRow,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';

const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';
const OPEN_LIBRARY_TRENDING_URL = 'https://openlibrary.org/trending/weekly.json?limit=24';
const OPEN_LIBRARY_SCIFI_URL = 'https://openlibrary.org/subjects/science_fiction.json?limit=20';
const OPEN_LIBRARY_MYSTERY_URL =
  'https://openlibrary.org/subjects/mystery_and_detective_stories.json?limit=20';

const REQUEST_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 30 * 60 * 1000;

export interface BookDiscoverLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

export interface CreateBookDiscoverClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: BookDiscoverLogger;
  readonly now?: () => number;
}

export interface BookDiscoverProvider {
  getDiscoverRows(): Promise<BookDiscoverResponse>;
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

function buildHardcoverQuery(currentYear: number): string {
  const minReleaseYear = currentYear - 1;
  return `
    query BookDiscoverRows {
      trending: books(
        order_by: { users_count: desc }
        where: { image: { url: { _is_null: false } } }
        limit: 20
      ) {
        id
        title
        description
        release_year
        rating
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
      new_releases: books(
        where: {
          release_year: { _gte: ${minReleaseYear} }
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
      scifi_fantasy: books(
        where: {
          taggings: { tag: { tag: { _in: ["Science Fiction", "Fantasy"] } } }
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
      mystery_thriller: books(
        where: {
          taggings: { tag: { tag: { _in: ["Mystery", "Thriller"] } } }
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
  const canRequest = config.shelfmarkUrl.trim().length > 0;

  let cachedResponse: BookDiscoverResponse | null = null;
  let cachedAtMs = 0;

  async function postHardcover(
    token: string,
    query: string,
  ): Promise<RawHardcoverGraphqlResponse['data']> {
    const authHeader = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
    const response = await fetchFn(HARDCOVER_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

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

  async function fetchHardcoverRows(): Promise<BookDiscoverRow[] | null> {
    const token = config.hardcoverApiToken.trim();
    if (!token) {
      return null;
    }

    const currentYear = new Date(nowFn()).getUTCFullYear();
    const data = await postHardcover(token, buildHardcoverQuery(currentYear));
    if (!data) {
      return [];
    }

    const candidates: Array<BookDiscoverRow | null> = [
      buildRow(
        'trending',
        'Trending Books',
        (data.trending ?? [])
          .map(mapHardcoverBook)
          .filter((item): item is BookDiscoverItem => item !== null),
      ),
      buildRow(
        'new_releases',
        'New Releases',
        (data.new_releases ?? [])
          .map(mapHardcoverBook)
          .filter((item): item is BookDiscoverItem => item !== null),
      ),
      buildRow(
        'scifi_fantasy',
        'Sci-Fi & Fantasy',
        (data.scifi_fantasy ?? [])
          .map(mapHardcoverBook)
          .filter((item): item is BookDiscoverItem => item !== null),
      ),
      buildRow(
        'mystery_thriller',
        'Mystery & Thriller',
        (data.mystery_thriller ?? [])
          .map(mapHardcoverBook)
          .filter((item): item is BookDiscoverItem => item !== null),
      ),
    ];

    return candidates.filter((row): row is BookDiscoverRow => row !== null);
  }

  async function fetchHardcoverAudiobookRows(): Promise<BookDiscoverRow[]> {
    const token = config.hardcoverApiToken.trim();
    if (!token) {
      return [];
    }
    try {
      const currentYear = new Date(nowFn()).getUTCFullYear();
      const data = await postHardcover(token, buildHardcoverAudiobookQuery(currentYear));
      if (!data) {
        return [];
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
      return rows.filter((row): row is BookDiscoverRow => row !== null);
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error' },
        'Hardcover audiobook discover failed; audiobook rows omitted',
      );
      return [];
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

  return {
    async getDiscoverRows(): Promise<BookDiscoverResponse> {
      const currentMs = nowFn();
      if (
        cachedResponse !== null &&
        hasNonEmptyRows(cachedResponse) &&
        currentMs - cachedAtMs < CACHE_TTL_MS
      ) {
        return cachedResponse;
      }

      if (config.hardcoverApiToken.trim().length > 0) {
        try {
          const [bookSettled, audiobookRows] = await Promise.all([
            fetchHardcoverRows().then(
              (rows) => ({ ok: true as const, rows }),
              (err: unknown) => ({ ok: false as const, err }),
            ),
            fetchHardcoverAudiobookRows(),
          ]);
          if (!bookSettled.ok) {
            throw bookSettled.err;
          }
          const hardcoverRows = bookSettled.rows;
          if (hardcoverRows && hardcoverRows.some((row) => row.items.length > 0)) {
            const result: BookDiscoverResponse = {
              configured: true,
              provider: 'hardcover',
              canRequest,
              rows: hardcoverRows,
              audiobookRows,
            };
            cachedResponse = result;
            cachedAtMs = nowFn();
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
      }
      return fallbackResult;
    },
  };
}
