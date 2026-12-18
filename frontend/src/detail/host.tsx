import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react';
import type { DetailRegistry } from './registry';
import type { DetailContext, DetailOpenExtras, DetailRef } from './types';

export interface OpenDetail {
  readonly ref: DetailRef;
  readonly extras: DetailOpenExtras;
}

export interface DetailHostState {
  readonly current: OpenDetail | null;
  openDetail(ref: DetailRef, extras?: DetailOpenExtras): void;
  closeDetail(): void;
}

/** Holds the single open detail; opening another replaces it. */
export function useDetailHost(): DetailHostState {
  const [current, setCurrent] = useState<OpenDetail | null>(null);
  const openDetail = useCallback((ref: DetailRef, extras?: DetailOpenExtras): void => {
    setCurrent({ ref, extras: extras ?? {} });
  }, []);
  const closeDetail = useCallback((): void => {
    setCurrent(null);
  }, []);
  return useMemo(() => ({ current, openDetail, closeDetail }), [current, openDetail, closeDetail]);
}

export interface DetailHostProps {
  readonly registry: DetailRegistry;
  readonly state: DetailHostState;
  readonly csrfToken: string | null;
  readonly isAdmin: boolean;
  readonly onNavigate: (target: string) => void;
}

/** Renders the open detail through whichever provider accepts its ref. */
export function DetailHost({
  registry,
  state,
  csrfToken,
  isAdmin,
  onNavigate,
}: DetailHostProps): JSX.Element | null {
  const { current, openDetail, closeDetail } = state;
  if (current === null) {
    return null;
  }
  const provider = registry.resolve(current.ref);
  if (provider === undefined) {
    return null;
  }
  const ctx: DetailContext = {
    onClose: closeDetail,
    openDetail,
    csrfToken,
    onNavigate,
    isAdmin,
    ...current.extras,
  };
  const key = `${current.ref.provider}:${current.ref.kind}:${current.ref.id}`;
  const node: ReactNode = provider.render(current.ref, ctx);
  return <Fragment key={key}>{node}</Fragment>;
}
