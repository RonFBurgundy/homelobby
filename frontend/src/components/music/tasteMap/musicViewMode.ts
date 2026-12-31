export type MusicViewMode = 'rows' | 'map';

/**
 * Map mode needs the map to have been chosen and at least one taste source. While the sources are
 * still loading the choice stands.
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
