const VIEW_KEY = 'homelobby.discover.music.view';

export type MusicViewMode = 'rows' | 'map';

export function readMusicViewPreference(): MusicViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'rows';
  } catch (err: unknown) {
    console.warn('Could not read the saved Music view', err instanceof Error ? err.message : err);
    return 'rows';
  }
}

export function writeMusicViewPreference(mode: MusicViewMode): void {
  try {
    localStorage.setItem(VIEW_KEY, mode);
  } catch (err: unknown) {
    console.warn('Could not save the Music view', err instanceof Error ? err.message : err);
  }
}

/**
 * Map mode needs the saved preference and at least one taste source. While the sources are
 * still loading the saved choice stands, so a saved Map does not flash Rows first.
 */
export function resolveMusicViewMode(
  sourceCount: number,
  preferred: MusicViewMode,
  sourcesReady: boolean = true,
): MusicViewMode {
  if (preferred !== 'map') return 'rows';
  if (!sourcesReady) return 'map';
  return sourceCount > 0 ? 'map' : 'rows';
}
