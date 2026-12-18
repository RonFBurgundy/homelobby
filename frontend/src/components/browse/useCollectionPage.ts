import { useEffect, useRef, useState } from 'react';
import { createCollectionPager, type CollectionPager, type CollectionPagerState } from './collectionPager';
import type { BrowseCollectionSource } from './types';

export interface CollectionPageState extends CollectionPagerState {
  readonly loadMore: () => void;
  readonly retry: () => void;
}

const INITIAL: CollectionPagerState = {
  title: null,
  logoUrl: null,
  items: [],
  page: 0,
  totalPages: 0,
  loading: true,
  loadingMore: false,
  error: null,
  hasMore: false,
};

/** React binding for `createCollectionPager`: restarts when the source or entity changes. */
export function useCollectionPage(
  source: BrowseCollectionSource,
  entityId: string,
): CollectionPageState {
  const [state, setState] = useState<CollectionPagerState>(INITIAL);
  const pagerRef = useRef<CollectionPager | null>(null);

  useEffect(() => {
    const pager = createCollectionPager(source, entityId, setState);
    pagerRef.current = pager;
    setState(INITIAL);
    void pager.start();
    return () => {
      pager.dispose();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [source, entityId]);

  return {
    ...state,
    loadMore: () => void pagerRef.current?.loadMore(),
    retry: () => void pagerRef.current?.retry(),
  };
}
