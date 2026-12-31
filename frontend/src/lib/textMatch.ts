/** Case-insensitive, trimmed substring match of `query` against any field. An empty query matches. */
export function matchesQuery(
  query: string,
  fields: ReadonlyArray<string | null | undefined>,
): boolean {
  const needle = query.trim().toLowerCase();
  return needle === '' || fields.some((field) => field?.toLowerCase().includes(needle) === true);
}
