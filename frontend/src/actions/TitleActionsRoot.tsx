import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  DetailHost,
  createDefaultDetailRegistry,
  parseTitleLink,
  takeInitialTitleLink,
  useDetailHost,
} from '../detail';
import { formatRoute, parseRoute } from '../navigation/history';
import { TitleActionsProvider, type TitleActionsProviderProps } from './TitleActionsProvider';

export interface TitleActionsRootProps
  extends Omit<TitleActionsProviderProps, 'openDetail' | 'children'> {
  readonly children: ReactNode;
}

/**
 * App-level title-window host. Every row, card and menu that opens a title (Issues rows, Series Gaps,
 * unified search, copied links) goes through this one host, so a title opens the same window wherever
 * the click came from. Views that run their own host (Discover, My Requests) still pass theirs.
 */
export function TitleActionsRoot({
  children,
  ...providerProps
}: TitleActionsRootProps): JSX.Element {
  const host = useDetailHost();
  const { navigate, csrfToken, isAdmin } = providerProps;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const registry = useMemo(
    () =>
      createDefaultDetailRegistry({
        onOpenLibrary: (kind) => navigateRef.current(kind === 'audiobook' ? 'audiobooks' : 'books'),
      }),
    [],
  );

  const { openDetail, closeAll } = host;
  useEffect(() => {
    const initial = takeInitialTitleLink();
    if (initial !== null) {
      closeAll();
      openDetail(initial);
    }
    const onHashChange = (): void => {
      const ref = parseTitleLink(window.location.hash);
      if (ref === null) return;
      closeAll();
      openDetail(ref);
      // The link has done its job; leave the URL on the page the app is showing.
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.search}${formatRoute(parseRoute(window.location.hash))}`,
      );
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [openDetail, closeAll]);

  return (
    <TitleActionsProvider {...providerProps} openDetail={openDetail}>
      {children}
      <DetailHost
        registry={registry}
        state={host}
        csrfToken={csrfToken}
        isAdmin={isAdmin}
        onNavigate={navigate}
      />
    </TitleActionsProvider>
  );
}
