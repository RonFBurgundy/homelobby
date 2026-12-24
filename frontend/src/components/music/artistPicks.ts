import type { ArtistSuggestion, FavoriteArtist, FavoriteArtistInput } from '@homelobby/shared';

export const MAX_FAVORITE_ARTISTS = 50;
/** New picks start at five stars, like the TrackSeerr picker. */
export const DEFAULT_ARTIST_RATING = 5;

export type ArtistPick = FavoriteArtist;

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function isPicked(picks: readonly ArtistPick[], name: string): boolean {
  return picks.some((p) => sameName(p.name, name));
}

/** Adds the suggestion (default rating) or removes it when already picked. Respects the 50 cap. */
export function togglePick(
  picks: readonly ArtistPick[],
  suggestion: ArtistSuggestion,
): ArtistPick[] {
  if (isPicked(picks, suggestion.name)) {
    return picks.filter((p) => !sameName(p.name, suggestion.name));
  }
  if (picks.length >= MAX_FAVORITE_ARTISTS) {
    return [...picks];
  }
  return [
    ...picks,
    {
      name: suggestion.name,
      deezerId: suggestion.deezerId,
      imageUrl: suggestion.imageUrl,
      rating: DEFAULT_ARTIST_RATING,
    },
  ];
}

export function removePick(picks: readonly ArtistPick[], name: string): ArtistPick[] {
  return picks.filter((p) => !sameName(p.name, name));
}

export function setPickRating(
  picks: readonly ArtistPick[],
  name: string,
  rating: number,
): ArtistPick[] {
  const clamped = Math.min(5, Math.max(1, Math.round(rating)));
  return picks.map((p) => (sameName(p.name, name) ? { ...p, rating: clamped } : p));
}

export function toFavoriteInputs(picks: readonly ArtistPick[]): FavoriteArtistInput[] {
  return picks.slice(0, MAX_FAVORITE_ARTISTS).map((p) => ({
    name: p.name,
    deezerId: p.deezerId,
    imageUrl: /^https:\/\//i.test(p.imageUrl) ? p.imageUrl : '',
    rating: p.rating,
  }));
}

/** Identity of a pick or suggestion: the Deezer id when there is one, else the lower-cased name. */
export function pickKey(item: { readonly name: string; readonly deezerId?: string }): string {
  return item.deezerId ? `d:${item.deezerId}` : `n:${item.name.trim().toLowerCase()}`;
}

/** Existing tiles keep their positions; tiles not yet on screen are appended. */
export function mergeSuggestions(
  current: readonly ArtistSuggestion[],
  incoming: readonly ArtistSuggestion[],
): readonly ArtistSuggestion[] {
  const seen = new Set(current.map(pickKey));
  const added = incoming.filter((a) => {
    const key = pickKey(a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return added.length === 0 ? current : [...current, ...added];
}

/** Two-letter initials for the avatar disc shown before (or instead of) a photo. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}
