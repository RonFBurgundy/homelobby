import { Heart, Radio } from 'lucide-react';
import type { MusicForMeSetup } from '@homelobby/shared';

/** Text of the ListenBrainz nudge for a user who already has listens but has not connected ListenBrainz. */
export const LISTENBRAINZ_HISTORY_NUDGE = 'Connect ListenBrainz for picks from your full history';

export interface TasteSetupNeeds {
  readonly picks: boolean;
  readonly listenbrainz: boolean;
  readonly listenbrainzHasListens: boolean;
}

/**
 * Which setup lines apply. Picks are offered only while the user has no listening history. ListenBrainz is offered
 * whenever it is not connected; `listenbrainzHasListens` selects the "full history" wording.
 */
export function tasteSetupNeeds(setup: MusicForMeSetup | null | undefined): TasteSetupNeeds {
  if (!setup) return { picks: false, listenbrainz: false, listenbrainzHasListens: false };
  return {
    picks: !setup.hasPicks && !setup.hasListens,
    listenbrainz: !setup.listenbrainzConnected,
    listenbrainzHasListens: setup.hasListens,
  };
}

export interface TasteSetupLineProps {
  readonly showPicks?: boolean;
  readonly showListenBrainz: boolean;
  readonly onPickArtists?: () => void;
  readonly onSetupListenBrainz: () => void;
}

/** Up to two full-width lines that point the user at the inputs Discover and mixes are built from. */
export function TasteSetupLine({
  showPicks = false,
  showListenBrainz,
  onPickArtists,
  onSetupListenBrainz,
}: TasteSetupLineProps): JSX.Element | null {
  if (!showPicks && !showListenBrainz) return null;
  return (
    <div className="space-y-3 rounded-[4px] border border-line-subtle bg-card p-3">
      {showPicks && onPickArtists ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm text-neutral-300">
            <Heart className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>Pick a few artists you love to tailor Discover and your mixes</span>
          </div>
          <button
            type="button"
            onClick={onPickArtists}
            className="tape-deck-btn h-8 px-3 text-micro text-neutral-200"
          >
            Pick artists
          </button>
        </div>
      ) : null}
      {showListenBrainz ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm text-neutral-300">
            <Radio className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>Connect ListenBrainz so your listening shapes Discover</span>
          </div>
          <button
            type="button"
            onClick={onSetupListenBrainz}
            className="tape-deck-btn h-8 px-3 text-micro text-neutral-200"
          >
            Set up
          </button>
        </div>
      ) : null}
    </div>
  );
}
