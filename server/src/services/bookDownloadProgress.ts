import type { BookRequestRecord, ShelfmarkQueueItem } from '@homelobby/shared';

function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function primaryTitle(value: string): string {
  const beforeColon = value.split(/[:–—]/)[0]?.trim() ?? value;
  const primary = normalizeText(beforeColon);
  return primary.length >= 2 ? primary : normalizeText(value);
}

function primarySurname(authors: ReadonlyArray<string>): string | null {
  const first = authors[0]?.trim();
  if (!first) return null;
  const tokens = normalizeText(first)
    .split(/\s+/)
    .filter((t) => t.length > 0);
  const last = tokens[tokens.length - 1];
  return last && last.length >= 2 ? last : null;
}

function queueItemMatches(req: BookRequestRecord, item: ShelfmarkQueueItem): boolean {
  const reqFull = normalizeText(req.title);
  const candFull = normalizeText(item.title);
  if (reqFull.length === 0 || candFull.length === 0) return false;
  const reqPrimary = primaryTitle(req.title);
  const candPrimary = primaryTitle(item.title);
  const titleMatches =
    candFull === reqFull ||
    candPrimary === reqPrimary ||
    candFull === reqPrimary ||
    candPrimary === reqFull;
  if (!titleMatches) return false;

  const surname = primarySurname(req.authors);
  if (!surname || !item.author) return true;
  return normalizeText(item.author).includes(surname);
}

/**
 * Attaches the best-matching Shelfmark queue item to each approved request.
 * Each queue item is used at most once; unmatched items are never exposed.
 */
export function attachDownloads(
  requests: ReadonlyArray<BookRequestRecord>,
  queueItems: ReadonlyArray<ShelfmarkQueueItem>,
): BookRequestRecord[] {
  const used = new Set<string>();
  return requests.map((req) => {
    if (req.status !== 'approved') return req;
    const match = queueItems.find((item) => !used.has(item.id) && queueItemMatches(req, item));
    if (!match) return req;
    used.add(match.id);
    return {
      ...req,
      download: {
        status: match.status,
        progress: match.progress,
        statusMessage: match.statusMessage,
      },
    };
  });
}
