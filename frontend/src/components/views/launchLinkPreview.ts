import { launchLinkVisibleToUsers, type LaunchLinkVisibility } from '@homelobby/shared';

export const LAUNCH_LINK_OPTIONS: ReadonlyArray<{
  readonly value: LaunchLinkVisibility;
  readonly label: string;
}> = [
  { value: 'auto', label: 'Automatic (hide LAN addresses)' },
  { value: 'shown', label: 'Always show' },
  { value: 'hidden', label: 'Never show' },
];

/** One-line live preview of what regular users get for a launch link setting. */
export function launchLinkPreviewText(visibility: LaunchLinkVisibility, launchUrl: string): string {
  return launchLinkVisibleToUsers(visibility, launchUrl.trim())
    ? 'Users will see this link.'
    : "Users won't see this link; they still see the card, its health and app links.";
}
