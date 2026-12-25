import { useId, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Loader2, Play } from 'lucide-react';
import type { ConnectionEnvVar, ConnectionItem } from '@homelobby/shared';
import { copyText, type CopyOutcome } from '../services/clipboard';
import { StatusChip, useToast } from '../components/ui';
import {
  RESULT_LABEL,
  RESULT_TONE,
  buildSnippet,
  canRunTest,
  orderedEnv,
  runConnectionTest,
  type SetupValues,
  type SnippetFormat,
  type TestState,
} from './connectionSetupState';

const URL_PLACEHOLDER = 'http://192.168.1.10:5055';

const FORMATS: readonly { readonly id: SnippetFormat; readonly label: string }[] = [
  { id: 'env', label: '.env' },
  { id: 'compose', label: 'docker compose' },
];

interface FieldProps {
  readonly variable: ConnectionEnvVar;
  readonly value: string;
  readonly revealed: boolean;
  readonly onChange?: (value: string) => void;
  readonly onToggleReveal?: () => void;
}

function EnvField({ variable, value, revealed, onChange, onToggleReveal }: FieldProps): JSX.Element {
  const id = useId();
  const isSecret = variable.kind === 'secret';
  const type = isSecret ? (revealed ? 'text' : 'password') : variable.kind === 'url' ? 'url' : 'text';
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="flex flex-wrap items-center gap-1.5 text-micro text-ink-secondary">
        <span className="break-all font-mono text-ink">{variable.name}</span>
        {variable.set ? <StatusChip tone="success" label="set" /> : null}
        {variable.required ? null : <span className="text-ink-muted">optional</span>}
      </label>
      <div className="flex gap-1.5">
        <input
          id={id}
          name={variable.name}
          type={type}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          placeholder={variable.kind === 'url' ? URL_PLACEHOLDER : undefined}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-ctl border border-line bg-elevated px-2 font-mono text-xs text-ink placeholder:text-ink-muted"
        />
        {isSecret ? (
          <button
            type="button"
            onClick={onToggleReveal}
            aria-pressed={revealed}
            aria-label={`${revealed ? 'Hide' : 'Show'} ${variable.name}`}
            className="tape-deck-btn inline-flex h-9 w-10 shrink-0 items-center justify-center text-ink-secondary"
          >
            {revealed ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export interface ConnectionSetupViewProps {
  readonly item: ConnectionItem;
  readonly values: SetupValues;
  readonly revealed: ReadonlySet<string>;
  readonly format: SnippetFormat;
  readonly test: TestState;
  readonly csrfToken: string | null;
  readonly copyStatus: 'idle' | CopyOutcome;
  readonly onChange?: (name: string, value: string) => void;
  readonly onToggleReveal?: (name: string) => void;
  readonly onFormat?: (format: SnippetFormat) => void;
  readonly onTest?: () => void;
  readonly onCopy?: () => void;
}

/** Presentation of the setup panel; all state is owned by `ConnectionSetupPanel`. */
export function ConnectionSetupView({
  item,
  values,
  revealed,
  format,
  test,
  csrfToken,
  copyStatus,
  onChange,
  onToggleReveal,
  onFormat,
  onTest,
  onCopy,
}: ConnectionSetupViewProps): JSX.Element {
  const showSecrets = item.env.some((v) => v.kind === 'secret' && revealed.has(v.name));
  const preview = buildSnippet(item, values, format, showSecrets);
  const hasSnippet = Object.values(values).some((v) => v.trim() !== '');
  const testable = canRunTest(item, values, csrfToken);
  return (
    <div className="mt-1 space-y-3 border-t border-line-subtle pt-3" role="group" aria-label={`${item.name} setup`}>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {orderedEnv(item).map((variable) => (
          <EnvField
            key={variable.name}
            variable={variable}
            value={values[variable.name] ?? ''}
            revealed={revealed.has(variable.name)}
            onChange={(v) => onChange?.(variable.name, v)}
            onToggleReveal={() => onToggleReveal?.(variable.name)}
          />
        ))}
      </div>
      <p className="text-micro text-ink-muted">
        Values stay in this browser. Home Lobby never saves them; paste the lines into your compose file or .env
        and restart.
      </p>
      {item.testable ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onTest}
              disabled={!testable || test.phase === 'running'}
              className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-ink-secondary disabled:opacity-50"
            >
              {test.phase === 'running' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Test
            </button>
            {test.phase === 'done' ? (
              <StatusChip tone={RESULT_TONE[test.response.result]} label={RESULT_LABEL[test.response.result]} />
            ) : null}
          </div>
          <div className="min-h-[1.25rem]">
            {test.phase === 'done' ? (
              <p role="status" className="break-words text-xs text-ink-secondary">
                {test.response.message}
              </p>
            ) : null}
            {test.phase === 'error' ? (
              <p role="alert" className="break-words text-xs text-status-error">
                {test.message}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="space-y-2">
        <div className="tape-transport-bay inline-flex" role="group" aria-label="Snippet format">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={format === f.id}
              onClick={() => onFormat?.(f.id)}
              className={`tape-deck-btn h-7 px-2 text-micro ${
                format === f.id ? 'text-amber' : 'text-ink-secondary'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <pre
          aria-label={`${item.name} environment snippet`}
          className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-ctl border border-line bg-canvas p-2 font-mono text-micro text-ink"
        >
          {hasSnippet ? preview : 'Fill in a value to see the lines.'}
        </pre>
        <button
          type="button"
          onClick={onCopy}
          disabled={!hasSnippet}
          className="tape-deck-btn inline-flex h-7 items-center gap-1.5 px-2 text-micro text-ink-secondary disabled:opacity-50"
        >
          {copyStatus === 'copied' ? (
            <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          {copyStatus === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export interface ConnectionSetupPanelProps {
  readonly item: ConnectionItem;
  readonly csrfToken: string | null;
}

/** Inline setup helper. Typed values live only in this component's state and vanish when it unmounts. */
export function ConnectionSetupPanel({ item, csrfToken }: ConnectionSetupPanelProps): JSX.Element {
  const toast = useToast();
  const [values, setValues] = useState<SetupValues>({});
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [format, setFormat] = useState<SnippetFormat>('env');
  const [test, setTest] = useState<TestState>({ phase: 'idle' });
  const [copyStatus, setCopyStatus] = useState<'idle' | CopyOutcome>('idle');

  const runTest = (): void => {
    if (csrfToken === null) return;
    setTest({ phase: 'running' });
    void runConnectionTest(item, values, csrfToken).then(setTest);
  };
  const copy = (): void => {
    void copyText(buildSnippet(item, values, format, true)).then((outcome) => {
      setCopyStatus(outcome);
      if (outcome === 'unavailable') {
        toast.error('Copy is not available here. Select the text instead.');
      } else if (outcome === 'failed') {
        toast.error('Copy failed. Select the text instead.');
      }
    });
  };

  return (
    <ConnectionSetupView
      item={item}
      values={values}
      revealed={revealed}
      format={format}
      test={test}
      csrfToken={csrfToken}
      copyStatus={copyStatus}
      onChange={(name, value) => {
        setValues((prev) => ({ ...prev, [name]: value }));
        setCopyStatus('idle');
      }}
      onToggleReveal={(name) =>
        setRevealed((prev) => {
          const next = new Set(prev);
          if (next.has(name)) next.delete(name);
          else next.add(name);
          return next;
        })
      }
      onFormat={(f) => {
        setFormat(f);
        setCopyStatus('idle');
      }}
      onTest={runTest}
      onCopy={copy}
    />
  );
}
