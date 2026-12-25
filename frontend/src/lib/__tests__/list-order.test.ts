import { describe, expect, it } from 'vitest';
import {
  compareByOrderAndId,
  orderWithFrozenIds,
  removeById,
  replaceById,
  upsertSorted,
} from '../listOrder';

interface Item {
  readonly id: number;
  readonly sortOrder: number;
  readonly label: string;
}

const compare = (a: Item, b: Item): number =>
  compareByOrderAndId(a.sortOrder, b.sortOrder, a.id, b.id);

const ITEMS: readonly Item[] = [
  { id: 1, sortOrder: 10, label: 'Alpha' },
  { id: 2, sortOrder: 20, label: 'Beta' },
  { id: 3, sortOrder: 30, label: 'Gamma' },
];

describe('listOrder helpers', () => {
  it('replaces an item in place without changing row order', () => {
    const updated: Item = { id: 1, sortOrder: 99, label: 'Alpha Updated' };
    const result = replaceById(ITEMS, updated);
    expect(result.map((i) => i.id)).toEqual([1, 2, 3]);
    expect(result[0]).toEqual(updated);
  });

  it('removes an item by id without reordering remaining items', () => {
    const result = removeById(ITEMS, 2);
    expect(result.map((i) => i.id)).toEqual([1, 3]);
  });

  it('inserts new items into sorted order via upsertSorted', () => {
    const created: Item = { id: 4, sortOrder: 15, label: 'Inserted' };
    const result = upsertSorted(ITEMS, created, compare);
    expect(result.map((i) => i.id)).toEqual([1, 4, 2, 3]);
  });

  it('keeps row order frozen while editing and applies new sort order when frozenIds is cleared', () => {
    const edited: readonly Item[] = [
      { id: 1, sortOrder: 99, label: 'Alpha Moved' },
      { id: 2, sortOrder: 20, label: 'Beta' },
      { id: 3, sortOrder: 30, label: 'Gamma' },
    ];

    const frozen = orderWithFrozenIds(edited, [1, 2, 3], compare);
    expect(frozen.map((i) => i.id)).toEqual([1, 2, 3]);
    expect(frozen[0]?.label).toBe('Alpha Moved');

    const settled = orderWithFrozenIds(edited, null, compare);
    expect(settled.map((i) => i.id)).toEqual([2, 3, 1]);
  });

  it('appends any newly arrived items in sorted order while frozen', () => {
    const withNew: readonly Item[] = [
      ...ITEMS,
      { id: 4, sortOrder: 5, label: 'New' },
    ];
    const frozen = orderWithFrozenIds(withNew, [1, 2, 3], compare);
    expect(frozen.map((i) => i.id)).toEqual([1, 2, 3, 4]);
  });
});
