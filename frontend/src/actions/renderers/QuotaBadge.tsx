import { useQuotaLookup } from '../TitleActionsProvider';
import { QuotaStatusBadge } from './actionHelpers';

export interface QuotaBadgeProps {
  readonly integration: string;
  readonly kind: string;
}

/** "N/M left" chip for one quota bucket; renders nothing when the viewer has no such quota. */
export function QuotaBadge({ integration, kind }: QuotaBadgeProps): JSX.Element | null {
  const quotas = useQuotaLookup();
  return <QuotaStatusBadge quota={{ integration, kind }} quotas={quotas} />;
}
