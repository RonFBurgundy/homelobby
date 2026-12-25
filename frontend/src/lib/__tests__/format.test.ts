import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDate,
  formatDateLabel,
  formatDateTime,
  formatDollars,
  formatDuration,
  formatDurationMs,
  formatTime,
  formatTrackDuration,
  formatTrackDurationMinutes,
  formatTrackDurationPlaceholder,
} from '../format';

// Locale- and timezone-dependent output is compared against the same Intl call the
// formatters use, so the suite is stable on any host; fixed-shape output is pinned literally.
const ISO = '2026-12-25T15:04:05Z';

describe('formatDate / formatDateLabel', () => {
  it('formats a valid date as short month, day, year', () => {
    const expected = new Date(ISO).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    expect(formatDate(ISO)).toBe(expected);
    expect(formatDateLabel(ISO)).toBe(expected);
  });

  it('returns the input untouched when it is not a date', () => {
    expect(formatDate('not-a-date')).toBe('not-a-date');
    expect(formatDate('')).toBe('');
  });
});

describe('formatDateTime', () => {
  it('uses the locale date-time string', () => {
    expect(formatDateTime(ISO)).toBe(new Date(ISO).toLocaleString());
  });

  it('returns null for empty or invalid input', () => {
    expect(formatDateTime(null)).toBeNull();
    expect(formatDateTime('')).toBeNull();
    expect(formatDateTime('nope')).toBeNull();
  });
});

describe('formatTime', () => {
  it('uses the locale time with seconds', () => {
    const expected = new Date(ISO).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    expect(formatTime(ISO)).toBe(expected);
  });

  it('returns an em dash for empty or invalid input', () => {
    expect(formatTime(null)).toBe('\u2014');
    expect(formatTime('')).toBe('\u2014');
    expect(formatTime('nope')).toBe('\u2014');
  });
});

describe('formatDuration (seconds)', () => {
  it('handles zero, negatives and sub-minute values', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(-30)).toBe('0m');
    expect(formatDuration(59)).toBe('0m');
  });

  it('formats minutes and hours', () => {
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(3599)).toBe('59m');
    expect(formatDuration(3600)).toBe('1h 0m');
    expect(formatDuration(3600 * 5 + 60 * 7 + 9)).toBe('5h 7m');
  });
});

describe('formatDurationMs', () => {
  it('returns 0 m for zero, negative and non-finite values', () => {
    expect(formatDurationMs(0)).toBe('0 m');
    expect(formatDurationMs(-1)).toBe('0 m');
    expect(formatDurationMs(Number.NaN)).toBe('0 m');
    expect(formatDurationMs(Number.POSITIVE_INFINITY)).toBe('0 m');
  });

  it('rounds to minutes and splits hours', () => {
    expect(formatDurationMs(600_000)).toBe('10 m');
    expect(formatDurationMs(29_000)).toBe('0 m');
    expect(formatDurationMs(3_600_000)).toBe('1 h 0 m');
    expect(formatDurationMs(4_500_000)).toBe('1 h 15 m');
  });
});

describe('track duration formatters', () => {
  it('formatTrackDuration returns null when unknown and adds hours when needed', () => {
    expect(formatTrackDuration(null)).toBeNull();
    expect(formatTrackDuration(0)).toBeNull();
    expect(formatTrackDuration(59)).toBe('0:59');
    expect(formatTrackDuration(259)).toBe('4:19');
    expect(formatTrackDuration(3727)).toBe('1:02:07');
  });

  it('formatTrackDurationMinutes returns an empty string when unknown and never adds hours', () => {
    expect(formatTrackDurationMinutes(null)).toBe('');
    expect(formatTrackDurationMinutes(0)).toBe('');
    expect(formatTrackDurationMinutes(125)).toBe('2:05');
    expect(formatTrackDurationMinutes(3727)).toBe('62:07');
  });

  it('formatTrackDurationPlaceholder shows --:-- when unknown and keeps zero', () => {
    expect(formatTrackDurationPlaceholder(null)).toBe('--:--');
    expect(formatTrackDurationPlaceholder(-1)).toBe('--:--');
    expect(formatTrackDurationPlaceholder(0)).toBe('0:00');
    expect(formatTrackDurationPlaceholder(125)).toBe('2:05');
    expect(formatTrackDurationPlaceholder(3727)).toBe('62:07');
  });
});

describe('formatDollars', () => {
  it('drops decimals for whole dollars', () => {
    expect(formatDollars(0)).toBe('$0');
    expect(formatDollars(5000)).toBe(`$${(50).toLocaleString()}`);
    expect(formatDollars(120000)).toBe(`$${(1200).toLocaleString()}`);
  });

  it('shows two decimals otherwise and rounds in cents', () => {
    const two = (n: number): string =>
      n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    expect(formatDollars(1250)).toBe(`$${two(12.5)}`);
    expect(formatDollars(1)).toBe(`$${two(0.01)}`);
    expect(formatDollars(1999)).toBe(`$${two(19.99)}`);
  });
});

describe('formatBytes', () => {
  it('returns null for unknown or non-positive sizes', () => {
    expect(formatBytes(null)).toBeNull();
    expect(formatBytes(0)).toBeNull();
    expect(formatBytes(-5)).toBeNull();
    expect(formatBytes(Number.NaN)).toBeNull();
  });

  it('picks KB, MB and GB', () => {
    expect(formatBytes(1)).toBe('1 KB');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatBytes(250 * 1024 * 1024)).toBe('250 MB');
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB');
  });
});
