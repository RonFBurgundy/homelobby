import type { ActivityKind } from '@homelobby/shared';

const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  watched: 'Watched',
  requested: 'Requested',
  downloaded: 'Downloaded',
  bookmarked: 'Bookmarked',
  watchlisted: 'Watchlist',
  saved: 'Saved',
};

export function activityKindLabel(kind: ActivityKind): string {
  return ACTIVITY_KIND_LABELS[kind];
}

export function formatPlayedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds >= 0 && diffSeconds < 60) {
    return 'Just now';
  }
  if (diffSeconds >= 60 && diffSeconds < 3600) {
    return `${Math.floor(diffSeconds / 60)}m ago`;
  }
  if (diffSeconds >= 3600 && diffSeconds < 86_400) {
    return `${Math.floor(diffSeconds / 3600)}h ago`;
  }
  if (diffSeconds >= 86_400 && diffSeconds < 604_800) {
    return `${Math.floor(diffSeconds / 86_400)}d ago`;
  }

  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function resolveServiceName(
  slug: string,
  serviceNames?: ReadonlyMap<string, string>,
  appName = 'Home Lobby',
): string {
  if (slug === 'homelobby') {
    return appName;
  }
  const known = serviceNames?.get(slug);
  if (known && known.trim().length > 0) {
    return known;
  }
  if (slug.length === 0) {
    return slug;
  }
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}
