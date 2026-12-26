import type {
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  MusicForMeSetup,
  TasteFeedbackEffect,
} from '@homelobby/shared';
import { capitalizeGenre, musicFeedbackName } from '../../components/media/MusicCoverCard';
import { tasteHiddenStore } from '../../components/music/tasteHiddenStore';
import { tasteSetupNeeds } from '../../components/music/TasteSetupLine';
import type { ToastApi } from '../../components/ui';
import { sendTasteFeedback, undoTasteFeedback } from '../../services/musicTasteApi';

export type CardFeedbackKind = 'more_artist' | 'hide_artist' | 'hide_genre';

/** What a music card needs from the taste layer; absent when no taste source is available. */
export interface MusicCardTaste {
  /** Ref for the card element: reports `shown` once it is half visible. Only artist cards are watched. */
  readonly cardRef: (rowKey: string, item: MusicDiscoveryItem) => ((el: HTMLElement | null) => void) | undefined;
  /** Called when the card's detail opens. */
  readonly onOpen: (rowKey: string, item: MusicDiscoveryItem) => void;
  /** Called when "More like" or "Not for me" is chosen. */
  readonly onFeedback: (rowKey: string, item: MusicDiscoveryItem, kind: CardFeedbackKind, genre?: string) => void;
}

/** Only artist cards are reported; track and album cards in a row are ignored. */
export function isArtistCard(item: MusicDiscoveryItem): boolean {
  return item.itemType === 'artist';
}

