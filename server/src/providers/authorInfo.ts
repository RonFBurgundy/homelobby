import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { passthroughHardcoverLimiter, type HardcoverLimiter } from '../lib/hardcoverLimiter.js';
import { authorMatchKey } from './authorNames.js';

const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';
const HARDCOVER_AUTHOR_PAGE = 'https://hardcover.app/authors/';
const OPEN_LIBRARY_BASE = 'https://openlibrary.org';
const OPEN_LIBRARY_COVERS = 'https://covers.openlibrary.org';

const REQUEST_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Results obtained while an upstream was failing are kept briefly so they can recover. */
const DEGRADED_CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const MAX_SEARCH_HITS = 5;
const MAX_BOOKS = 60;

const HARDCOVER_SEARCH_QUERY = `
  query AuthorSearch($query: String!) {
    search(query: $query, query_type: "Author", per_page: ${MAX_SEARCH_HITS}) {
      results
    }
  }
`;

const HARDCOVER_AUTHOR_QUERY = `
  query AuthorByName($name: String!) {
    authors(where: { name: { _eq: $name } }, order_by: { books_count: desc }, limit: 1) {
      name
      bio
      image { url }
      slug
      born_date
      death_date
      contributions(limit: ${MAX_BOOKS}, order_by: { book: { users_count: desc } }) {
        contribution
        book {
          id
          title
          release_year
          image { url }
          editions(limit: 1) { isbn_13 isbn_10 }
        }
      }
    }
  }
`;

export interface AuthorSearchHit {
  readonly name: string;
  readonly imageUrl: string | null;
  readonly knownFor: string | null;
}

export interface AuthorBook {
  readonly title: string;
  readonly year: number | null;
  readonly coverUrl: string | null;
  readonly isbn: string | null;
  /** `hardcover:<id>` or `openlibrary:/works/<OLID>`, the same ids book discovery uses. */
  readonly externalId: string;
}

export interface AuthorProfile {
  readonly name: string;
  readonly bio: string | null;
  readonly imageUrl: string | null;
  readonly born: string | null;
  readonly died: string | null;
  readonly url: string | null;
  readonly source: 'hardcover' | 'openlibrary';
  readonly isAuthor: boolean;
  readonly books: readonly AuthorBook[];
}

export interface AuthorInfoClient {
  searchAuthors(query: string): Promise<AuthorSearchHit[]>;
  getAuthor(name: string): Promise<AuthorProfile | null>;
}

export interface AuthorInfoLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateAuthorInfoClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly log: AuthorInfoLogger;
  readonly now?: () => number;
  readonly hardcoverLimiter?: HardcoverLimiter;
}

const optionalText = z.string().nullish().catch(null);
const imageSchema = z.object({ url: optionalText }).nullish().catch(null);
const looseList = z.array(z.unknown()).nullish().catch(null);

const hardcoverSearchSchema = z.object({
  search: z.object({
    results: z.object({ hits: z.array(z.unknown()) }),
  }),
});

const hardcoverHitSchema = z.object({
  document: z.object({
    name: z.string(),
    image: imageSchema,
    books: looseList,
    is_author: z.boolean().nullish().catch(null),
    roles: z.array(optionalText).nullish().catch(null),
    contributions: z
      .array(z.object({ contribution: optionalText }))
      .nullish()
      .catch(null),
  }),
});

const hardcoverAuthorsSchema = z.object({ authors: z.array(z.unknown()) });

const hardcoverAuthorSchema = z.object({
  name: z.string(),
  bio: optionalText,
  image: imageSchema,
  slug: optionalText,
  born_date: optionalText,
  death_date: optionalText,
  contributions: looseList,
});

const hardcoverContributionSchema = z.object({
  contribution: optionalText,
  book: z
    .object({
      id: z.union([z.number(), z.string()]),
      title: z.string(),
      release_year: z.number().nullish().catch(null),
      image: imageSchema,
      editions: z
        .array(z.object({ isbn_13: optionalText, isbn_10: optionalText }))
        .nullish()
        .catch(null),
    })
    .nullable(),
});

const openLibrarySearchSchema = z.object({ docs: z.array(z.unknown()) });

