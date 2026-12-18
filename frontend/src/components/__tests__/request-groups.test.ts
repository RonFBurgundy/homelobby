import { describe, expect, it } from 'vitest';
import {
  summarizeRequestStatuses,
  groupRequestItems,
} from '../views/requests/requestGroups';

interface Item {
  readonly name: string;
  readonly groupId: string | null;
  readonly sortTime: number;
}

const item = (name: string, groupId: string | null, sortTime: number): Item => ({
  name,
  groupId,
  sortTime,
});

describe('groupRequestItems', () => {
  it('collapses 2+ items sharing a groupId into one group, newest member first', () => {
    const out = groupRequestItems([item('a', 'g', 1), item('b', 'g', 3), item('c', 'g', 2)]);
    expect(out).toHaveLength(1);
    const entry = out[0];
    expect(entry?.type).toBe('group');
    if (entry?.type === 'group') {
      expect(entry.group.items.map((i) => i.name)).toEqual(['b', 'c', 'a']);
      expect(entry.sortTime).toBe(3);
      expect(entry.group.id).toBe('g');
    }
  });

  it('keeps a lone groupId and null groupIds as singles', () => {
    const out = groupRequestItems([item('a', 'solo', 1), item('b', null, 2), item('c', null, 3)]);
    expect(out.every((e) => e.type === 'single')).toBe(true);
    expect(out).toHaveLength(3);
  });

  it('orders singles and groups newest-first overall', () => {
    const out = groupRequestItems([
      item('old', null, 1),
      item('g1', 'g', 5),
      item('mid', null, 4),
      item('g2', 'g', 2),
      item('new', null, 9),
    ]);
    const times = out.map((e) => (e.type === 'single' ? e.item.sortTime : e.sortTime));
    expect(times).toEqual([9, 5, 4, 1]);
    expect(out.map((e) => e.type)).toEqual(['single', 'group', 'single', 'single']);
  });
});

describe('summarizeRequestStatuses', () => {
  it('is Available when every item is available', () => {
    const r = summarizeRequestStatuses(['available', 'available']);
    expect(r.status).toBe('available');
    expect(r.summary).toBe('2 of 2 available');
  });

  it('is processing when any item is processing', () => {
    expect(summarizeRequestStatuses(['available', 'processing', 'pending']).status).toBe('processing');
    expect(summarizeRequestStatuses(['pending', 'processing']).status).toBe('processing');
  });

  it('is partially available when some but not all are available', () => {
    expect(summarizeRequestStatuses(['available', 'pending']).status).toBe('partially_available');
  });

  it('is downloading when any item is downloading, even alongside processing', () => {
    expect(summarizeRequestStatuses(['downloading', 'processing']).status).toBe('downloading');
  });

  it('is failed when all are failed and counts failures in the summary', () => {
    const r = summarizeRequestStatuses(['failed', 'failed']);
    expect(r.status).toBe('failed');
    expect(r.summary).toBe('2 failed');
  });

  it('is Declined only when all are declined, otherwise Pending', () => {
    expect(summarizeRequestStatuses(['declined', 'declined']).status).toBe('declined');
    expect(summarizeRequestStatuses(['declined', 'pending']).status).toBe('pending');
  });

  it('builds the summary and omits zero parts', () => {
    const statuses = [
      ...Array.from({ length: 38 }, () => 'available' as const),
      ...Array.from({ length: 2 }, () => 'declined' as const),
      ...Array.from({ length: 10 }, () => 'pending' as const),
    ];
    expect(summarizeRequestStatuses(statuses).summary).toBe('38 of 50 available \u00b7 2 declined');
    expect(summarizeRequestStatuses(['available', 'pending']).summary).toBe('1 of 2 available');
  });
});
