const warned = new Set<string>();

/**
 * Warns once per table/column/row that a stored value could not be parsed and a safe default is
 * used instead. Logs identifiers only, never the stored payload.
 */
export function warnCorruptValue(
  table: string,
  column: string,
  rowId: string | number,
  reason: string,
): void {
  const key = `${table}.${column}#${rowId}:${reason}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: 'Stored value is invalid; using a safe default',
      table,
      column,
      rowId,
      reason,
    }),
  );
}

/** Test hook: forget which rows have already been warned about. */
export function resetCorruptValueWarnings(): void {
  warned.clear();
}
