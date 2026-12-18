import { useMemo } from 'react';
import {
  BrowseEntityRow,
  browseRowKey,
  listBrowseSources,
  openBrowseEntity,
  useBrowseEntities,
  type BrowseEntity,
} from '../../components/browse';
import type { UnifiedRowEntry } from './types';

export type BrowseEntitiesBySource = Readonly<Record<string, ReadonlyArray<BrowseEntity>>>;

export function buildBrowseRows(browseEntities: BrowseEntitiesBySource): UnifiedRowEntry[] {
  const entries: UnifiedRowEntry[] = [];

  for (const source of listBrowseSources()) {
    const entities = browseEntities[source.id];
    if (!entities || entities.length === 0) continue;
    const key = browseRowKey(source.id);
    entries.push({
      key,
      title: source.rowTitle,
      render: (isFocused, registerRow) => (
        <BrowseEntityRow
          key={key}
          rowKey={key}
          title={source.rowTitle}
          entities={entities}
          isFocused={isFocused}
          registerRowRef={registerRow}
          onOpenEntity={(entity) => openBrowseEntity(source.id, entity.id)}
        />
      ),
    });
  }

  return entries;
}

export interface BrowseRowsState {
  readonly browseEntities: BrowseEntitiesBySource;
}

/** Existing browse-source registry: each registered source contributes one logo row. */
export function useBrowseRows(active: boolean, userId: number | null, reloadTick: number): BrowseRowsState {
  const browseEntities = useBrowseEntities(active, userId, reloadTick);
  return useMemo(() => ({ browseEntities }), [browseEntities]);
}
