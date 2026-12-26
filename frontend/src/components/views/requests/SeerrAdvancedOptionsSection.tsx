import { useId } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  MediaRequestOptions,
  MediaRequestProfileOption,
  MediaRequestSelectedOptions,
  MediaRequestType,
} from '@homelobby/shared';

export interface AdvancedRequestFields {
  readonly serverId?: number;
  readonly profileId?: number;
  readonly rootFolder?: string;
  readonly languageProfileId?: number;
  readonly tags?: number[];
  readonly onBehalfOfSeerrUserId?: number;
  readonly ignoreQuota?: boolean;
}

/**
 * Mirrors Seerr's `AdvancedRequester` visibility guard (`seerr-team/seerr`:
 * `src/components/RequestModal/AdvancedRequester/index.tsx`): renders when the viewer has
 * `canRequestAsOtherUser` / `canBypassQuota`, or when `canAdvanced` is enabled and at least one
 * destination server, quality profile, root folder, language profile, or tag choice exists.
 */
export function hasAdvancedOptions(options: MediaRequestOptions | null): boolean {
  if (!options) {
    return false;
  }
  if (options.canRequestAsOtherUser || options.canBypassQuota) {
    return true;
  }
  if (!options.canAdvanced || options.servers.length === 0) {
    return false;
  }
  return (
    options.servers.length > 1 ||
    options.profiles.length > 1 ||
    options.rootFolders.length > 1 ||
    options.languageProfiles.length > 1 ||
    options.tags.length > 0
  );
}

/**
 * Formats root folder free space matching Seerr's `formatBytes` display in `AdvancedRequester`.
 */
