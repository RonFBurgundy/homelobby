/**
 * Genres of book discovery items, taken from fields the list queries already return.
 *
 * Hardcover: the `Genre` category of a book's `cached_tags`.
 * Open Library: `subject`, a free-form mix of genres, characters, places, shelf markers and
 * other languages. Only subjects naming a genre in OPEN_LIBRARY_GENRES are kept, so the filter
 * stays usable. "Fiction, x, general" and "A / B / General" headings are read part by part.
 */

const MAX_GENRES = 8;
const MAX_GENRE_LENGTH = 60;

const NOISE = new Set(['accessible book', 'protected daisy', 'in library', 'general']);
const MINOR_WORDS = new Set(['and', 'of']);

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/([\s-]+)/)
    .map((word, index) =>
      index > 0 && MINOR_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join('');
}

/** Trimmed, title-cased, deduped ignoring case, without noise, at most MAX_GENRES. */
export function normalizeBookGenres(values: readonly unknown[]): string[] {
  const genres = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const cleaned = value.trim().replace(/\s+/g, ' ');
    const key = cleaned.toLowerCase();
    if (!key || key.length > MAX_GENRE_LENGTH || NOISE.has(key) || genres.has(key)) continue;
    genres.set(key, titleCase(cleaned));
    if (genres.size === MAX_GENRES) break;
  }
  return [...genres.values()];
}

/** Genres from Hardcover's `cached_tags`: `{ "Genre": [{ "tag": "Fantasy" }], "Mood": [...] }`. */
export function hardcoverGenres(cachedTags: unknown): string[] {
  if (typeof cachedTags !== 'object' || cachedTags === null || !('Genre' in cachedTags)) return [];
  const entries: unknown = cachedTags.Genre;
  if (!Array.isArray(entries)) return [];
  return normalizeBookGenres(
    entries.map((entry: unknown) =>
      typeof entry === 'object' && entry !== null && 'tag' in entry ? entry.tag : entry,
    ),
  );
}

const OPEN_LIBRARY_GENRES = new Set([
  'action and adventure',
  'adventure',
  'art',
  'autobiography',
  'biography',
  'business',
  'classics',
  'comics',
  'contemporary',
  'cooking',
  'crime',
  'dystopian',
  'economics',
  'fantasy',
  'fiction',
  'graphic novels',
  'health',
  'historical fiction',
  'history',
  'horror',
  'humor',
  'juvenile fiction',
  'literary',
  'memoir',
  'mystery',
  'nonfiction',
  'paranormal',
  'personal finance',
  'philosophy',
  'poetry',
  'politics',
  'psychology',
  'religion',
  'romance',
  'science',
  'science fiction',
  'self-help',
  'short stories',
  'suspense',
  'thriller',
  'travel',
  'true crime',
  'western',
  'young adult',
  'young adult fiction',
]);

const OPEN_LIBRARY_ALIASES = new Map([
  ['detective and mystery stories', 'mystery'],
  ['mystery and detective stories', 'mystery'],
  ['mystery and detective', 'mystery'],
  ['fantasy fiction', 'fantasy'],
  ['horror fiction', 'horror'],
  ['horror stories', 'horror'],
  ['horror tales', 'horror'],
  ['love stories', 'romance'],
  ['romance fiction', 'romance'],
  ['adventure stories', 'adventure'],
  ['suspense fiction', 'suspense'],
  ['thrillers', 'thriller'],
  ['self-improvement', 'self-help'],
  ['non-fiction', 'nonfiction'],
  ['young adult fiction', 'young adult'],
]);

function openLibraryParts(subject: string): string[] {
  const parts = subject
    .toLowerCase()
    .replace(/\.+$/, '')
    .split('/')
    .map((part) => part.trim());
  return parts.flatMap((part) =>
    part.startsWith('fiction, ') ? part.slice('fiction, '.length).split(',') : [part],
  );
}

export function openLibraryGenres(subjects: unknown): string[] {
  if (!Array.isArray(subjects)) return [];
  const matched = subjects.flatMap((subject: unknown) =>
    typeof subject === 'string'
      ? openLibraryParts(subject)
          .map((part) => OPEN_LIBRARY_ALIASES.get(part.trim()) ?? part.trim())
          .filter((part) => OPEN_LIBRARY_GENRES.has(part))
      : [],
  );
  return normalizeBookGenres(matched);
}
