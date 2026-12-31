import { genreKey } from '@homelobby/shared';

/**
 * Genres whose name contains `q`, from several vocabularies. Duplicates (by genre key) keep the first
 * spelling seen; names that start with `q` come first, then alphabetical.
 */
export function searchGenres(
  vocabularies: ReadonlyArray<readonly string[]>,
  q: string,
  limit: number,
): string[] {
  const needle = genreKey(q);
  if (!needle) return [];
  const found = new Map<string, string>();
  for (const vocabulary of vocabularies) {
    for (const raw of vocabulary) {
      const name = raw.trim();
      const key = genreKey(name);
      if (key.includes(needle) && !found.has(key)) found.set(key, name);
    }
  }
  return [...found.entries()]
    .sort(
      ([a], [b]) =>
        Number(!a.startsWith(needle)) - Number(!b.startsWith(needle)) || a.localeCompare(b),
    )
    .slice(0, limit)
    .map(([, name]) => name);
}
