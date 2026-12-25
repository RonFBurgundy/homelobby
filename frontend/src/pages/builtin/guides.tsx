import { useCallback, useEffect, useMemo, useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import type { GuidesConfigResponse } from '@homelobby/shared';
import {
  QUICK_CONNECT_PROVIDER_ID,
  availableGuideIds,
  isGuideId,
  type GuideId,
} from '../../components/views/guides';
import { useGuidesConfig } from '../../hooks/useGuidesConfig';
import { fetchAuthProviders } from '../../services/api';
import { lazyPageView } from '../lazy';
import { createPageMemory } from '../memory';
import type { PageContext, PageDef } from '../types';

const GuidesView = lazyPageView('guides', () =>
  import('../../components/views/GuidesView').then((m) => ({ default: m.GuidesView })),
);

export function parseGuideFromSearch(search: string): GuideId | null {
  const value = new URLSearchParams(search).get('guide')?.trim().toLowerCase();
  return isGuideId(value) ? value : null;
}

const guidesMemory = createPageMemory<GuidesConfigResponse>('guides');

/** Whether the server currently offers Jellyfin Quick Connect on its sign-in page. */
function useQuickConnectOffered(): boolean {
  const [offered, setOffered] = useState<boolean>(false);
  useEffect(() => {
    let cancelled = false;
    fetchAuthProviders()
      .then((result) => {
        if (!cancelled) {
          setOffered(result.providers.some((provider) => provider.id === QUICK_CONNECT_PROVIDER_ID));
        }
      })
      .catch((err: unknown) => {
        console.warn('[guides] Could not check sign-in providers:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return offered;
}

function GuidesPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const { pageState } = ctx;
  const [kept] = useState<GuidesConfigResponse | undefined>(() => guidesMemory.read(pageState));
  const onData = useCallback(
    (config: GuidesConfigResponse) => guidesMemory.write(pageState, config),
    [pageState],
  );
  const state = useGuidesConfig(true, { initial: kept, onData });
  const quickConnectOffered = useQuickConnectOffered();
  const guides = useMemo(
    () => availableGuideIds(ctx.availableFeatures, quickConnectOffered, state.config?.authenticatorRecommended ?? false),
    [ctx.availableFeatures, quickConnectOffered, state.config?.authenticatorRecommended],
  );
  return (
    <GuidesView
      config={state.config}
      loading={state.loading}
      error={state.error}
      guides={guides}
      initialGuide={parseGuideFromSearch(ctx.initialSearch) ?? undefined}
      onOpenAccountSection={(section) => ctx.navigate(`account:${section}`)}
    />
  );
}

export const guidesPage: PageDef = {
  id: 'guides',
  label: 'Guides',
  description: 'Set up apps, players and sign-in',
  group: 'homelab',
  icon: LifeBuoy,
  order: 100,
  render: (ctx) => <GuidesPage ctx={ctx} />,
};
