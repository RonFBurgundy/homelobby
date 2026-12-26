import { useId, type RefObject } from 'react';
import type {
  MediaAvailabilityStatus,
  MediaRequestOptions,
  MediaRequestSelectedOptions,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import { StatusChip, type StatusTone } from '../../ui';
import { SeerrAdvancedOptionsSection } from './SeerrAdvancedOptionsSection';

export function isSeasonStandardRequestable(status: MediaAvailabilityStatus): boolean {
  return status === 'unknown' || status === 'partially_available';
}

export function isSeasonSelectable(season: SeerrSeasonInfo, request4k: boolean): boolean {
  if (season.seasonNumber <= 0) {
    return false;
  }
  return request4k || isSeasonStandardRequestable(season.status);
}

export function getSelectableSeasonNumbers(
  seasons: readonly SeerrSeasonInfo[],
  request4k: boolean,
): number[] {
  return seasons.filter((s) => isSeasonSelectable(s, request4k)).map((s) => s.seasonNumber);
}

export function toggleSeasonInSelection(
  selected: readonly number[],
  seasonNumber: number,
): number[] {
  return selected.includes(seasonNumber)
    ? selected.filter((n) => n !== seasonNumber)
    : [...selected, seasonNumber].sort((a, b) => a - b);
}

export function filterValidSelection(
  selected: readonly number[],
  seasons: readonly SeerrSeasonInfo[],
  request4k: boolean,
): number[] {
  const valid = new Set(getSelectableSeasonNumbers(seasons, request4k));
  return selected.filter((n) => valid.has(n));
}

export function computePickerSummary(
  seasons: readonly SeerrSeasonInfo[],
  selected: readonly number[],
): { readonly seasonCount: number; readonly episodeCount: number } {
  const selectedSet = new Set(selected);
  let seasonCount = 0;
  let episodeCount = 0;
  for (const season of seasons) {
    if (selectedSet.has(season.seasonNumber)) {
      seasonCount += 1;
      episodeCount += season.episodeCount;
    }
  }
  return { seasonCount, episodeCount };
}

export function formatPickerSubmitLabel(
  seasonCount: number,
  episodeCount: number,
  quotaLeft: number | null,
  submitting: boolean,
  onBehalfOfName?: string | null,
  ignoreQuota?: boolean,
): string {
  if (submitting) {
    return 'Requesting\u2026';
  }
  const seasonUnit = seasonCount === 1 ? 'season' : 'seasons';
  const episodeUnit = episodeCount === 1 ? 'episode' : 'episodes';
  const forTarget = onBehalfOfName ? ` for ${onBehalfOfName}` : '';
  const quotaSuffix =
    !onBehalfOfName && !ignoreQuota && quotaLeft !== null ? ` \u00b7 ${quotaLeft} left` : '';
  return `Request ${seasonCount} ${seasonUnit}${forTarget} \u00b7 ${episodeCount} ${episodeUnit}${quotaSuffix}`;
}

function seasonStatusChip(status: MediaAvailabilityStatus): {
  readonly tone: StatusTone;
  readonly label: string;
} {
  switch (status) {
    case 'available':
      return { tone: 'success', label: 'Available' };
    case 'partially_available':
      return { tone: 'attention', label: 'Partial' };
    case 'processing':
      return { tone: 'info', label: 'Processing' };
    case 'pending':
      return { tone: 'attention', label: 'Requested' };
    default:
      return { tone: 'neutral', label: 'Not requested' };
  }
}

export interface SeerrSeasonPickerProps {
  readonly seasons: readonly SeerrSeasonInfo[];
  readonly selectedSeasons: readonly number[];
  readonly request4k: boolean;
  readonly supports4k: boolean;
  readonly submitting: boolean;
  readonly quotaLeft: number | null;
  readonly headingRef?: RefObject<HTMLHeadingElement>;
  readonly headingId?: string;
  readonly confirmButtonRef?: RefObject<HTMLButtonElement>;
  readonly onToggleSeason: (seasonNumber: number) => void;
  readonly onSelectAllMissing: () => void;
  readonly onClear: () => void;
  readonly onToggle4k: (next: boolean) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
  /** Optional Seerr advanced request options (shown only when `advancedOptions.canAdvanced` is true). */
  readonly advancedOptions?: MediaRequestOptions | null;
  readonly advancedSelected?: MediaRequestSelectedOptions;
  readonly advancedLoading?: boolean;
  readonly advancedError?: string | null;
  readonly onSelectServer?: (serverId: number) => void;
  readonly onSelectProfile?: (profileId: number) => void;
  readonly onSelectRootFolder?: (rootFolder: string) => void;
  readonly onSelectLanguageProfile?: (languageProfileId: number) => void;
  readonly onToggleTag?: (tagId: number) => void;
  readonly onBehalfOfSeerrUserId?: number | null;
  readonly onBehalfOfName?: string | null;
  readonly ignoreQuota?: boolean;
  readonly onSelectOnBehalfOfUser?: (seerrUserId: number | null) => void;
  readonly onToggleIgnoreQuota?: (ignore: boolean) => void;
}

const EMPTY_ADVANCED_SELECTED: MediaRequestSelectedOptions = {
  serverId: null,
  profileId: null,
  rootFolder: null,
  languageProfileId: null,
  tags: [],
};

/**
 * Inline TV season picker: starts with nothing selected, disables already-available/requested
 * seasons (unless 4K is enabled), offers explicit opt-in controls, and shows episode/quota counts.
 * For advanced Seerr viewers, embeds `SeerrAdvancedOptionsSection` (choosing a 4K server replaces
 * the standalone 4K toggle).
 */
export function SeerrSeasonPicker({
  seasons,
  selectedSeasons,
  request4k,
  supports4k,
  submitting,
  quotaLeft,
  headingRef,
  headingId,
  confirmButtonRef,
  onToggleSeason,
  onSelectAllMissing,
  onClear,
  onToggle4k,
  onSubmit,
  onCancel,
  advancedOptions = null,
  advancedSelected = EMPTY_ADVANCED_SELECTED,
  advancedLoading = false,
  advancedError = null,
  onSelectServer,
  onSelectProfile,
  onSelectRootFolder,
  onSelectLanguageProfile,
  onToggleTag,
  onBehalfOfSeerrUserId = null,
  onBehalfOfName = null,
  ignoreQuota = false,
  onSelectOnBehalfOfUser,
  onToggleIgnoreQuota,
}: SeerrSeasonPickerProps): JSX.Element {
  const baseCheckboxId = useId();
  const fourKToggleId = useId();

  // Choosing a 4K server from the advanced Destination Server dropdown replaces the standalone 4K
  // checkbox; non-advanced 4K viewers keep the standalone 4K toggle.
  const serverControls4k = Boolean(
    advancedOptions?.canAdvanced && advancedOptions.servers.some((s) => s.is4k),
  );
  const showStandalone4kToggle = supports4k && !serverControls4k;

  const selectableNumbers = getSelectableSeasonNumbers(seasons, request4k);
  const selectedSet = new Set(selectedSeasons);
  const summary = computePickerSummary(seasons, selectedSeasons);
  const submitDisabled = summary.seasonCount === 0 || submitting || advancedLoading;

  return (
    <div className="rounded-card border border-line-subtle bg-card p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-2.5">
        <h5
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="font-mono text-xs font-semibold uppercase tracking-wider text-ink focus:outline-none"
        >
          Choose seasons
        </h5>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={submitting || selectableNumbers.length === 0}
            onClick={onSelectAllMissing}
            className="tape-deck-btn min-h-[32px] px-2 py-1 text-micro text-ink-secondary disabled:opacity-50 sm:min-h-0"
          >
            Select all missing
          </button>
          <button
            type="button"
            disabled={submitting || selectedSeasons.length === 0}
            onClick={onClear}
            className="tape-deck-btn min-h-[32px] px-2 py-1 text-micro text-ink-secondary disabled:opacity-50 sm:min-h-0"
          >
            Clear
          </button>
          {showStandalone4kToggle && (
            <label
              htmlFor={fourKToggleId}
              className="flex cursor-pointer items-center gap-1.5 rounded-ctl border border-line bg-surface px-2 py-1 text-xs font-medium text-ink"
            >
              <input
                id={fourKToggleId}
                name="seerr-request-4k"
                type="checkbox"
                checked={request4k}
                disabled={submitting}
                onChange={(event) => onToggle4k(event.target.checked)}
                className="h-3.5 w-3.5 rounded-ctl border-line bg-obsidian accent-amber"
              />
              <span>4K</span>
            </label>
          )}
        </div>
      </div>

      <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
        {seasons.map((season) => {
          const selectable = isSeasonSelectable(season, request4k);
          const checked = selectable && selectedSet.has(season.seasonNumber);
          const inputId = `${baseCheckboxId}-season-${season.seasonNumber}`;
          const chip = seasonStatusChip(season.status);
          const displayName = season.name || `Season ${season.seasonNumber}`;
          const epText = `${season.episodeCount} ${season.episodeCount === 1 ? 'ep' : 'eps'}`;

          return (
            <label
              key={season.seasonNumber}
              htmlFor={inputId}
              className={`flex items-center justify-between gap-3 rounded-ctl border px-2.5 py-2 text-xs transition-colors ${
                !selectable
                  ? 'cursor-not-allowed border-line-subtle bg-surface opacity-60'
                  : 'cursor-pointer border-line bg-elevated hover:border-amber/40'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <input
                  id={inputId}
                  name={`seerr-season-${season.seasonNumber}`}
                  type="checkbox"
                  checked={checked}
                  disabled={!selectable || submitting}
                  onChange={() => onToggleSeason(season.seasonNumber)}
                  className="h-4 w-4 shrink-0 rounded-ctl border-line bg-obsidian accent-amber"
                />
                <span className="truncate font-medium text-ink">{displayName}</span>
                <span className="shrink-0 text-micro text-ink-secondary">{epText}</span>
              </div>

              <StatusChip tone={chip.tone} label={chip.label} title={`${displayName} \u00b7 ${chip.label} (${epText})`} />
            </label>
          );
        })}
      </div>

      {(advancedOptions?.canAdvanced ||
        advancedOptions?.canRequestAsOtherUser ||
        advancedOptions?.canBypassQuota) &&
        onSelectServer &&
        onSelectProfile &&
        onSelectRootFolder &&
        onSelectLanguageProfile &&
        onToggleTag && (
          <SeerrAdvancedOptionsSection
            mediaType="tv"
            options={advancedOptions}
            selected={advancedSelected}
            loading={advancedLoading}
            error={advancedError}
            disabled={submitting}
            onBehalfOfSeerrUserId={onBehalfOfSeerrUserId}
            ignoreQuota={ignoreQuota}
            onSelectServer={onSelectServer}
            onSelectProfile={onSelectProfile}
            onSelectRootFolder={onSelectRootFolder}
            onSelectLanguageProfile={onSelectLanguageProfile}
            onToggleTag={onToggleTag}
            onSelectOnBehalfOfUser={onSelectOnBehalfOfUser}
            onToggleIgnoreQuota={onToggleIgnoreQuota}
          />
        )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-subtle pt-2.5">
        <button
          ref={confirmButtonRef}
          type="button"
          disabled={submitDisabled}
          title={summary.seasonCount === 0 ? 'Pick at least one season' : undefined}
          aria-busy={submitting ? 'true' : undefined}
          onClick={onSubmit}
          className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-amber disabled:opacity-50 sm:min-h-0"
        >
          {formatPickerSubmitLabel(
            summary.seasonCount,
            summary.episodeCount,
            quotaLeft,
            submitting,
            onBehalfOfName,
            ignoreQuota,
          )}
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
