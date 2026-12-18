/** True when the user hid the "Recently Requested" row in their Discover layout prefs. */
export function isRecentRowHidden(
  prefs: readonly { readonly key: string; readonly hidden: boolean }[],
): boolean {
  return prefs.some((pref) => pref.key === 'recently_requested' && pref.hidden);
}
