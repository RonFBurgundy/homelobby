const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|phd|md)\.?$/i;

/** Human-readable form of an author name: single spaces, and "Last, First" turned around. */
export function authorDisplayName(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  const parts = collapsed.split(',').map((part) => part.trim());
  const [last, first] = parts;
  if (parts.length !== 2 || !last || !first || NAME_SUFFIX.test(first)) return collapsed;
  return `${first} ${last}`;
}

/** Comparison key: ignores case, diacritics, punctuation and "Last, First" order. */
export function authorMatchKey(raw: string): string {
  return authorDisplayName(raw)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Library metadata sometimes packs several authors into one string. */
export function splitAuthors(values: readonly string[]): string[] {
  return values
    .flatMap((value) => value.split(/;| & /))
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}
