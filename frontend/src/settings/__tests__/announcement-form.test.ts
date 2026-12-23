import { describe, expect, it } from 'vitest';
import type { Announcement } from '@homelobby/shared';
import {
  EMPTY_ANNOUNCEMENT_DRAFT,
  draftFromAnnouncement,
  inputFromDraft,
  toLocalInput,
  validateDraft,
} from '../announcementForm';
import { createDefaultSettingsSections, SETTINGS_SECTION_ANNOUNCEMENTS } from '../registry';

describe('announcement form', () => {
  it('validates title, length and window order', () => {
    expect(validateDraft(EMPTY_ANNOUNCEMENT_DRAFT)).toMatch(/title/i);
    const ok = { ...EMPTY_ANNOUNCEMENT_DRAFT, title: 'Hi' };
    expect(validateDraft(ok)).toBeNull();
    expect(validateDraft({ ...ok, body: 'x'.repeat(1001) })).toMatch(/1000/);
    expect(validateDraft({ ...ok, startsAt: '2030-01-02T10:00', endsAt: '2030-01-01T10:00' })).toMatch(/after/);
    expect(validateDraft({ ...ok, startsAt: '2030-01-01T10:00', endsAt: '2030-01-02T10:00' })).toBeNull();
  });

  it('converts between local inputs and ISO instants', () => {
    const input = inputFromDraft({
      ...EMPTY_ANNOUNCEMENT_DRAFT,
      title: '  Hi  ',
      startsAt: '2030-01-01T10:00',
      dismissible: false,
    });
    expect(input).toMatchObject({ title: 'Hi', endsAt: null, dismissible: false });
    expect(input.startsAt).toBe(new Date('2030-01-01T10:00').toISOString());
    expect(toLocalInput(input.startsAt)).toBe('2030-01-01T10:00');
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('garbage')).toBe('');
  });

  it('round-trips an announcement through a draft', () => {
    const a: Announcement = {
      id: 3,
      severity: 'warning',
      title: 'T',
      body: 'B',
      startsAt: new Date('2030-05-05T08:30').toISOString(),
      endsAt: null,
      dismissible: true,
      createdAt: '',
      updatedAt: '',
    };
    expect(inputFromDraft(draftFromAnnouncement(a))).toEqual({
      severity: 'warning',
      title: 'T',
      body: 'B',
      startsAt: a.startsAt,
      endsAt: null,
      dismissible: true,
    });
  });

  it('registers an Announcements settings section', () => {
    const def = createDefaultSettingsSections().get(SETTINGS_SECTION_ANNOUNCEMENTS);
    expect(def?.label).toBe('Announcements');
  });
});
