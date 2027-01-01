import {
  BookFormatSchema,
  type BookCollectionKind,
  type BookCollectionsResponse,
  type BookCollectionSummary,
  type BookDownloadFormat,
  type BookFeed,
  type BookItem,
  type BooksListResponse,
  type BookFormat,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { readImageDimensions } from '../lib/imageDimensions.js';
import { validateServiceUrl } from '../security/ssrf.js';
import { readImageResponse } from './media.js';
import type { ProviderRegistryLogger } from './registry.js';
import type { BookCoverSize, CalibreThumbnailStatus } from './types.js';

const OPDS_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const THUMBNAIL_MAX_DIMENSION_PX = 800;
const THUMBNAIL_FALLBACK_MAX_BYTES = 600 * 1024;
const MAX_BOOK_BYTES = 150 * 1024 * 1024;

let loggedThumbnailsDisabled = false;

export interface ListBooksParams {
  readonly feed: BookFeed;
  readonly query?: string;
  readonly offset?: number;
}

export interface BookCoverPayload {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface BookDownloadPayload {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly filename: string;
}

export interface CalibreWebClient {
  readonly isConfigured: boolean;
  listBooks(params: ListBooksParams): Promise<BooksListResponse>;
  fetchCover(bookId: number, size?: BookCoverSize): Promise<BookCoverPayload | null>;
  thumbnailStatus(): CalibreThumbnailStatus;
  fetchDownload(bookId: number, format: BookFormat): Promise<BookDownloadPayload | null>;
  listCollections(): Promise<BookCollectionsResponse>;
  listCollectionBooks(
    kind: BookCollectionKind,
    id: string,
    offset?: number,
  ): Promise<BooksListResponse>;
}

export interface CreateCalibreWebClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: ProviderRegistryLogger;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTagText(block: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = regex.exec(block);
  if (!match || match[1] === undefined) {
    return null;
  }
  return decodeXmlEntities(match[1]).trim();
}

function parseAttributes(tagStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null = attrRegex.exec(tagStr);
  while (match !== null) {
    const key = match[1]?.toLowerCase();
    const rawVal = match[2] ?? match[3] ?? '';
    if (key) {
      attrs[key] = decodeXmlEntities(rawVal);
    }
    match = attrRegex.exec(tagStr);
  }
  return attrs;
}

function extractBookIdFromLinks(links: ReadonlyArray<Record<string, string>>): number | null {
  for (const attrs of links) {
    const href = attrs['href'] ?? '';
    const downloadMatch = /\/opds\/download\/(\d+)\//i.exec(href);
    if (downloadMatch?.[1]) {
      const id = Number.parseInt(downloadMatch[1], 10);
      if (Number.isSafeInteger(id) && id > 0) {
        return id;
      }
    }
    const coverMatch = /\/opds\/cover\/(\d+)(?:\/|\?|$)/i.exec(href);
    if (coverMatch?.[1]) {
      const id = Number.parseInt(coverMatch[1], 10);
      if (Number.isSafeInteger(id) && id > 0) {
        return id;
      }
    }
  }
  return null;
}

/** Calibre stores a comma inside an author name as a pipe: "Last| First" becomes "First Last". */
export function calibreAuthorName(raw: string): string {
  const pipe = raw.indexOf('|');
  if (pipe < 0) return raw;
  const last = raw.slice(0, pipe).trim();
  const rest = raw.slice(pipe + 1).trim();
  const name = last && rest ? `${rest} ${last}` : raw;
  return name.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parseOpdsFeed(xml: string): {
  readonly books: BookItem[];
  readonly nextOffset: number | null;
} {
  const books: BookItem[] = [];

  // Extract top-level <link rel="next" ...> before entries
  let nextOffset: number | null = null;
  const topSection = xml.split(/<entry\b/i)[0] ?? xml;
  const topLinkRegex = /<link\b([^>]*?)\/?>/gi;
  let topLinkMatch: RegExpExecArray | null = topLinkRegex.exec(topSection);
  while (topLinkMatch !== null) {
    const attrs = parseAttributes(topLinkMatch[1] ?? '');
    if (attrs['rel'] === 'next' && attrs['href']) {
      const offsetMatch = /[?&]offset=(\d+)/i.exec(attrs['href']);
      if (offsetMatch?.[1]) {
        const parsed = Number.parseInt(offsetMatch[1], 10);
        if (Number.isSafeInteger(parsed) && parsed >= 0) {
          nextOffset = parsed;
        }
      }
    }
    topLinkMatch = topLinkRegex.exec(topSection);
  }

  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let entryMatch: RegExpExecArray | null = entryRegex.exec(xml);
  while (entryMatch !== null) {
    const entryXml = entryMatch[1] ?? '';
    const title = extractTagText(entryXml, 'title') ?? '';

    const links: Array<Record<string, string>> = [];
    const linkRegex = /<link\b([^>]*?)\/?>/gi;
    let linkMatch: RegExpExecArray | null = linkRegex.exec(entryXml);
    while (linkMatch !== null) {
      links.push(parseAttributes(linkMatch[1] ?? ''));
      linkMatch = linkRegex.exec(entryXml);
    }

    const id = extractBookIdFromLinks(links);
    if (id === null || title.length === 0) {
      entryMatch = entryRegex.exec(xml);
      continue;
    }

    const authors: string[] = [];
    const authorRegex = /<author\b[^>]*>([\s\S]*?)<\/author>/gi;
    let authorMatch: RegExpExecArray | null = authorRegex.exec(entryXml);
    while (authorMatch !== null) {
      const rawName = extractTagText(authorMatch[1] ?? '', 'name');
      if (rawName) {
        for (const part of rawName.split(';')) {
          const name = calibreAuthorName(part.trim());
          if (name.length > 0 && !authors.includes(name)) {
            authors.push(name);
          }
        }
      }
      authorMatch = authorRegex.exec(entryXml);
    }

    const categories: string[] = [];
    const categoryRegex = /<category\b([^>]*?)\/?>/gi;
    let catMatch: RegExpExecArray | null = categoryRegex.exec(entryXml);
    while (catMatch !== null) {
      const attrs = parseAttributes(catMatch[1] ?? '');
      const label = (attrs['label'] ?? attrs['term'] ?? '').trim();
      if (label.length > 0 && !categories.includes(label)) {
        categories.push(label);
      }
      catMatch = categoryRegex.exec(entryXml);
    }

    const rawSummary =
      extractTagText(entryXml, 'summary') ?? extractTagText(entryXml, 'content') ?? '';
    const summary = stripHtmlTags(rawSummary);
    const published = extractTagText(entryXml, 'published') ?? extractTagText(entryXml, 'updated');

    let hasCover = false;
    const formats: BookDownloadFormat[] = [];
    const seenFormats = new Set<BookFormat>();

    for (const attrs of links) {
      const rel = attrs['rel'] ?? '';
      const href = attrs['href'] ?? '';
      if (rel.includes('opds-spec.org/image') && href.includes('/opds/cover/')) {
        hasCover = true;
      }
      if (rel.includes('opds-spec.org/acquisition')) {
        const formatMatch = /\/opds\/download\/\d+\/([a-z0-9]+)\/?/i.exec(href);
        const parsedFormat = BookFormatSchema.safeParse(formatMatch?.[1]?.toLowerCase());
        if (parsedFormat.success && !seenFormats.has(parsedFormat.data)) {
          seenFormats.add(parsedFormat.data);
          formats.push({
            format: parsedFormat.data,
            mimeType: attrs['type'] ?? 'application/octet-stream',
          });
        }
      }
    }

    books.push({
      id,
      title,
      authors,
      summary,
      published: published && published.length > 0 ? published : null,
      categories,
      hasCover,
      formats,
    });

    entryMatch = entryRegex.exec(xml);
  }

  return { books, nextOffset };
}

export function parseOpdsNavEntries(
  xml: string,
  kind: BookCollectionKind,
): BookCollectionSummary[] {
  const entries: BookCollectionSummary[] = [];
  const seenIds = new Set<string>();
  const idPattern = new RegExp(`\\/opds\\/${kind}\\/(\\d+)(?:\\/|\\?|$)`, 'i');

  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let entryMatch: RegExpExecArray | null = entryRegex.exec(xml);
  while (entryMatch !== null) {
    const entryXml = entryMatch[1] ?? '';
    const name = extractTagText(entryXml, 'title') ?? '';

    if (name.length === 0) {
      entryMatch = entryRegex.exec(xml);
      continue;
    }

    let matchedId: string | null = null;
    let itemCount: number | null = null;

    const rawIdTag = extractTagText(entryXml, 'id');
    if (rawIdTag) {
      const idMatch = idPattern.exec(rawIdTag);
      if (idMatch?.[1]) {
        matchedId = idMatch[1];
      }
    }

    const linkRegex = /<link\b([^>]*?)\/?>/gi;
    let linkMatch: RegExpExecArray | null = linkRegex.exec(entryXml);
    while (linkMatch !== null) {
      const attrs = parseAttributes(linkMatch[1] ?? '');
      const href = attrs['href'] ?? '';
      if (matchedId === null && href.length > 0) {
        const hrefMatch = idPattern.exec(href);
        if (hrefMatch?.[1]) {
          matchedId = hrefMatch[1];
        }
      }
      if (itemCount === null && attrs['thr:count']) {
        const parsedCount = Number.parseInt(attrs['thr:count'], 10);
        if (Number.isSafeInteger(parsedCount) && parsedCount >= 0) {
          itemCount = parsedCount;
        }
      }
      linkMatch = linkRegex.exec(entryXml);
    }

    if (matchedId !== null && !seenIds.has(matchedId)) {
      seenIds.add(matchedId);
      entries.push({
        id: matchedId,
        kind,
        name,
        itemCount,
      });
    }

    entryMatch = entryRegex.exec(xml);
  }

  return entries;
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\r\n"\\/]+/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 140) : fallback;
}

function extractFilenameFromHeader(header: string | null, fallback: string): string {
  if (!header) {
    return fallback;
  }
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1]), fallback);
    } catch {
      // Fallback to basic filename parsing
    }
  }
  const basicMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  if (basicMatch?.[1]) {
    return sanitizeFilename(basicMatch[1], fallback);
  }
  return fallback;
}