const openLibraryDocSchema = z.object({
  key: z.string(),
  name: z.string(),
  top_work: optionalText,
  work_count: z.number().nullish().catch(null),
});

const openLibraryAuthorSchema = z.object({
  name: z.string(),
  bio: z
    .union([z.string(), z.object({ value: z.string() })])
    .nullish()
    .catch(null),
  birth_date: optionalText,
  death_date: optionalText,
  photos: looseList,
});

const openLibraryWorksSchema = z.object({ entries: z.array(z.unknown()) });

const openLibraryWorkSchema = z.object({
  key: z.string(),
  title: z.string(),
  covers: looseList,
  first_publish_date: optionalText,
});

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function httpsUrl(value: string | null | undefined): string | null {
  const trimmed = text(value);
  if (trimmed === null) return null;
  try {
    return new URL(trimmed).protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

function year(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 2100
    ? value
    : null;
}

function parseEach<S extends z.ZodTypeAny>(schema: S, items: readonly unknown[]): z.output<S>[] {
  const result: z.output<S>[] = [];
  for (const item of items) {
    const parsed = schema.safeParse(item);
    if (parsed.success) result.push(parsed.data as z.output<S>);
  }
  return result;
}

function olid(key: string): string | null {
  const match = /^(?:\/authors\/)?(OL\d+A)$/.exec(key);
  return match?.[1] ?? null;
}

function isAuthorContribution(contribution: string | null | undefined): boolean {
  const normalized = text(contribution);
  return normalized === null || normalized.toLowerCase() === 'author';
}

function hitRoleStatus(
  doc: z.infer<typeof hardcoverHitSchema>['document'],
): 'author' | 'non-author' | 'unknown' {
  if (typeof doc.is_author === 'boolean') {
    return doc.is_author ? 'author' : 'non-author';
  }
  if (doc.roles && doc.roles.length > 0) {
    return doc.roles.some((role) => isAuthorContribution(role)) ? 'author' : 'non-author';
  }
  if (doc.contributions && doc.contributions.length > 0) {
    return doc.contributions.some((c) => isAuthorContribution(c.contribution))
      ? 'author'
      : 'non-author';
  }
  return 'unknown';
}

interface Outcome<T> {
  readonly value: T;
  /** True when some upstream failed while producing the value. */
  readonly degraded: boolean;
}

export function createAuthorInfoClient(options: CreateAuthorInfoClientOptions): AuthorInfoClient {
  const { config, log } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const token = config.hardcoverApiToken.trim();
  const limiter = options.hardcoverLimiter ?? passthroughHardcoverLimiter;

  const searchCache = new Map<string, { value: AuthorSearchHit[]; expiresAt: number }>();
  const authorCache = new Map<string, { value: AuthorProfile | null; expiresAt: number }>();

  function errorText(err: unknown): string {
    const message = err instanceof Error ? err.message : 'Unknown error';
    const secret = token.replace(/^Bearer\s+/i, '');
    return secret.length > 0 ? message.split(secret).join('[redacted]') : message;
  }

  async function cached<T>(
    cache: Map<string, { value: T; expiresAt: number }>,
    key: string,
    load: () => Promise<Outcome<T>>,
  ): Promise<T> {
    const hit = cache.get(key);
    if (hit && now() < hit.expiresAt) return hit.value;
    const outcome = await load();
    cache.delete(key);
    if (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, {
      value: outcome.value,
      expiresAt: now() + (outcome.degraded ? DEGRADED_CACHE_TTL_MS : CACHE_TTL_MS),
    });
    return outcome.value;
  }

  async function postHardcover(query: string, variables: Record<string, string>): Promise<unknown> {
    const response = await limiter.run(() =>
      fetchImpl(HARDCOVER_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    );
    if (!response.ok) {
      throw new Error(`Hardcover GraphQL returned HTTP ${response.status}`);
    }
    const payload = z
      .object({
        data: z.unknown().optional(),
        errors: z.array(z.object({ message: optionalText })).nullish().catch(null),
      })
      .parse(await response.json());
    if (payload.errors && payload.errors.length > 0 && !payload.data) {
      throw new Error(`Hardcover GraphQL error: ${payload.errors[0]?.message ?? 'unknown'}`);
    }
    return payload.data;
  }

  async function getOpenLibrary(path: string): Promise<unknown> {
    const response = await fetchImpl(`${OPEN_LIBRARY_BASE}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': `${config.appName}/1.0` },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Open Library returned HTTP ${response.status}`);
    }
    return response.json();
  }

  async function searchHardcover(
    query: string,
  ): Promise<{ hits: AuthorSearchHit[]; hadRawHits: boolean }> {
    const parsed = hardcoverSearchSchema.safeParse(
      await postHardcover(HARDCOVER_SEARCH_QUERY, { query }),
    );
    if (!parsed.success) return { hits: [], hadRawHits: false };
    const rawHits = parseEach(hardcoverHitSchema, parsed.data.search.results.hits).slice(
      0,
      MAX_SEARCH_HITS,
    );
    const resolved = await Promise.all(
      rawHits.map(async ({ document }): Promise<AuthorSearchHit | null> => {
        const name = text(document.name);
        if (name === null) return null;
        const roleStatus = hitRoleStatus(document);
        if (roleStatus === 'non-author') return null;
        if (roleStatus === 'unknown') {
          const profile = await getAuthor(name);
          if (!profile?.isAuthor) return null;
        }
        const known = (document.books ?? []).filter((b): b is string => typeof b === 'string');
        return {
          name,
          imageUrl: httpsUrl(document.image?.url),
          knownFor: text(known.slice(0, 3).join(', ')),
        };
      }),
    );
    return {
      hits: resolved.filter((hit): hit is AuthorSearchHit => hit !== null),
      hadRawHits: rawHits.length > 0,
    };
  }

  async function openLibraryDocs(query: string): Promise<z.infer<typeof openLibraryDocSchema>[]> {
    const parsed = openLibrarySearchSchema.safeParse(
      await getOpenLibrary(`/search/authors.json?q=${encodeURIComponent(query)}`),
    );
    return parsed.success ? parseEach(openLibraryDocSchema, parsed.data.docs) : [];
  }

  async function searchOpenLibrary(query: string): Promise<AuthorSearchHit[]> {
    const docs = await openLibraryDocs(query);
    return docs
      .filter((doc) => (doc.work_count ?? 0) > 0)
      .slice(0, MAX_SEARCH_HITS)
      .flatMap((doc) => {
        const name = text(doc.name);
        const id = olid(doc.key);
        if (name === null) return [];
        return [
          {
            name,
            // default=false makes a missing photo a 404 instead of a blank image.
            imageUrl: id ? `${OPEN_LIBRARY_COVERS}/a/olid/${id}-M.jpg?default=false` : null,
            knownFor: text(doc.top_work),
          },
        ];
      });
  }

  async function authorFromHardcover(name: string): Promise<AuthorProfile | null> {
    const parsed = hardcoverAuthorsSchema.safeParse(
      await postHardcover(HARDCOVER_AUTHOR_QUERY, { name }),
    );
    if (!parsed.success) return null;
    const author = parseEach(hardcoverAuthorSchema, parsed.data.authors)[0];
    if (!author) return null;

    const books: AuthorBook[] = parseEach(
      hardcoverContributionSchema,
      author.contributions ?? [],
    ).flatMap(({ contribution, book }) => {
      if (book === null || !isAuthorContribution(contribution)) return [];
      const title = text(book.title);
      if (title === null) return [];
      const edition = book.editions?.[0];
      return [
        {
          title,
          year: year(book.release_year),
          coverUrl: httpsUrl(book.image?.url),
          isbn: text(edition?.isbn_13) ?? text(edition?.isbn_10),
          externalId: `hardcover:${String(book.id)}`,
        },
      ];
    });
    const slug = text(author.slug);
    return {
      name: author.name.trim() || name,
      bio: text(author.bio),
      imageUrl: httpsUrl(author.image?.url),
      born: text(author.born_date),
      died: text(author.death_date),
      url: slug ? `${HARDCOVER_AUTHOR_PAGE}${encodeURIComponent(slug)}` : null,
      source: 'hardcover',
      isAuthor: books.length > 0,
      books,
    };
  }

  async function worksFromOpenLibrary(id: string): Promise<AuthorBook[]> {
    const parsed = openLibraryWorksSchema.safeParse(
      await getOpenLibrary(`/authors/${id}/works.json?limit=${MAX_BOOKS}`),
    );
    if (!parsed.success) return [];
    return parseEach(openLibraryWorkSchema, parsed.data.entries).flatMap((work) => {
      const title = text(work.title);
      if (title === null || !/^\/works\/OL\d+W$/.test(work.key)) return [];
      const cover = (work.covers ?? []).find((c): c is number => typeof c === 'number' && c > 0);
      const published = /\d{4}/.exec(work.first_publish_date ?? '')?.[0];
      return [
        {
          title,
          year: published ? year(Number(published)) : null,
          coverUrl: cover !== undefined ? `${OPEN_LIBRARY_COVERS}/b/id/${cover}-M.jpg` : null,
          isbn: null,
          externalId: `openlibrary:${work.key}`,
        },
      ];
    });
  }

  async function authorFromOpenLibrary(name: string): Promise<Outcome<AuthorProfile | null>> {
    const wanted = authorMatchKey(name);
    // Only an exact name match: showing a different person's biography is worse than none.
    const doc = (await openLibraryDocs(name))
      .filter((d) => authorMatchKey(d.name) === wanted && olid(d.key) !== null)
      .sort((a, b) => (b.work_count ?? 0) - (a.work_count ?? 0))[0];
    const id = doc ? olid(doc.key) : null;
    if (!doc || !id) return { value: null, degraded: false };

    const [profileResult, worksResult] = await Promise.allSettled([
      getOpenLibrary(`/authors/${id}.json`),
      worksFromOpenLibrary(id),
    ]);
    for (const result of [profileResult, worksResult]) {
      if (result.status === 'rejected') {
        log.warn({ err: errorText(result.reason) }, 'Open Library author lookup failed');
      }
    }
    if (profileResult.status === 'rejected' && worksResult.status === 'rejected') {
      throw new Error('Open Library author lookup failed');
    }
    const parsed =
      profileResult.status === 'fulfilled'
        ? openLibraryAuthorSchema.safeParse(profileResult.value)
        : null;
    const profile = parsed?.success ? parsed.data : null;
    const hasPhoto = (profile?.photos ?? []).some((p) => typeof p === 'number' && p > 0);
    const bio = typeof profile?.bio === 'string' ? profile.bio : profile?.bio?.value;
    const books = worksResult.status === 'fulfilled' ? worksResult.value : [];
    return {
      value: {
        name: text(profile?.name) ?? doc.name,
        bio: text(bio),
        imageUrl: hasPhoto ? `${OPEN_LIBRARY_COVERS}/a/olid/${id}-L.jpg` : null,
        born: text(profile?.birth_date),
        died: text(profile?.death_date),
        url: `${OPEN_LIBRARY_BASE}/authors/${id}`,
        source: 'openlibrary',
        isAuthor: books.length > 0,
        books,
      },
      degraded: profileResult.status === 'rejected' || worksResult.status === 'rejected',
    };
  }

  function getAuthor(name: string): Promise<AuthorProfile | null> {
    const wanted = name.trim();
    if (wanted.length === 0) return Promise.resolve(null);
    return cached(authorCache, wanted, async () => {
      let degraded = false;
      if (token.length > 0) {
        try {
          const profile = await authorFromHardcover(wanted);
          if (profile) return { value: profile, degraded };
        } catch (err) {
          degraded = true;
          log.warn({ err: errorText(err) }, 'Hardcover author lookup failed');
        }
      }
      const fallback = await authorFromOpenLibrary(wanted);
      return { value: fallback.value, degraded: degraded || fallback.degraded };
    });
  }

  return {
    searchAuthors(query) {
      const q = query.trim();
      if (q.length === 0) return Promise.resolve([]);
      return cached(searchCache, q.toLowerCase(), async () => {
        let degraded = false;
        if (token.length > 0) {
          try {
            const { hits, hadRawHits } = await searchHardcover(q);
            if (hits.length > 0 || hadRawHits) {
              return { value: hits.slice(0, MAX_SEARCH_HITS), degraded };
            }
          } catch (err) {
            degraded = true;
            log.warn({ err: errorText(err) }, 'Hardcover author search failed');
          }
        }
        return { value: await searchOpenLibrary(q), degraded };
      });
    },

    getAuthor,
  };
}
