import { useId } from 'react';
import type { LocalNotificationChannelItem, LocalNotificationSourceItem } from '@homelobby/shared';
import { Bell } from 'lucide-react';
import type { ReactNode } from 'react';
import { channelUnavailableNote, isChannelEnabled } from './channelToggles';

export interface ChannelTogglesProps {
  readonly heading: string;
  readonly icon?: ReactNode;
  readonly sources: readonly LocalNotificationSourceItem[];
  readonly channels: readonly LocalNotificationChannelItem[];
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onToggle: (source: string, channel: LocalNotificationChannelItem, enabled: boolean) => void;
}

/** One row per source, one labelled switch per channel the server reports. */
export function ChannelToggles({
  heading,
  icon,
  sources,
  channels,
  disabled,
  error,
  onToggle,
}: ChannelTogglesProps): JSX.Element | null {
  const baseId = useId();
  if (sources.length === 0 || channels.length === 0) return null;
  return (
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        {icon ?? <Bell className="h-4 w-4 text-amber" aria-hidden="true" />}
        {heading}
      </h2>
      {channels
        .filter((c) => !c.available)
        .map((c) => (
          <p key={c.id} className="mb-3 text-xs text-ink-muted">
            {channelUnavailableNote(c)}
          </p>
        ))}
      <ul className="space-y-1.5">
        {sources.map((s) => (
          <li
            key={s.source}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs"
          >
            <span className="min-w-0 flex-1 text-white">{s.label}</span>
            <span className="flex items-center gap-4">
              {channels.map((c) => {
                const id = `${baseId}-${s.source}-${c.id}`;
                return (
                  <span key={c.id} className="flex items-center gap-2">
                    <label htmlFor={id} className="text-ink-secondary">
                      {c.label}
                      <span className="sr-only">{` for ${s.label}`}</span>
                    </label>
                    <input
                      id={id}
                      name={`notification-${c.id}-${s.source}`}
                      type="checkbox"
                      role="switch"
                      checked={isChannelEnabled(s, c.id)}
                      disabled={disabled || !c.available}
                      onChange={(e) => onToggle(s.source, c, e.target.checked)}
                      className="h-4 w-4 accent-amber disabled:opacity-50"
                    />
                  </span>
                );
              })}
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-status-error">
          {error}
        </p>
      )}
    </section>
  );
}
