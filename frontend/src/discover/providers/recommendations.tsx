import { useMemo, useState } from 'react';
import type { RecommendationItem, RecommendationsResponse } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { MediaPosterCard } from '../../components/media';
import { fetchRecommendations } from '../../services/seerrApi';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

export const RECOMMENDATIONS_ROW_KEY = 'recommendations_for_you';

export interface RecommendationsRowData {
  readonly configured: boolean;
  readonly items: readonly RecommendationItem[];
  readonly seeds: readonly { readonly title: string }[];
}

const EMPTY: RecommendationsRowData = { configured: false, items: [], seeds: [] };

/** "Because you watched <most recent title>"; falls back to a generic title when no seed is named. */
export function recommendationsRowTitle(seeds: RecommendationsRowData['seeds']): string {
  const top = seeds[0]?.title;
  return top ? `Because you watched ${top}` : 'Recommended for you';
}

export function buildRecommendationsRows(
  data: RecommendationsRowData,
  actions: Pick<UnifiedRowsActions, 'openSeerrDetail'>,
): UnifiedRowEntry[] {
  if (!data.configured || data.items.length === 0) {
    return [];
  }
  const { openSeerrDetail } = actions;
  const title = recommendationsRowTitle(data.seeds);
  return [
    {
      key: RECOMMENDATIONS_ROW_KEY,
      title,
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key={RECOMMENDATIONS_ROW_KEY}
          rowKey={RECOMMENDATIONS_ROW_KEY}
          title={title}
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="poster"
          fullWidth
        >
          {data.items.map((item) => (
            <MediaPosterCard
              key={`${RECOMMENDATIONS_ROW_KEY}-${item.mediaType}-${item.id}`}
              item={item}
              onOpen={(selected) => openSeerrDetail(selected.mediaType, selected.id)}
            />
          ))}
        </FeedRowFrame>
      ),
    },
  ];
}

export interface RecommendationsRowState {
  readonly load: DiscoverLoadStep<RecommendationsResponse>;
  readonly data: RecommendationsRowData;
}

export function useRecommendationsRow(): RecommendationsRowState {
  const [data, setData] = useState<RecommendationsRowData>(EMPTY);

  const load = useMemo<DiscoverLoadStep<RecommendationsResponse>>(
    () => ({
      start: () => fetchRecommendations(),
      apply: (result) => {
        if (result.status === 'fulfilled') {
          setData(result.value);
        } else {
          // The row is optional: a failed fetch hides it instead of blocking the rest of Discover.
          setData(EMPTY);
        }
      },
    }),
    [],
  );

  return { load, data };
}
