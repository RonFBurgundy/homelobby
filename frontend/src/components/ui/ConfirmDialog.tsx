import { AlertCircle, Loader2 } from 'lucide-react';
import { Modal } from './Modal';

export type ConfirmTone = 'danger' | 'default';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly tone?: ConfirmTone;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

const CONFIRM_TONE_CLASSES: Record<ConfirmTone, string> = {
  danger: 'text-status-error',
  default: 'text-amber',
};

type ConfirmBodyProps = Pick<
  ConfirmDialogProps,
  'message' | 'error'
>;

export function ConfirmDialogBody({ message, error }: ConfirmBodyProps): JSX.Element {
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-secondary">{message}</p>
      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}

export function ConfirmDialogFooter({
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: Pick<
  ConfirmDialogProps,
  'confirmLabel' | 'cancelLabel' | 'tone' | 'busy' | 'onConfirm' | 'onCancel'
>): JSX.Element {
  return (
    <>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="tape-deck-btn h-9 px-3.5 text-xs text-ink-secondary disabled:opacity-50"
      >
        {cancelLabel}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={busy}
        aria-busy={busy}
        className={`tape-deck-btn h-9 px-3.5 text-xs disabled:opacity-50 ${CONFIRM_TONE_CLASSES[tone]}`}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
        <span>{confirmLabel}</span>
      </button>
    </>
  );
}

/** Confirmation prompt built on `Modal`; the confirm action is disabled while `busy`. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): JSX.Element | null {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      dismissible={!busy}
      closeLabel={cancelLabel ?? 'Cancel'}
      footer={
        <ConfirmDialogFooter
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          tone={tone}
          busy={busy}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      }
    >
      <ConfirmDialogBody message={message} error={error} />
    </Modal>
  );
}
