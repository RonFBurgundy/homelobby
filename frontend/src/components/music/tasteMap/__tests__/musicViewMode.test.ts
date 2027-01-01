import { describe, expect, it } from 'vitest';
import { resolveMusicViewMode } from '../musicViewMode';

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
