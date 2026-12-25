import { useState, type FormEvent } from 'react';
import type { MfaVerifyRequest } from '@homelobby/shared';
import { TextInput } from '../ui';

export interface CodeProofFormProps {
  /** Unique prefix for element ids (the form can appear twice on a page). */
  readonly idPrefix: string;
  readonly submitLabel: string;
  readonly pending?: boolean;
  /** Start in recovery-code mode (used by tests and by the "use a recovery code" link). */
  readonly initialMode?: 'code' | 'recovery';
  /** Hide the recovery-code switch (setup confirmation accepts authenticator codes only). */
  readonly codeOnly?: boolean;
  readonly onSubmit: (proof: MfaVerifyRequest) => void;
  readonly onCancel?: () => void;
}


/** One-time code entry: a 6-digit authenticator code, or a recovery code. */
export function CodeProofForm({
  idPrefix,
  submitLabel,
  pending = false,
  initialMode = 'code',
  codeOnly = false,
  onSubmit,
  onCancel,
}: CodeProofFormProps): JSX.Element {
  const [mode, setMode] = useState<'code' | 'recovery'>(codeOnly ? 'code' : initialMode);
  const [value, setValue] = useState<string>('');
  const inputId = `${idPrefix}-${mode}`;
  const hintId = `${inputId}-hint`;
  const usingRecovery = mode === 'recovery';
  const ready = usingRecovery ? value.replace(/[\s-]/g, '').length >= 8 : value.replace(/\s/g, '').length === 6;

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (pending || !ready) {
      return;
    }
    const entered = value.trim();
    setValue('');
    onSubmit(usingRecovery ? { recoveryCode: entered } : { code: entered.replace(/\s/g, '') });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" aria-label={submitLabel}>
      <div>
        <label htmlFor={inputId} className="text-xs text-ink-secondary">
          {usingRecovery ? 'Recovery code' : 'Authenticator code'}
        </label>
        <TextInput
          size="lg"
          className="mt-1 font-mono text-sm tracking-widest"
          id={inputId}
          name={usingRecovery ? 'recovery-code' : 'one-time-code'}
          type="text"
          inputMode={usingRecovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoCapitalize={usingRecovery ? 'characters' : 'off'}
          spellCheck={false}
          maxLength={usingRecovery ? 16 : 7}
          required
          autoFocus
          value={value}
          disabled={pending}
          aria-describedby={hintId}
          onChange={(event) => setValue(event.target.value)}
        />
        <p id={hintId} className="mt-1 text-micro text-ink-secondary">
          {usingRecovery
            ? 'Each recovery code works once.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="submit"
          disabled={pending || !ready}
          className="tape-deck-btn h-11 w-full px-4 text-xs text-ink disabled:opacity-50"
        >
          {pending ? 'Checking…' : submitLabel}
        </button>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="tape-deck-btn h-11 w-full px-4 text-xs disabled:opacity-50"
          >
            Cancel
          </button>
        ) : null}
      </div>
      {codeOnly ? null : (
        <button
          type="button"
          onClick={() => {
            setValue('');
            setMode(usingRecovery ? 'code' : 'recovery');
          }}
          disabled={pending}
          className="min-h-[44px] text-xs text-amber underline underline-offset-2 focus:outline-none focus-visible:text-ink"
        >
          {usingRecovery ? 'Use an authenticator code instead' : 'Use a recovery code'}
        </button>
      )}
    </form>
  );
}
