import type { ArtistSuggestion, FavoriteArtist, FavoriteArtistInput } from '@homelobby/shared';

export const MAX_FAVORITE_ARTISTS = 50;
export const DEFAULT_ARTIST_RATING = 3;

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
