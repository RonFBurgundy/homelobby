import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { TrackseerrScrobbleConfig } from '@homelobby/shared';
import { fetchTrackseerrScrobbles, updateTrackseerrScrobbles } from '../../services/accountApi';
import { useToast } from '../ui';

export interface ListenBrainzStepProps {
  readonly csrfToken: string | null;
  /** Reports whether ListenBrainz is connected, so the modal footer can say Done instead of Skip. */
  readonly onConnectedChange: (connected: boolean) => void;
}

/** Onboarding step: connect (or confirm) the signed-in user's own ListenBrainz account. */
export function ListenBrainzStep({ csrfToken, onConnectedChange }: ListenBrainzStepProps): JSX.Element {
  const toast = useToast();
  const [config, setConfig] = useState<TrackseerrScrobbleConfig | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [token, setToken] = useState<string>('');
  const connected = config?.listenbrainzConnected ?? false;

  useEffect(() => {
    let cancelled = false;
    fetchTrackseerrScrobbles()
      .then((res) => {
        if (!cancelled) setConfig(res.config);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Could not load your ListenBrainz settings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    onConnectedChange(connected);
  }, [connected, onConnectedChange]);

  const handleSave = (event: FormEvent): void => {
    event.preventDefault();
    const value = token.trim();
    if (!value) return;
    if (!csrfToken) {
      toast.error('Session expired. Reload and try again.');
      return;
    }
    setSaving(true);
    updateTrackseerrScrobbles({ listenbrainzToken: value }, csrfToken)
      .then((next) => {
        setConfig(next);
        setToken('');
      })
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : 'Could not save your ListenBrainz token');
      })
      .finally(() => setSaving(false));
  };

  if (loading && !config) {
    return (
      <div className="flex items-center gap-2 font-mono text-xs text-ink-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        Loading
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink/85">Connecting ListenBrainz makes your recommendations much better.</p>
      {loadError ? (
        <p
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {loadError}
        </p>
      ) : null}
      {connected ? (
        <p className="flex items-center gap-2 text-sm text-ink">
          <Check className="h-4 w-4 text-status-success" aria-hidden="true" />
          <span>
            Connected as{' '}
            <span className="font-mono text-amber">{config?.listenbrainzUsername ?? 'unknown'}</span>
          </span>
        </p>
      ) : (
        <form onSubmit={handleSave} className="space-y-2">
          <label
            htmlFor="onboarding-lb-token"
            className="block font-mono text-xs uppercase tracking-wider text-ink/85"
          >
            ListenBrainz user token
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="onboarding-lb-token"
              name="listenbrainz-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste your token"
              className="h-11 w-full rounded-ctl border border-line bg-obsidian px-3 text-sm text-ink focus:border-amber focus:outline-none sm:h-9"
            />
            <button
              type="submit"
              disabled={saving || !token.trim()}
              className="tape-deck-btn h-11 px-4 text-micro text-amber disabled:opacity-50 sm:h-9"
            >
              Save
            </button>
          </div>
          <a
            href="https://listenbrainz.org/settings/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-xs text-amber hover:underline"
          >
            Get your token
          </a>
        </form>
      )}
    </div>
  );
}
