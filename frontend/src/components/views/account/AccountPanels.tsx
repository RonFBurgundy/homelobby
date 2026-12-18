import { Fragment } from 'react';
import {
  panelsWithData,
  type AccountPanelPlacement,
  type AccountPanelProps,
  type AccountPanelRegistry,
} from '../../../account/panels';

export interface AccountPanelsProps extends Omit<AccountPanelProps, 'data' | 'updateData'> {
  /** Replaces one integration's payload in the account state; each panel gets it bound to its own. */
  readonly updateIntegrationData: (integration: string, next: unknown) => void;
  readonly registry: AccountPanelRegistry;
  readonly placement: AccountPanelPlacement;
  readonly available: ReadonlySet<string>;
  /** `summary.integrations`: a panel shows only when its integration sent data. */
  readonly integrations: Readonly<Record<string, unknown>>;
}

/** Renders every registered panel for a placement; knows nothing about any one integration. */
export function AccountPanels({
  registry,
  placement,
  available,
  integrations,
  updateIntegrationData,
  ...panelProps
}: AccountPanelsProps): JSX.Element {
  return (
    <>
      {panelsWithData(registry, placement, available, integrations).map(({ def, data }) => (
        <Fragment key={def.id}>{def.render({
            ...panelProps,
            data,
            updateData: (next) => updateIntegrationData(def.integration, next),
          })}</Fragment>
      ))}
    </>
  );
}
