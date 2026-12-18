import type { BookRequestKind } from '@homelobby/shared';

export interface RawShelfmarkRelease {
  readonly source?: unknown;
  readonly source_id?: unknown;
  readonly title?: unknown;
  readonly format?: unknown;
  readonly size?: unknown;
  readonly size_bytes?: unknown;
  readonly download_url?: unknown;
  readonly info_url?: unknown;
  readonly protocol?: unknown;
  readonly seeders?: unknown;
  readonly peers?: unknown;
  readonly indexer?: unknown;
  readonly language?: unknown;
  readonly content_type?: unknown;
  readonly extra?: unknown;
}

export interface BookMatchTarget {
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
  readonly kind: BookRequestKind;
  readonly publishYear: number | null;
}

export interface MatchedShelfmarkRelease {
  readonly release: RawShelfmarkRelease;
  readonly source: string;
  readonly sourceId: string;
  readonly title: string;
  readonly score: number;
}

const MIN_CONFIDENT_SCORE = 25;
const MIN_EBOOK_BYTES = 10 * 1024; // 10 KB
const MAX_EBOOK_BYTES = 50 * 1024 * 1024; // 50 MB
const MIN_AUDIOBOOK_BYTES = 15 * 1024 * 1024; // 15 MB

const LEADING_ARTICLES = new Set(['the', 'a', 'an']);
const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'by', 'on', 'at']);

const GRAPHIC_NOVEL_PATTERNS = [
  /\bgraphic\s+novel\b/i,
  /\bcomic(?:s)?\b/i,
  /\bmanga\b/i,
  /\bone\s+shot\b/i,
  /\b(?:cbz|cbr|webp)\b/i,
];

const COLLECTION_PATTERNS = [
  /\bbox\s*set\b/i,
  /\bcomplete\s+series\b/i,
  /\bomnibus\b/i,
  /\btrilogy\b/i,
  /\banthology\b/i,
  /\bcollection\b/i,
];

const NON_ENGLISH_PATTERNS = [
  /(?:^|[\s._\-[])(?:de|dk|fr|es|it|nl|pl|ru|pt|sv|no|fi|cs|hu|tr|zh|ja|ko)(?:$|[\s._\-\]])/i,
  /\b(?:german|deutsch|french|fran[cç]ais|spanish|espa[nñ]ol|italian|italiano|danish|dutch|polish|russian|swedish|norwegian|portuguese|czech)\b/i,
];

