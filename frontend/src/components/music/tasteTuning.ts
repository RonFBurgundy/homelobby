import type { TasteFeedbackKind, TasteSettings } from '@homelobby/shared';

export interface TuningEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: 'Artist' | 'Genre';
  /** Feedback kind to undo. */
  readonly kind: TasteFeedbackKind;
  /** Key sent to the undo endpoint: the artist key, or the genre name. */
  readonly key: string;
}

export interface TuningLists {
  readonly hidden: readonly TuningEntry[];
  readonly leaning: readonly TuningEntry[];
}

/** The hidden and "more like this" entries shown in the taste settings. */
export function buildTuningLists(settings: TasteSettings | null): TuningLists {
  if (!settings) return { hidden: [], leaning: [] };
  return {
    hidden: [
      ...settings.hiddenArtists.map((a) => ({
        id: `hide_artist:${a.key}`,
        title: a.name,
        subtitle: 'Artist' as const,
        kind: 'hide_artist' as const,
        key: a.key,
      })),
      ...settings.hiddenGenres.map((g) => ({
        id: `hide_genre:${g}`,
        title: g,
        subtitle: 'Genre' as const,
        kind: 'hide_genre' as const,
        key: g,
      })),
    ],
    leaning: settings.moreArtists.map((a) => ({
      id: `more_artist:${a.key}`,
      title: a.name,
      subtitle: 'Artist' as const,
      kind: 'more_artist' as const,
      key: a.key,
    })),
  };
}
