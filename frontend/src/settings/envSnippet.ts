export interface SnippetEntry {
  readonly name: string;
  readonly value: string;
}

const PLAIN_VALUE = /^[A-Za-z0-9_./:@-]+$/;

/**
 * Quoting for a Compose `.env` file:
 * - plain values (only `[A-Za-z0-9_./:@-]`) are written bare;
 * - otherwise a value with no `'` is wrapped in single quotes (no interpolation happens inside them);
 * - a value containing `'` is wrapped in double quotes with `\`, `"` and `$` backslash-escaped.
 */
export function quoteDotEnv(value: string): string {
  if (PLAIN_VALUE.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
  return `"${escaped}"`;
}

/** Quoting for a Compose YAML value: always single-quoted, `'` doubled, `$` doubled (Compose interpolation). */
export function quoteCompose(value: string): string {
  return `'${value.replace(/'/g, "''").replace(/\$/g, '$$$$')}'`;
}

/** One `NAME=value` line per entry; empty values are skipped. */
export function toDotEnv(entries: readonly SnippetEntry[]): string {
  return entries
    .filter((e) => e.value !== '')
    .map((e) => `${e.name}=${quoteDotEnv(e.value)}`)
    .join('\n');
}

/** A Compose `environment:` block; empty values are skipped. */
export function toComposeEnvironment(entries: readonly SnippetEntry[]): string {
  const lines = entries.filter((e) => e.value !== '').map((e) => `  ${e.name}: ${quoteCompose(e.value)}`);
  return ['environment:', ...lines].join('\n');
}