const EBOOK_PREFERRED_FORMATS = new Set(['epub']);
const EBOOK_SECONDARY_FORMATS = new Set(['azw3', 'mobi', 'pdf']);
const AUDIOBOOK_PREFERRED_FORMATS = new Set(['m4b']);
const AUDIOBOOK_SECONDARY_FORMATS = new Set(['mp3', 'm4a']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(value: string): string[] {
  const normalized = normalizeText(value);
  if (normalized.length === 0) {
    return [];
  }
  return normalized.split(/\s+/).filter((token) => token.length > 0);
}

function extractTitleTokens(title: string): string[] {
  // Strip subtitle after colon/dash if the primary title has enough signal.
  const primary = title.split(/[:–—]/)[0]?.trim() ?? title;
  const rawTokens = tokenize(primary.length >= 2 ? primary : title);
  const withoutLeadingArticle =
    rawTokens.length > 1 && rawTokens[0] !== undefined && LEADING_ARTICLES.has(rawTokens[0])
      ? rawTokens.slice(1)
      : rawTokens;
  const meaningful = withoutLeadingArticle.filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : withoutLeadingArticle;
}

function extractAuthorSurname(authors: ReadonlyArray<string>): string | null {
  const primary = authors[0]?.trim();
  if (!primary) {
    return null;
  }
  const tokens = tokenize(primary);
  if (tokens.length === 0) {
    return null;
  }
  const surname = tokens[tokens.length - 1];
  return surname && surname.length >= 2 ? surname : null;
}

function matchesAny(text: string, patterns: ReadonlyArray<RegExp>): boolean {
  return patterns.some((re) => re.test(text));
}

function hasComicCategory(extra: unknown): boolean {
  if (!isRecord(extra) || !Array.isArray(extra.categories)) {
    return false;
  }
  return extra.categories.some((cat) => cat === 7030 || cat === 107030);
}

function detectFormat(release: RawShelfmarkRelease, releaseTitle: string): string | null {
  const explicit = asTrimmedString(release.format)?.toLowerCase();
  if (explicit) {
    return explicit;
  }
  const lowerTitle = releaseTitle.toLowerCase();
  for (const fmt of ['epub', 'm4b', 'azw3', 'mobi', 'mp3', 'm4a', 'pdf']) {
    if (new RegExp(`\\b${fmt}\\b`, 'i').test(lowerTitle)) {
      return fmt;
    }
  }
  return null;
}

function scoreRelease(
  target: BookMatchTarget,
  release: RawShelfmarkRelease,
  titleTokens: ReadonlyArray<string>,
  authorSurname: string | null,
): MatchedShelfmarkRelease | null {
  const source = asTrimmedString(release.source);
  const sourceId = asTrimmedString(release.source_id);
  const releaseTitle = asTrimmedString(release.title);
  if (!source || !sourceId || !releaseTitle) {
    return null;
  }

  const protocol = asTrimmedString(release.protocol)?.toLowerCase() ?? null;
  const seeders =
    typeof release.seeders === 'number' && Number.isFinite(release.seeders)
      ? release.seeders
      : null;
  if (protocol === 'torrent' && seeders !== null && seeders < 1) {
    return null;
  }

  // Size guardrails when upstream provides size_bytes.
  const sizeBytes =
    typeof release.size_bytes === 'number' &&
    Number.isFinite(release.size_bytes) &&
    release.size_bytes > 0
      ? release.size_bytes
      : null;
  if (sizeBytes !== null) {
    if (target.kind === 'ebook' && (sizeBytes < MIN_EBOOK_BYTES || sizeBytes > MAX_EBOOK_BYTES)) {
      return null;
    }
    if (target.kind === 'audiobook' && sizeBytes < MIN_AUDIOBOOK_BYTES) {
      return null;
    }
  }

  // Reject comics/graphic novels, box sets, and non-English releases unless the requested title itself asks for them.
  if (
    (hasComicCategory(release.extra) || matchesAny(releaseTitle, GRAPHIC_NOVEL_PATTERNS)) &&
    !matchesAny(target.title, GRAPHIC_NOVEL_PATTERNS)
  ) {
    return null;
  }
  if (
    matchesAny(releaseTitle, COLLECTION_PATTERNS) &&
    !matchesAny(target.title, COLLECTION_PATTERNS)
  ) {
    return null;
  }
  const explicitLang = asTrimmedString(release.language)?.toLowerCase();
  if (explicitLang && explicitLang !== 'en' && explicitLang !== 'eng' && explicitLang !== 'english') {
    return null;
  }
  if (
    matchesAny(releaseTitle, NON_ENGLISH_PATTERNS) &&
    !matchesAny(target.title, NON_ENGLISH_PATTERNS)
  ) {
    return null;
  }

  // Require all significant title tokens and author surname to be present.
  const releaseTokens = new Set(tokenize(releaseTitle));
  if (titleTokens.length === 0 || !titleTokens.every((token) => releaseTokens.has(token))) {
    return null;
  }

  const extraAuthor =
    isRecord(release.extra) ? asTrimmedString(release.extra.author) : null;
  const authorHaystack = extraAuthor
    ? new Set([...releaseTokens, ...tokenize(extraAuthor)])
    : releaseTokens;
  if (authorSurname && !authorHaystack.has(authorSurname)) {
    return null;
  }

  let score = 15; // Base score for passing all hard guardrails + title & author match

  // Format preference
  const format = detectFormat(release, releaseTitle);
  if (target.kind === 'ebook') {
    if (format && EBOOK_PREFERRED_FORMATS.has(format)) {
      score += 30;
    } else if (format && EBOOK_SECONDARY_FORMATS.has(format)) {
      score += 15;
    }
  } else {
    if (format && AUDIOBOOK_PREFERRED_FORMATS.has(format)) {
      score += 30;
    } else if (format && AUDIOBOOK_SECONDARY_FORMATS.has(format)) {
      score += 15;
    }
  }

  // Protocol & seeder health
  if (protocol === 'nzb') {
    score += 15;
  } else if (protocol === 'torrent') {
    score += seeders !== null && seeders >= 3 ? 10 : 5;
  }

  // Penalize noisy/spin-off titles with many unrelated extra tokens
  const expectedTokenCount = titleTokens.length + (authorSurname ? 2 : 0);
  const extraTokens = Math.max(0, releaseTokens.size - expectedTokenCount);
  if (extraTokens <= 3) {
    score += 10;
  } else if (extraTokens >= 8) {
    score -= 10;
  }

  if (score < MIN_CONFIDENT_SCORE) {
    return null;
  }

  return {
    release,
    source,
    sourceId,
    title: releaseTitle,
    score,
  };
}

export function pickBestShelfmarkRelease(
  target: BookMatchTarget,
  releases: ReadonlyArray<RawShelfmarkRelease>,
): MatchedShelfmarkRelease | null {
  const titleTokens = extractTitleTokens(target.title);
  if (titleTokens.length === 0) {
    return null;
  }
  const authorSurname = extractAuthorSurname(target.authors);

  let best: MatchedShelfmarkRelease | null = null;
  for (const release of releases) {
    const candidate = scoreRelease(target, release, titleTokens, authorSurname);
    if (candidate && (!best || candidate.score > best.score)) {
      best = candidate;
    }
  }
  return best;
}