export function formatFreeSpace(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const unit = units[idx] ?? 'B';
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

/**
 * Sorts quality profiles using Seerr's `AdvancedRequester` locale-numeric comparator.
 */
export function sortProfilesByName(
  profiles: readonly MediaRequestProfileOption[],
): MediaRequestProfileOption[] {
  return [...profiles].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

/**
 * Builds the optional advanced request fields to attach to `POST /api/requests/media`.
 * Returns an empty object when the viewer does not have `canAdvanced`.
 */
export function buildAdvancedRequestPayload(
  options: MediaRequestOptions | null,
  selected: MediaRequestSelectedOptions,
  mediaType: MediaRequestType,
  extra?: {
    readonly onBehalfOfSeerrUserId?: number | null;
    readonly ignoreQuota?: boolean;
  },
): AdvancedRequestFields {
  const advancedServerFields: AdvancedRequestFields =
    options?.canAdvanced && selected.serverId !== null
      ? {
          serverId: selected.serverId,
          ...(selected.profileId !== null ? { profileId: selected.profileId } : {}),
          ...(selected.rootFolder !== null && selected.rootFolder.length > 0
            ? { rootFolder: selected.rootFolder }
            : {}),
          ...(mediaType === 'tv' && selected.languageProfileId !== null
            ? { languageProfileId: selected.languageProfileId }
            : {}),
          ...(options.tags.length > 0 ? { tags: [...selected.tags] } : {}),
        }
      : {};

  return {
    ...advancedServerFields,
    ...(options?.canRequestAsOtherUser &&
    extra?.onBehalfOfSeerrUserId !== null &&
    extra?.onBehalfOfSeerrUserId !== undefined
      ? { onBehalfOfSeerrUserId: extra.onBehalfOfSeerrUserId }
      : {}),
    ...(options?.canBypassQuota && extra?.ignoreQuota === true ? { ignoreQuota: true } : {}),
  };
}

export interface SeerrAdvancedOptionsSectionProps {
  readonly mediaType: MediaRequestType;
  readonly options: MediaRequestOptions | null;
  readonly selected: MediaRequestSelectedOptions;
  readonly loading: boolean;
  readonly error: string | null;
  readonly disabled?: boolean;
  readonly onBehalfOfSeerrUserId?: number | null;
  readonly ignoreQuota?: boolean;
  readonly onSelectServer: (serverId: number) => void;
  readonly onSelectProfile: (profileId: number) => void;
  readonly onSelectRootFolder: (rootFolder: string) => void;
  readonly onSelectLanguageProfile: (languageProfileId: number) => void;
  readonly onToggleTag: (tagId: number) => void;
  readonly onSelectOnBehalfOfUser?: (seerrUserId: number | null) => void;
  readonly onToggleIgnoreQuota?: (ignore: boolean) => void;
}

const SELECT_CLASS =
  'w-full rounded-ctl border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-amber/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Seerr-faithful advanced request options section (`seerr-team/seerr`:
 * `src/components/RequestModal/AdvancedRequester/index.tsx`), rendered in HomeLobby's
 * Obsidian & Matte Carbon tactile deck styling.
 */
export function SeerrAdvancedOptionsSection({
  mediaType,
  options,
  selected,
  loading,
  error,
  disabled = false,
  onBehalfOfSeerrUserId = null,
  ignoreQuota = false,
  onSelectServer,
  onSelectProfile,
  onSelectRootFolder,
  onSelectLanguageProfile,
  onToggleTag,
  onSelectOnBehalfOfUser,
  onToggleIgnoreQuota,
}: SeerrAdvancedOptionsSectionProps): JSX.Element | null {
  const baseId = useId();

  if (loading && !options) {
    return (
      <div className="mt-3 flex items-center gap-2 border-t border-line-subtle pt-3 text-xs text-ink-secondary">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber" aria-hidden="true" />
        <span>Loading request options…</span>
      </div>
    );
  }

  if (error && !options) {
    return (
      <div
        role="alert"
        className="mt-3 rounded-ctl border border-status-error/40 bg-status-error/10 px-2.5 py-2 text-xs text-status-error"
      >
        {error}
      </div>
    );
  }

  if (!options || (!loading && !hasAdvancedOptions(options))) {
    return null;
  }

  const canAdv = options.canAdvanced && options.servers.length > 0;
  const showServers = canAdv && options.servers.length > 1;
  const showProfiles = canAdv && (loading || options.profiles.length > 1);
  const showRootFolders = canAdv && (loading || options.rootFolders.length > 1);
  const showLanguageProfiles =
    canAdv && mediaType === 'tv' && (loading || options.languageProfiles.length > 1);
  const showTags = canAdv && options.tags.length > 0;
  const showRequestAs = options.canRequestAsOtherUser && Boolean(onSelectOnBehalfOfUser);
  const showBypassQuota = options.canBypassQuota && Boolean(onToggleIgnoreQuota);
  const sortedProfiles = sortProfilesByName(options.profiles);
  const selectedTagSet = new Set(selected.tags);
  const serverIdInput = `${baseId}-server`;
  const profileIdInput = `${baseId}-profile`;
  const rootFolderIdInput = `${baseId}-folder`;
  const languageIdInput = `${baseId}-language`;
  const requestAsIdInput = `${baseId}-request-as`;
  const ignoreQuotaIdInput = `${baseId}-ignore-quota`;
  const controlsDisabled = disabled || loading;

  return (
    <div
      data-testid="seerr-advanced-options"
      className="mt-3 space-y-3 border-t border-line-subtle pt-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h6 className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-secondary">
          Advanced
        </h6>
        {loading && (
          <span className="inline-flex items-center gap-1 text-micro text-ink-secondary">
            <Loader2 className="h-3 w-3 animate-spin text-amber" aria-hidden="true" />
            <span>Updating…</span>
          </span>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-2.5 py-1.5 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {(showServers || showProfiles || showRootFolders || showLanguageProfiles) && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {showServers && (
            <div className="space-y-1">
              <label
                htmlFor={serverIdInput}
                className="block font-mono text-micro uppercase tracking-wider text-ink-secondary"
              >
                Destination Server
              </label>
              <select
                id={serverIdInput}
                name="seerr-server"
                value={selected.serverId ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const parsed = Number.parseInt(event.target.value, 10);
                  if (Number.isInteger(parsed) && parsed >= 0) {
                    onSelectServer(parsed);
                  }
                }}
                className={SELECT_CLASS}
              >
                {options.servers.map((server) => (
                  <option key={`server-${server.id}`} value={server.id}>
                    {server.isDefault ? `${server.name} (Default)` : server.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showProfiles && (
            <div className="space-y-1">
              <label
                htmlFor={profileIdInput}
                className="block font-mono text-micro uppercase tracking-wider text-ink-secondary"
              >
                Quality Profile
              </label>
              <select
                id={profileIdInput}
                name="seerr-profile"
                value={selected.profileId ?? ''}
                disabled={controlsDisabled}
                onChange={(event) => {
                  const parsed = Number.parseInt(event.target.value, 10);
                  if (Number.isInteger(parsed) && parsed >= 0) {
                    onSelectProfile(parsed);
                  }
                }}
                className={SELECT_CLASS}
              >
                {loading && sortedProfiles.length === 0 ? (
                  <option value="">Loading…</option>
                ) : (
                  sortedProfiles.map((profile) => (
                    <option key={`profile-${profile.id}`} value={profile.id}>
                      {options.selected.profileId === profile.id
                        ? `${profile.name} (Default)`
                        : profile.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {showRootFolders && (
            <div className="space-y-1">
              <label
                htmlFor={rootFolderIdInput}
                className="block font-mono text-micro uppercase tracking-wider text-ink-secondary"
              >
                Root Folder
              </label>
              <select
                id={rootFolderIdInput}
                name="seerr-root-folder"
                value={selected.rootFolder ?? ''}
                disabled={controlsDisabled}
                onChange={(event) => onSelectRootFolder(event.target.value)}
                className={SELECT_CLASS}
              >
                {loading && options.rootFolders.length === 0 ? (
                  <option value="">Loading…</option>
                ) : (
                  options.rootFolders.map((folder) => {
                    const space = formatFreeSpace(folder.freeSpace);
                    const folderLabel = space ? `${folder.path} (${space})` : folder.path;
                    const displayLabel =
                      options.selected.rootFolder === folder.path
                        ? `${folderLabel} (Default)`
                        : folderLabel;
                    return (
                      <option key={`folder-${folder.id}`} value={folder.path}>
                        {displayLabel}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
          )}

          {showLanguageProfiles && (
            <div className="space-y-1">
              <label
                htmlFor={languageIdInput}
                className="block font-mono text-micro uppercase tracking-wider text-ink-secondary"
              >
                Language Profile
              </label>
              <select
                id={languageIdInput}
                name="seerr-language-profile"
                value={selected.languageProfileId ?? ''}
                disabled={controlsDisabled}
                onChange={(event) => {
                  const parsed = Number.parseInt(event.target.value, 10);
                  if (Number.isInteger(parsed) && parsed >= 0) {
                    onSelectLanguageProfile(parsed);
                  }
                }}
                className={SELECT_CLASS}
              >
                {loading && options.languageProfiles.length === 0 ? (
                  <option value="">Loading…</option>
                ) : (
                  options.languageProfiles.map((lp) => (
                    <option key={`language-${lp.id}`} value={lp.id}>
                      {options.selected.languageProfileId === lp.id
                        ? `${lp.name} (Default)`
                        : lp.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}
        </div>
      )}

      {showTags && (
        <fieldset className="space-y-1.5" disabled={controlsDisabled}>
          <legend className="font-mono text-micro uppercase tracking-wider text-ink-secondary">
            Tags
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {options.tags.map((tag) => {
              const checked = selectedTagSet.has(tag.id);
              const tagInputId = `${baseId}-tag-${tag.id}`;
              return (
                <label
                  key={`tag-${tag.id}`}
                  htmlFor={tagInputId}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-ctl border px-2 py-1 text-xs transition-colors ${
                    checked
                      ? 'border-amber/60 bg-amber/10 text-amber'
                      : 'border-line bg-surface text-ink-secondary hover:border-amber/40 hover:text-ink'
                  } ${controlsDisabled ? 'cursor-not-allowed opacity-50' : ''}`}
                >
                  <input
                    id={tagInputId}
                    name={`seerr-tag-${tag.id}`}
                    type="checkbox"
                    checked={checked}
                    disabled={controlsDisabled}
                    onChange={() => onToggleTag(tag.id)}
                    className="h-3.5 w-3.5 rounded-ctl border-line bg-obsidian accent-amber"
                  />
                  <span>{tag.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {mediaType === 'tv' && options.isAnime && (
        <p className="text-xs italic text-amber">* This series is an anime.</p>
      )}

      {(showRequestAs || showBypassQuota) && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {showRequestAs && onSelectOnBehalfOfUser && (
            <div className="space-y-1">
              <label
                htmlFor={requestAsIdInput}
                className="block font-mono text-micro uppercase tracking-wider text-ink-secondary"
              >
                Request as
              </label>
              <select
                id={requestAsIdInput}
                name="seerr-request-as"
                value={onBehalfOfSeerrUserId ?? ''}
                disabled={controlsDisabled}
                onChange={(event) => {
                  const raw = event.target.value;
                  if (raw === '') {
                    onSelectOnBehalfOfUser(null);
                    return;
                  }
                  const parsed = Number.parseInt(raw, 10);
                  if (Number.isInteger(parsed) && parsed > 0) {
                    onSelectOnBehalfOfUser(parsed);
                  }
                }}
                className={SELECT_CLASS}
              >
                <option value="">Yourself</option>
                {options.users.map((u) => (
                  <option key={`seerr-user-${u.id}`} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showBypassQuota && onToggleIgnoreQuota && (
            <div className="flex items-end">
              <label
                htmlFor={ignoreQuotaIdInput}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-ctl border px-2.5 py-2 text-xs transition-colors ${
                  ignoreQuota
                    ? 'border-amber/60 bg-amber/10 text-amber'
                    : 'border-line bg-surface text-ink-secondary hover:border-amber/40 hover:text-ink'
                } ${controlsDisabled ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                <input
                  id={ignoreQuotaIdInput}
                  name="seerr-ignore-quota"
                  type="checkbox"
                  checked={ignoreQuota}
                  disabled={controlsDisabled}
                  onChange={(event) => onToggleIgnoreQuota(event.target.checked)}
                  className="h-3.5 w-3.5 rounded-ctl border-line bg-obsidian accent-amber"
                />
                <span>Bypass quota</span>
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
