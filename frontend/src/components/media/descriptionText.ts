/**
 * Tidies a library description for the detail windows: drops a first line that repeats the title,
 * drops "Tags: ..." lines (the tag chips already show them), and collapses blank-line runs so no
 * empty gap sits above the text.
 */
export function cleanDescription(raw: string | null | undefined, title: string): string {
  if (!raw) return '';
  const normalizedTitle = title.trim().toLowerCase();
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => !/^\s*tags?\s*:/i.test(line));
  while (lines.length > 0 && (lines[0] ?? '').trim() === '') lines.shift();
  if (lines.length > 0 && (lines[0] ?? '').trim().toLowerCase() === normalizedTitle) lines.shift();
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
