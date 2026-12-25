import { Check, Loader2, Plus } from "lucide-react";
import { badgeFor, requestStateOf } from "./profileStatus";

export interface ProfileRequestButtonProps {
  readonly status: string;
  readonly requestStatus: string | null;
  readonly busy: boolean;
  readonly label?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly onRequest: () => void;
}

/** Amber Request key while requestable; otherwise a disabled state chip (In Library / Requested / Processing). */
export function ProfileRequestButton({
  status,
  requestStatus,
  busy,
  label = "Request",
  ariaLabel,
  className = "",
  onRequest,
}: ProfileRequestButtonProps): JSX.Element {
  const state = requestStateOf(status);
  if (busy || state === "processing") {
    return (
      <span
        className={`inline-flex h-7 items-center justify-center gap-1 rounded-[3px] border border-line-subtle bg-surface px-2 text-micro uppercase tracking-wider text-ink-muted ${className}`}
      >
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        <span>Processing</span>
      </span>
    );
  }
  if (state !== "requestable") {
    const text =
      badgeFor(status, requestStatus, null, null)?.label ?? "Requested";
    return (
      <span
        className={`inline-flex h-7 items-center justify-center gap-1 rounded-[3px] border border-line-subtle bg-surface px-2 text-micro uppercase tracking-wider text-ink-muted ${className}`}
      >
        <Check className="h-3 w-3" aria-hidden="true" />
        <span>{text}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onRequest();
      }}
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      className={`tape-deck-btn h-7 justify-center px-2 text-micro text-amber ${className}`}
    >
      <Plus className="h-3 w-3" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
