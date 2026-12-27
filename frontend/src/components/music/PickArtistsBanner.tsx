import { Check, Heart, Radio, Upload, X } from 'lucide-react';

export interface PickArtistsBannerProps {
  readonly onStart?: () => void;
  readonly onDismiss: () => void;
  readonly isDismissing?: boolean;
  readonly artUrls: readonly string[];
  readonly listenBrainz?: { readonly connected: boolean; readonly onSetup: () => void };
  readonly onImportHistory?: () => void;
  /** Replaces the default blurb under the title. */
  readonly message?: string;
}

/** One wide hero card at the top of the feed that invites the user to pick favourite artists. */
export function PickArtistsBanner({
  onStart,
  onDismiss,
  isDismissing = false,
  artUrls,
  listenBrainz,
  onImportHistory,
  message,
}: PickArtistsBannerProps): JSX.Element {
  const tiles = artUrls.slice(0, 4);
  return (
    <section
      aria-label="Make Discover yours"
      className="relative overflow-hidden rounded-card border border-line-subtle bg-card"
    >
      <button
        type="button"
        onClick={onDismiss}
        disabled={isDismissing}
        aria-label="Not now"
        title="Not now"
        className="absolute right-0 top-0 z-10 inline-flex h-11 w-11 items-center justify-center text-ink-muted hover:text-ink/90 disabled:opacity-50"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 p-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4 sm:p-4">
        <div className="relative flex h-28 w-28 items-center justify-center overflow-hidden rounded-card border-2 border-amber/70 bg-obsidian shadow-xl sm:h-36 sm:w-36">
          {tiles.length >= 4 ? (
            <div className="grid h-full w-full grid-cols-2 grid-rows-2">
              {tiles.map((url) => (
                <img
                  key={url}
                  src={url}
                  alt=""
                  width={72}
                  height={72}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ))}
            </div>
          ) : (
            <Heart className="h-10 w-10 text-amber" aria-hidden="true" />
          )}
        </div>
        <div className="flex min-w-0 flex-col justify-between gap-2 pr-8">
          <div className="min-w-0">
            <span className="font-mono text-micro uppercase tracking-widest text-amber">For you</span>
            <h2 className="font-mono text-lg font-black leading-tight tracking-tight text-ink sm:text-3xl">
              Make Discover yours
            </h2>
          </div>
          <p className="text-sm text-ink/85">
            {message ??
              (onStart
                ? "Pick a few artists you love and we'll tune your picks and mixes."
                : 'Connect ListenBrainz and your listening will shape your picks and mixes.')}
          </p>
        </div>
        <div className="col-span-2 mt-2 flex flex-col gap-2 sm:mt-3 sm:flex-row">
          {onStart ? (
            <button
              type="button"
              onClick={onStart}
              className="tape-deck-btn min-h-[44px] w-full flex-1 justify-center px-3 text-micro text-amber sm:min-h-[32px]"
            >
              <Heart className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pick artists</span>
            </button>
          ) : null}
          {listenBrainz ? (
            listenBrainz.connected ? (
              <button
                type="button"
                disabled
                className="tape-deck-btn min-h-[44px] w-full flex-1 justify-center px-3 text-micro opacity-70 sm:min-h-[32px]"
              >
                <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                <span className="overflow-hidden whitespace-nowrap">
                  <span className="sm:hidden">Connected</span>
                  <span className="hidden sm:inline">ListenBrainz connected</span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={listenBrainz.onSetup}
                className="tape-deck-btn min-h-[44px] w-full flex-1 justify-center px-3 text-micro text-ink/90 sm:min-h-[32px]"
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="overflow-hidden whitespace-nowrap">
                  <span className="sm:hidden">ListenBrainz</span>
                  <span className="hidden sm:inline">Connect ListenBrainz</span>
                </span>
              </button>
            )
          ) : null}
          {onImportHistory ? (
            <button
              type="button"
              onClick={onImportHistory}
              className="tape-deck-btn min-h-[44px] w-full flex-1 justify-center px-3 text-micro text-ink/90 sm:min-h-[32px]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Import listening history</span>
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
