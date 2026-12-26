import type { RefObject } from 'react';
import type {
  MediaRequestOptions,
  MediaRequestSelectedOptions,
  MediaRequestServerOption,
} from '@homelobby/shared';
import { SeerrAdvancedOptionsSection } from './SeerrAdvancedOptionsSection';

export interface SeerrMovieRequestPanelProps {
  readonly options: MediaRequestOptions | null;
  readonly selected: MediaRequestSelectedOptions;
  readonly selectedServer: MediaRequestServerOption | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly submitting: boolean;
  readonly quotaLeft: number | null;
  readonly headingRef?: RefObject<HTMLHeadingElement>;
  readonly headingId?: string;
  readonly confirmButtonRef?: RefObject<HTMLButtonElement>;
  readonly onSelectServer: (serverId: number) => void;
  readonly onSelectProfile: (profileId: number) => void;
  readonly onSelectRootFolder: (rootFolder: string) => void;
  readonly onToggleTag: (tagId: number) => void;
  readonly onBehalfOfSeerrUserId?: number | null;
  readonly onBehalfOfName?: string | null;
  readonly ignoreQuota?: boolean;
  readonly onSelectOnBehalfOfUser?: (seerrUserId: number | null) => void;
  readonly onToggleIgnoreQuota?: (ignore: boolean) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}

/**
 * Inline movie request options panel opened from the movie `Request ▾` menu for advanced viewers.
 * Mirrors Seerr's `MovieRequestModal` + `AdvancedRequester` (`seerr-team/seerr`) inside HomeLobby's
 * tactile tape-deck detail window.
 */
export function SeerrMovieRequestPanel({
  options,
  selected,
  selectedServer,
  loading,
  error,
  submitting,
  quotaLeft,
  headingRef,
  headingId,
  confirmButtonRef,
  onSelectServer,
  onSelectProfile,
  onSelectRootFolder,
  onToggleTag,
  onBehalfOfSeerrUserId = null,
  onBehalfOfName = null,
  ignoreQuota = false,
  onSelectOnBehalfOfUser,
  onToggleIgnoreQuota,
  onSubmit,
  onCancel,
}: SeerrMovieRequestPanelProps): JSX.Element {
  const is4k = selectedServer?.is4k === true;
  const quotaSuffix = !onBehalfOfName && !ignoreQuota && quotaLeft !== null ? ` \u00b7 ${quotaLeft} left` : '';
  const baseLabel = is4k ? 'Request in 4K' : 'Request';
  const targetLabel = onBehalfOfName ? `${baseLabel} for ${onBehalfOfName}` : baseLabel;
  const submitLabel = submitting
    ? 'Requesting\u2026'
    : `${targetLabel}${quotaSuffix}`;

  return (
    <div
      data-testid="seerr-movie-request-panel"
      className="rounded-card border border-line-subtle bg-card p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h5
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="font-mono text-xs font-semibold uppercase tracking-wider text-ink focus:outline-none"
        >
          Request options
        </h5>
      </div>

      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={options}
        selected={selected}
        loading={loading}
        error={error}
        disabled={submitting}
        onBehalfOfSeerrUserId={onBehalfOfSeerrUserId}
        ignoreQuota={ignoreQuota}
        onSelectServer={onSelectServer}
        onSelectProfile={onSelectProfile}
        onSelectRootFolder={onSelectRootFolder}
        onSelectLanguageProfile={() => undefined}
        onToggleTag={onToggleTag}
        onSelectOnBehalfOfUser={onSelectOnBehalfOfUser}
        onToggleIgnoreQuota={onToggleIgnoreQuota}
      />

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-subtle pt-2.5">
        <button
          ref={confirmButtonRef}
          type="button"
          disabled={submitting || loading || (Boolean(options?.canAdvanced) && selected.serverId === null)}
          aria-busy={submitting ? 'true' : undefined}
          onClick={onSubmit}
          className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-amber disabled:opacity-50 sm:min-h-0"
        >
          {submitLabel}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={onCancel}
          className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-ink-secondary disabled:opacity-50 sm:min-h-0"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