export function createCalibreWebClient(
  options: CreateCalibreWebClientOptions,
): CalibreWebClient {
  const { config, logger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;

  const trimmedUrl = config.calibreWebUrl.trim();
  const isConfigured = trimmedUrl.length > 0;
  let thumbnailsLikelyDisabled: boolean | null = null;
  let thumbnailCheckedAt: number | null = null;

  function buildHeaders(accept: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: accept };
    if (config.calibreWebUsername.trim().length > 0) {
      const credentials = Buffer.from(
        `${config.calibreWebUsername}:${config.calibreWebPassword}`,
        'utf8',
      ).toString('base64');
      headers['Authorization'] = `Basic ${credentials}`;
    }
    return headers;
  }

  function resolveValidatedUrl(pathname: string, searchParams?: Record<string, string>): URL {
    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      throw new Error(`Invalid CALIBRE_WEB_URL: ${baseValidation.reason ?? 'blocked'}`);
    }
    const base = baseValidation.url.toString().replace(/\/+$/, '');
    const target = new URL(`${base}${pathname}`);
    if (searchParams) {
      for (const [k, v] of Object.entries(searchParams)) {
        target.searchParams.set(k, v);
      }
    }
    const finalValidation = validateServiceUrl(target.toString());
    if (!finalValidation.ok || !finalValidation.url) {
      throw new Error(`Blocked Calibre-Web request URL: ${finalValidation.reason ?? 'blocked'}`);
    }
    return finalValidation.url;
  }

  async function listBooks(params: ListBooksParams): Promise<BooksListResponse> {
    const query = (params.query ?? '').trim();
    const offset = params.offset && params.offset > 0 ? params.offset : 0;

    if (!isConfigured) {
      return {
        configured: false,
        feed: params.feed,
        query,
        books: [],
        hasMore: false,
        nextOffset: null,
      };
    }

    let pathname: string;
    const searchParams: Record<string, string> = {};
    if (query.length > 0) {
      pathname = '/opds/search';
      searchParams['query'] = query;
    } else if (params.feed === 'hot') {
      pathname = '/opds/hot';
    } else if (params.feed === 'all') {
      // '/opds/books' is the letter navigation feed (no books); '/letter/00' is every book.
      pathname = '/opds/books/letter/00';
    } else {
      pathname = '/opds/new';
    }

    if (offset > 0) {
      searchParams['offset'] = String(offset);
    }

    const url = resolveValidatedUrl(pathname, searchParams);
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: buildHeaders('application/atom+xml, application/xml, text/xml'),
      redirect: 'manual',
      signal: AbortSignal.timeout(OPDS_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Calibre-Web OPDS returned HTTP ${response.status}`);
    }

    const xml = await response.text();
    const { books, nextOffset } = parseOpdsFeed(xml);

    return {
      configured: true,
      feed: params.feed,
      query,
      books,
      hasMore: nextOffset !== null,
      nextOffset,
    };
  }

  async function fetchCoverFromPath(pathname: string): Promise<
    | { readonly kind: 'ok'; readonly cover: BookCoverPayload | null }
    | { readonly kind: 'not_found' }
  > {
    const url = resolveValidatedUrl(pathname);
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: buildHeaders('image/*'),
      redirect: 'manual',
      signal: AbortSignal.timeout(OPDS_TIMEOUT_MS),
    });

    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return { kind: 'not_found' };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Calibre-Web cover returned HTTP ${response.status}`);
    }

    return { kind: 'ok', cover: await readImageResponse(response, MAX_COVER_BYTES) };
  }

  async function fetchCover(
    bookId: number,
    size: BookCoverSize = 'full',
  ): Promise<BookCoverPayload | null> {
    if (!isConfigured) {
      return null;
    }

    if (size === 'thumb') {
      const thumbResult = await fetchCoverFromPath(`/opds/cover_240_240/${bookId}`);
      if (thumbResult.kind === 'ok') {
        if (thumbResult.cover) {
          const dimensions = readImageDimensions(thumbResult.cover.buffer);
          const disabled =
            dimensions !== null
              ? Math.max(dimensions.width, dimensions.height) > THUMBNAIL_MAX_DIMENSION_PX
              : thumbResult.cover.buffer.byteLength > THUMBNAIL_FALLBACK_MAX_BYTES;
          thumbnailsLikelyDisabled = disabled;
          thumbnailCheckedAt = Date.now();
          if (disabled && !loggedThumbnailsDisabled) {
            loggedThumbnailsDisabled = true;
            logger?.info?.(
              {
                component: 'calibre-web',
                bytes: thumbResult.cover.buffer.byteLength,
                ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {}),
              },
              'Calibre-Web returned full-size covers for thumbnail requests; enable cover thumbnails in Calibre-Web for faster pages',
            );
          }
        }
        return thumbResult.cover;
      }
      // Older Calibre-Web builds or missing thumbnail path: fall back to full cover.
      const fallbackResult = await fetchCoverFromPath(`/opds/cover/${bookId}`);
      return fallbackResult.kind === 'ok' ? fallbackResult.cover : null;
    }

    const fullResult = await fetchCoverFromPath(`/opds/cover/${bookId}`);
    return fullResult.kind === 'ok' ? fullResult.cover : null;
  }

  function thumbnailStatus(): CalibreThumbnailStatus {
    if (thumbnailCheckedAt === null || thumbnailsLikelyDisabled === null) {
      return 'unknown';
    }
    return thumbnailsLikelyDisabled ? 'disabled' : 'enabled';
  }

  async function fetchDownload(
    bookId: number,
    format: BookFormat,
  ): Promise<BookDownloadPayload | null> {
    if (!isConfigured) {
      return null;
    }

    const url = resolveValidatedUrl(`/opds/download/${bookId}/${format}/`);
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: buildHeaders('*/*'),
      redirect: 'manual',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Calibre-Web download returned HTTP ${response.status}`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const expectedBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(expectedBytes) && expectedBytes > MAX_BOOK_BYTES) {
        throw new Error('Book file exceeds maximum download size');
      }
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_BOOK_BYTES) {
      throw new Error('Book file exceeds maximum download size');
    }

    const fallbackName = `book-${bookId}.${format}`;
    const filename = extractFilenameFromHeader(
      response.headers.get('content-disposition'),
      fallbackName,
    );
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';

    return {
      buffer: Buffer.from(arrayBuffer),
      contentType,
      filename,
    };
  }

  async function fetchOpdsNavFeed(
    url: URL,
    kind: BookCollectionKind,
  ): Promise<BookCollectionSummary[]> {
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: buildHeaders('application/atom+xml, application/xml, text/xml'),
      redirect: 'manual',
      signal: AbortSignal.timeout(OPDS_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Calibre-Web OPDS returned HTTP ${response.status}`);
    }

    const xml = await response.text();
    return parseOpdsNavEntries(xml, kind);
  }

  async function listCollections(): Promise<BookCollectionsResponse> {
    if (!isConfigured) {
      return { configured: false, shelves: [], series: [] };
    }

    const shelvesUrl = resolveValidatedUrl('/opds/shelfindex');
    const seriesUrl = resolveValidatedUrl('/opds/series/letter/00');

    const [shelvesResult, seriesResult] = await Promise.allSettled([
      fetchOpdsNavFeed(shelvesUrl, 'shelf'),
      fetchOpdsNavFeed(seriesUrl, 'series'),
    ]);

    return {
      configured: true,
      shelves: shelvesResult.status === 'fulfilled' ? shelvesResult.value : [],
      series: seriesResult.status === 'fulfilled' ? seriesResult.value : [],
    };
  }

  async function listCollectionBooks(
    kind: BookCollectionKind,
    id: string,
    offset?: number,
  ): Promise<BooksListResponse> {
    if (!/^\d+$/.test(id)) {
      throw new Error('Invalid Calibre-Web collection ID');
    }

    if (!isConfigured) {
      return {
        configured: false,
        feed: 'all',
        query: '',
        books: [],
        hasMore: false,
        nextOffset: null,
      };
    }

    const normalizedOffset =
      typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    const searchParams = normalizedOffset > 0 ? { offset: String(normalizedOffset) } : undefined;
    const url = resolveValidatedUrl(`/opds/${kind}/${id}`, searchParams);
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: buildHeaders('application/atom+xml, application/xml, text/xml'),
      redirect: 'manual',
      signal: AbortSignal.timeout(OPDS_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Calibre-Web OPDS returned HTTP ${response.status}`);
    }

    const xml = await response.text();
    const { books, nextOffset } = parseOpdsFeed(xml);

    return {
      configured: true,
      feed: 'all',
      query: '',
      books,
      hasMore: nextOffset !== null,
      nextOffset,
    };
  }

  return {
    isConfigured,
    listBooks,
    fetchCover,
    thumbnailStatus,
    fetchDownload,
    listCollections,
    listCollectionBooks,
  };
}
