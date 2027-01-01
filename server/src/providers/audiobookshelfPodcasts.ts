/**
 * Pure parsing for Audiobookshelf podcast payloads. Every field is whitelisted into an internal
 * shape; file paths and other upstream fields never leave this module.
 */

const MAX_DESCRIPTION_CHARS = 4_000;

export interface AbsPodcastSummary {
  readonly id: string;
  readonly title: string;
  readonly author: string | null;
  readonly description: string | null;
  readonly episodeCount: number;
  readonly genres?: string[];
}

export interface AbsPodcastEpisode {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly publishedAt: string | null;
  readonly durationSeconds: number | null;
  readonly sizeBytes: number | null;
  readonly season: string | null;
  readonly episode: string | null;
  /** Library file id used for the download endpoint; internal, never serialized to clients. */
  readonly fileId: string | null;
  /** Original audio file name, used only as a download filename fallback. */
  readonly fileName: string | null;
}

export interface AbsPodcastDetail {
  readonly podcast: AbsPodcastSummary;
  readonly episodes: AbsPodcastEpisode[];
}

export interface AbsRecentPodcastEpisode {
  readonly podcastId: string;
  readonly podcastTitle: string | null;
  /** The parent podcast's genres, as embedded in the recent-episodes payload. */
  readonly genres: string[];
  readonly episode: AbsPodcastEpisode;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isInteger(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return '';
      }
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Converts podcast description markup into plain text. Tags are removed before entities are decoded once. */
export function stripHtml(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const withoutBlocks = raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const withBreaks = withoutBlocks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)\s*>/gi, '\n');
  // Repeat until stable so `<<b>script>` cannot leave a tag behind after one pass.
  let withoutTags = withBreaks;
  for (let pass = 0; pass < 10; pass += 1) {
    const next = withoutTags.replace(/<[^>]*>/g, '');
    if (next === withoutTags) break;
    withoutTags = next;
  }
  const text = decodeEntities(withoutTags)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length === 0) return null;
  return text.length > MAX_DESCRIPTION_CHARS ? `${text.slice(0, MAX_DESCRIPTION_CHARS - 3)}...` : text;
}

function genreList(value: unknown): string[] {
  const genres: string[] = [];
  if (!Array.isArray(value)) return genres;
  for (const item of value) {
    const genre = str(item);
    if (genre && !genres.includes(genre)) genres.push(genre);
  }
  return genres;
}

/** ABS returns either a `libraryItem` wrapper (search) or the item itself (list). */
function unwrapItem(entry: unknown): Record<string, unknown> | null {
  if (!isRecord(entry)) return null;
  const inner = entry['libraryItem'];
  return isRecord(inner) ? inner : entry;
}

export function normalizePodcastSummary(entry: unknown): AbsPodcastSummary | null {
  const raw = unwrapItem(entry);
  if (!raw) return null;
  const mediaType = raw['mediaType'];
  if (mediaType !== undefined && mediaType !== 'podcast') return null;
  const id = str(raw['id']);
  const media = raw['media'];
  if (!id || !isRecord(media)) return null;
  const metadata = isRecord(media['metadata']) ? media['metadata'] : {};
  const title = str(metadata['title']);
  if (!title) return null;
  const episodes = media['episodes'];
  const episodeCount =
    num(media['numEpisodes']) ?? (Array.isArray(episodes) ? episodes.length : 0);
  const genres = genreList(metadata['genres']);
  return {
    id,
    title,
    author: str(metadata['author']),
    description: stripHtml(metadata['description']),
    episodeCount: Math.trunc(episodeCount),
    ...(genres.length > 0 ? { genres } : {}),
  };
}

export function extractPodcastList(payload: unknown): AbsPodcastSummary[] {
  if (!isRecord(payload)) return [];
  // List: `results`; search: `podcast`.
  const rows = Array.isArray(payload['results'])
    ? payload['results']
    : Array.isArray(payload['podcast'])
      ? payload['podcast']
      : [];
  const out: AbsPodcastSummary[] = [];
  for (const row of rows) {
    const summary = normalizePodcastSummary(row);
    if (summary) out.push(summary);
  }
  return out;
}

