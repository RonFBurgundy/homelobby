import { HeartHandshake } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { UpgradesView } from '../../components/views';
import { useUpgrades } from '../../hooks';
import type { PageContext, PageDef } from '../types';

function UpgradesPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const state = useUpgrades(
    ctx.availableFeatures.has(FEATURE_IDS.upgrades),
    ctx.isAdmin,
    ctx.csrfToken,
    ctx.user.id,
  );
  return (
    <UpgradesView
      isAdmin={ctx.isAdmin}
      goals={state.goals}
      donationLinks={state.donationLinks}
      adminGoals={state.adminGoals}
      adminDonationLinks={state.adminDonationLinks}
      loading={state.loading}
      mutating={state.mutating}
      error={state.error}
      onLoadAdminUpgrades={state.loadAdminUpgrades}
      onCreateGoal={state.createGoal}
      onUpdateGoal={state.updateGoal}
      onDeleteGoal={state.removeGoal}
      onCreateDonation={state.createDonation}
      onUpdateDonation={state.updateDonation}
      onDeleteDonation={state.removeDonation}
    />
  );
}

export const upgradesPage: PageDef = {
  id: 'upgrades',
  label: 'Upgrades',
  description: 'Hardware goals & support',
  group: 'homelab',
  icon: HeartHandshake,
  order: 90,
  requiresAnyFeature: [FEATURE_IDS.upgrades],
  render: (ctx) => <UpgradesPage ctx={ctx} />,
};
