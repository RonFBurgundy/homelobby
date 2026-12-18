import type { TrackseerrConcertShow } from '@homelobby/shared';

export function formatConcertDate(show: TrackseerrConcertShow): string {
  const raw = show.localDate ?? show.startsAt;
  if (!raw) {
    return 'Date TBA';
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }
  return parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatLocation(show: TrackseerrConcertShow): string {
  const parts = [show.venueName, show.city, show.region, show.countryCode].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join(' • ') : 'Venue TBA';
}
