import { describe, expect, it } from 'vitest';
import { resolveMusicViewMode, shouldShowMusicViewToggle } from '../musicViewMode';

describe('shouldShowMusicViewToggle', () => {
  it('shows only with the filter active, sources present and no search', () => {
    expect(shouldShowMusicViewToggle({ filterActive: true, sourceCount: 1, searchActive: false })).toBe(true);
    expect(shouldShowMusicViewToggle({ filterActive: false, sourceCount: 1, searchActive: false })).toBe(false);
    expect(shouldShowMusicViewToggle({ filterActive: true, sourceCount: 0, searchActive: false })).toBe(false);
    expect(shouldShowMusicViewToggle({ filterActive: true, sourceCount: 2, searchActive: true })).toBe(false);
  });
});

describe('resolveMusicViewMode', () => {
  it('uses the map only when preferred and a source exists', () => {
    expect(resolveMusicViewMode(1, 'map')).toBe('map');
    expect(resolveMusicViewMode(0, 'map')).toBe('rows');
    expect(resolveMusicViewMode(3, 'rows')).toBe('rows');
  });

  it('keeps the saved Map while taste sources are still loading', () => {
    expect(resolveMusicViewMode(0, 'map', false)).toBe('map');
    expect(resolveMusicViewMode(0, 'rows', false)).toBe('rows');
    expect(resolveMusicViewMode(0, 'map', true)).toBe('rows');
  });
});
