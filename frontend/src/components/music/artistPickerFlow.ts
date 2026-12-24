import type { FavoriteArtist, TasteSettings } from '@homelobby/shared';
import { pickKey, type ArtistPick } from './artistPicks';

export type PickStep = 'artists' | 'genres' | 'listenbrainz';

/** Most recent picks that seed the "More like your picks" list. */
export const MAX_SEEDS = 6;
/** Picks after which the hint "N or more works best" disappears. */
export const MIN_SUGGESTED_PICKS = 3;

/** True when the draft differs from what is saved (picks, ratings or the share switch). */
export function picksChanged(
  saved: readonly FavoriteArtist[],
  picks: readonly ArtistPick[],
  share: boolean,
  savedShare: boolean,
): boolean {
  if (saved.length !== picks.length) return true;
  const byKey = new Map(saved.map((a) => [pickKey(a), a.rating]));
  return picks.some((p) => byKey.get(pickKey(p)) !== p.rating) || share !== savedShare;
}

/** Genres offered in the genre step: suggestions first, then anything already liked or hidden. */
export function genreOptionsFor(settings: TasteSettings | null): string[] {
  if (!settings) return [];
  return Array.from(
    new Set([...settings.suggestedGenres, ...settings.likedGenres, ...settings.hiddenGenres]),
  );
}

export function seedsFor(picks: readonly ArtistPick[]): string[] {
  return picks.slice(-MAX_SEEDS).map((p) => p.name);
}

/**
 * Whether the artist step must save before moving on: onboarding only saves when something was picked,
 * edit mode saves any change.
 */
export function shouldSaveBeforeNext(
  mode: 'onboarding' | 'edit',
  changed: boolean,
  pickCount: number,
): boolean {
  return changed && (mode === 'edit' || pickCount > 0);
}
