import { describe, expect, it } from 'vitest';
import { needsListeningHistory } from '../mixSetup';

describe('needsListeningHistory', () => {
  it('matches only the stable insufficient_history code', () => {
    expect(needsListeningHistory('insufficient_history')).toBe(true);
    expect(needsListeningHistory('cooldown')).toBe(false);
    expect(needsListeningHistory(null)).toBe(false);
    expect(needsListeningHistory(undefined)).toBe(false);
  });
});
