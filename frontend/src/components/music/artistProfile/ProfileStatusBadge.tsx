import { StatusChip } from "../../ui";
import { badgeFor } from "./profileStatus";

export interface ProfileStatusBadgeProps {
  readonly status: string;
  readonly requestStatus?: string | null;
  readonly have?: number | null;
  readonly total?: number | null;
  readonly className?: string;
}

/** Status chip; renders nothing for statuses with nothing to say (`none`). */
export function ProfileStatusBadge({
  status,
  requestStatus = null,
  have = null,
  total = null,
  className,
}: ProfileStatusBadgeProps): JSX.Element | null {
  const badge = badgeFor(status, requestStatus, have, total);
  if (!badge) return null;
  return (
    <StatusChip
      tone={badge.tone}
      label={badge.label}
      {...(className ? { className } : {})}
    />
  );
}