/** The artist a card stands for: an artist card is the artist itself, anything else uses its credited artist. */
export function feedbackArtistName(item: MusicDiscoveryItem): string {
  return musicFeedbackName(item);
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/** True when the card belongs to an artist the user just hid (compared case-insensitively). */
export function isHiddenByFeedback(
  item: MusicDiscoveryItem,
  hidden: ReadonlySet<string>,
  hiddenGenres: ReadonlySet<string> = EMPTY_SET,
): boolean {
  if (hidden.size > 0 && hidden.has(feedbackArtistName(item).toLowerCase())) return true;
  return hiddenGenres.size > 0 && (item.genres ?? []).some((g) => hiddenGenres.has(g.trim().toLowerCase()));
}

/** Rows without the cards of hidden artists; returns the same array when nothing is hidden. */
export function withoutHiddenArtists(
  rows: readonly MusicDiscoveryRow[],
  hidden: ReadonlySet<string>,
  hiddenGenres: ReadonlySet<string> = EMPTY_SET,
): readonly MusicDiscoveryRow[] {
  if (hidden.size === 0 && hiddenGenres.size === 0) return rows;
  return rows.map((row) => {
    const items = row.items.filter((item) => !isHiddenByFeedback(item, hidden, hiddenGenres));
    return items.length === row.items.length ? row : { ...row, items };
  });
}

/** Set with `name` added (hide) or removed (undo / failed save); same lower-cased key as the filter. */
export function nextHiddenSet(hidden: ReadonlySet<string>, name: string, hide: boolean): ReadonlySet<string> {
  const lower = name.trim().toLowerCase();
  if (hide === hidden.has(lower)) return hidden;
  const next = new Set(hidden);
  if (hide) next.add(lower);
  else next.delete(lower);
  return next;
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** The notice text for an artist tap, built from what the server says it changed (zero parts are skipped). */
export function feedbackToastMessage(kind: Exclude<CardFeedbackKind, 'hide_genre'>, name: string, effect: TasteFeedbackEffect): string {
  if (kind === 'hide_artist') {
    const parts = [`Not for me: ${name}`];
    if (effect.hidden > 0) parts.push(`${plural(effect.hidden, 'similar artist')} lowered`);
    return parts.join(' · ');
  }
  const parts = [`More like ${name}`];
  if (effect.lifted > 0) parts.push(`${plural(effect.lifted, 'similar artist')} lifted`);
  if (effect.favouriteAdded) parts.push('added to favourites');
  else if (effect.favouritesFull) parts.push('favourites full');
  if (effect.ratingSentTo.length > 0) parts.push(`rating sent to ${effect.ratingSentTo.join(', ')}`);
  return parts.join(' · ');
}

/** The event a feedback choice reports, or null for cards that are not artist cards. */
export function feedbackEvent(item: MusicDiscoveryItem, kind: CardFeedbackKind): 'more' | 'hidden' | null {
  if (!isArtistCard(item) || kind === 'hide_genre') return null;
  return kind === 'more_artist' ? 'more' : 'hidden';
}

export interface RunMusicTasteFeedbackArgs {
  readonly kind: CardFeedbackKind;
  readonly artistName: string;
  readonly genre?: string;
  readonly userId: number | null;
  readonly csrfToken: string | null;
  readonly toast: Pick<ToastApi, 'success' | 'error'>;
  readonly onBeforeSend?: () => void;
}

/**
 * Shared taste-feedback handler (More like / Not for me / Hide genre) with optimistic
 * hide + undo toast. Reused by both Discover rows and the shared `music` title-action adapter.
 */
export async function runMusicTasteFeedback({
  kind,
  artistName,
  genre,
  userId,
  csrfToken,
  toast,
  onBeforeSend,
}: RunMusicTasteFeedbackArgs): Promise<void> {
  if (!csrfToken) return;

  if (kind === 'hide_genre') {
    const genreName = (genre ?? '').trim();
    if (!genreName) return;
    tasteHiddenStore.hide(userId, 'genre', genreName);
    try {
      await sendTasteFeedback({ kind, name: genreName }, csrfToken);
      toast.success(`Hidden ${capitalizeGenre(genreName)}`, {
        action: {
          label: 'Undo',
          onClick: () => {
            undoTasteFeedback('hide_genre', genreName, csrfToken)
              .then(() => {
                tasteHiddenStore.unhide(userId, 'genre', genreName);
                toast.success(`Restored ${capitalizeGenre(genreName)}`);
              })
              .catch((err: unknown) => {
                toast.error(err instanceof Error ? err.message : 'Could not undo that');
              });
          },
        },
      });
    } catch (err: unknown) {
      tasteHiddenStore.unhide(userId, 'genre', genreName);
      toast.error(err instanceof Error ? err.message : 'Could not save that');
    }
    return;
  }

  const name = artistName.trim();
  if (!name) return;
  onBeforeSend?.();
  if (kind === 'hide_artist') tasteHiddenStore.hide(userId, 'artist', name);
  try {
    const res = await sendTasteFeedback({ kind, name }, csrfToken);
    const lower = name.toLowerCase();
    const stored = res.hiddenArtists.find((a) => a.name.trim().toLowerCase() === lower);
    const options =
      kind === 'hide_artist' && stored
        ? {
            action: {
              label: 'Undo',
              onClick: () => {
                undoTasteFeedback('hide_artist', stored.key, csrfToken)
                  .then(() => {
                    tasteHiddenStore.unhide(userId, 'artist', name);
                    toast.success(`Restored ${name}`);
                  })
                  .catch((err: unknown) => {
                    toast.error(err instanceof Error ? err.message : 'Could not undo that');
                  });
              },
            },
          }
        : undefined;
    toast.success(feedbackToastMessage(kind, name, res.effect), options);
  } catch (err: unknown) {
    if (kind === 'hide_artist') tasteHiddenStore.unhide(userId, 'artist', name);
    toast.error(err instanceof Error ? err.message : 'Could not save that');
  }
}

export type SetupBanner =
  | { readonly kind: 'pick'; readonly listenbrainz: boolean }
  | { readonly kind: 'listenbrainz'; readonly hasListens: boolean }
  | null;

export interface SetupBannerInput {
  /** False hides the whole banner (no taste source). */
  readonly tasteAvailable: boolean;
  /** Favourite artists record says onboarding is done; null while unknown. */
  readonly onboardingDone: boolean | null;
  readonly setup: MusicForMeSetup | null;
  readonly lbPromptDismissed: boolean;
}

/**
 * Which setup banner Music Discover shows, with the same conditions as TrackSeerr: the pick banner while the
 * user has not finished or skipped onboarding, else the ListenBrainz nudge when it is not connected and not dismissed.
 */
export function musicSetupBanner(input: SetupBannerInput): SetupBanner {
  if (!input.tasteAvailable) return null;
  if (input.onboardingDone === false) {
    return { kind: 'pick', listenbrainz: input.setup !== null };
  }
  const needs = tasteSetupNeeds(input.setup);
  if (needs.listenbrainz && !input.lbPromptDismissed) {
    return { kind: 'listenbrainz', hasListens: needs.listenbrainzHasListens };
  }
  return null;
}

/** Up to four distinct cover images for the banner mosaic; artist covers first. */
export function bannerArtUrls(rows: readonly MusicDiscoveryRow[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  const collect = (artistsOnly: boolean): void => {
    for (const row of rows) {
      for (const item of row.items) {
        if (urls.length >= 4) return;
        if (artistsOnly && item.itemType !== 'artist') continue;
        const url = item.coverUrl;
        if (url && !seen.has(url)) {
          seen.add(url);
          urls.push(url);
        }
      }
    }
  };
  collect(true);
  collect(false);
  return urls;
}
