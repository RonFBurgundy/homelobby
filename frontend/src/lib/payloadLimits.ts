/** Clamps for request payloads, so long library metadata never fails a shared schema limit. */
export function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

export function clampList(values: readonly string[], maxItems: number, maxLen: number): string[] {
  return values
    .map((value) => clampText(value, maxLen))
    .filter((value) => value.length > 0)
    .slice(0, maxItems);
}