function parsePublishedAt(episode: Record<string, unknown>): string | null {
  const millis = num(episode['publishedAt']);
  if (millis !== null && millis > 0) {
    const date = new Date(millis);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const pub = str(episode['pubDate']);
  if (pub) {
    const date = new Date(pub);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

function fileSize(audioFile: Record<string, unknown> | null): number | null {
  if (!audioFile) return null;
  const metadata = isRecord(audioFile['metadata']) ? audioFile['metadata'] : null;
  return metadata ? num(metadata['size']) : null;
}

export function normalizePodcastEpisode(entry: unknown): AbsPodcastEpisode | null {
  if (!isRecord(entry)) return null;
  const id = str(entry['id']);
  const title = str(entry['title']);
  if (!id || !title) return null;
  const audioFile = isRecord(entry['audioFile']) ? entry['audioFile'] : null;
  const fileMeta = audioFile && isRecord(audioFile['metadata']) ? audioFile['metadata'] : null;
  const size = num(entry['size']) ?? fileSize(audioFile);
  const inoRaw = audioFile ? audioFile['ino'] : null;
  const fileId = typeof inoRaw === 'string' || typeof inoRaw === 'number' ? str(String(inoRaw)) : null;
  return {
    id,
    title,
    description: stripHtml(entry['description']) ?? stripHtml(entry['subtitle']),
    publishedAt: parsePublishedAt(entry),
    durationSeconds: num(entry['duration']) ?? (audioFile ? num(audioFile['duration']) : null),
    sizeBytes: size === null ? null : Math.trunc(size),
    season: str(entry['season']),
    episode: str(entry['episode']),
    fileId,
    fileName: fileMeta ? str(fileMeta['filename']) : null,
  };
}

/** Expanded item payload -> podcast with its episodes, newest first. Null when it is not a podcast. */
export function normalizePodcastDetail(payload: unknown): AbsPodcastDetail | null {
  if (!isRecord(payload) || payload['mediaType'] !== 'podcast') return null;
  const podcast = normalizePodcastSummary(payload);
  const media = payload['media'];
  if (!podcast || !isRecord(media)) return null;
  const rows = Array.isArray(media['episodes']) ? media['episodes'] : [];
  const episodes: AbsPodcastEpisode[] = [];
  for (const row of rows) {
    const episode = normalizePodcastEpisode(row);
    if (episode) episodes.push(episode);
  }
  episodes.sort((a, b) => {
    if (a.publishedAt === b.publishedAt) return 0;
    if (a.publishedAt === null) return 1;
    if (b.publishedAt === null) return -1;
    return a.publishedAt < b.publishedAt ? 1 : -1;
  });
  return { podcast: { ...podcast, episodeCount: episodes.length }, episodes };
}

export function normalizeRecentPodcastEpisode(entry: unknown): AbsRecentPodcastEpisode | null {
  if (!isRecord(entry)) return null;
  const podcast = isRecord(entry['podcast']) ? entry['podcast'] : null;
  const libraryItem = isRecord(entry['libraryItem']) ? entry['libraryItem'] : null;
  const podcastId =
    str(entry['libraryItemId']) ??
    (podcast ? str(podcast['libraryItemId']) : null) ??
    (libraryItem ? str(libraryItem['id']) : null);
  if (!podcastId) return null;

  const episode = normalizePodcastEpisode(entry);
  if (!episode) return null;

  const podcastMeta = podcast && isRecord(podcast['metadata']) ? podcast['metadata'] : null;
  const libraryMedia = libraryItem && isRecord(libraryItem['media']) ? libraryItem['media'] : null;
  const libraryMeta = libraryMedia && isRecord(libraryMedia['metadata']) ? libraryMedia['metadata'] : null;
  const podcastTitle =
    (podcastMeta ? str(podcastMeta['title']) : null) ??
    (libraryMeta ? str(libraryMeta['title']) : null) ??
    str(entry['podcastTitle']);

  const embedded = genreList(podcastMeta?.['genres']);

  return {
    podcastId,
    podcastTitle,
    genres: embedded.length > 0 ? embedded : genreList(libraryMeta?.['genres']),
    episode,
  };
}

export function extractRecentPodcastEpisodes(payload: unknown): AbsRecentPodcastEpisode[] {
  if (!isRecord(payload)) return [];
  const rows = Array.isArray(payload['episodes'])
    ? payload['episodes']
    : Array.isArray(payload['results'])
      ? payload['results']
      : [];
  const out: AbsRecentPodcastEpisode[] = [];
  for (const row of rows) {
    const mapped = normalizeRecentPodcastEpisode(row);
    if (mapped) out.push(mapped);
  }
  return out;
}
