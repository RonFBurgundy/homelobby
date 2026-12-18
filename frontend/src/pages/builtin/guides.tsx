import { LifeBuoy } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { GuidesView, type GuideId } from '../../components/views';
import { useGuidesConfig } from '../../hooks/useGuidesConfig';
import type { PageContext, PageDef } from '../types';

export function parseGuideFromSearch(search: string): GuideId | null {
  const value = new URLSearchParams(search).get('guide')?.trim().toLowerCase();
  return value === 'kindle' || value === 'kobo' ? value : null;
}

function GuidesPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const state = useGuidesConfig(true);
  return (
    <GuidesView
      config={state.config}
      loading={state.loading}
      error={state.error}
      initialGuide={parseGuideFromSearch(ctx.initialSearch) ?? undefined}
      onOpenAccountSection={(section) => ctx.navigate(`account:${section}`)}
    />
  );
}

export const guidesPage: PageDef = {
  id: 'guides',
  label: 'Guides',
  description: 'Set up Kindle & Kobo delivery',
  group: 'homelab',
  icon: LifeBuoy,
  order: 100,
  requiresAnyFeature: [FEATURE_IDS.ereaderDelivery],
  render: (ctx) => <GuidesPage ctx={ctx} />,
};
