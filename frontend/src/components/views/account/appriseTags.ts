/** The tag list after one checkbox changes; order is kept and duplicates are impossible. */
export function toggleAppriseTag(
  selected: readonly string[],
  tag: string,
  checked: boolean,
): string[] {
  const without = selected.filter((t) => t !== tag);
  return checked ? [...without, tag] : without;
}
