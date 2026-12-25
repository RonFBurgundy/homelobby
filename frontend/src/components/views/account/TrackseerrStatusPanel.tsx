import { TrackseerrAccountDataSchema } from '@homelobby/shared';
import { Disc3 } from 'lucide-react';
import { parsePanelData, type AccountPanelProps } from '../../../account/panels';
import { SettingsCard } from '../../ui';

export const TRACKSEERR_STATUS_PANEL_ID = 'trackseerr.status';

/** The user's TrackSeerr account name and role on the Profile page. */
export function TrackseerrStatusPanel({ data }: AccountPanelProps): JSX.Element | null {
  const status = parsePanelData(TRACKSEERR_STATUS_PANEL_ID, TrackseerrAccountDataSchema, data);
  if (!status) return null;
  return (
    <SettingsCard icon={<Disc3 className="h-4 w-4 text-amber" aria-hidden="true" />} title="TrackSeerr music status">
      <div className="space-y-2 rounded-card border border-line-subtle bg-card p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-ink-secondary">Account</span>
          <span className="font-medium text-ink">{status.username ?? ''}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-ink-secondary">Role</span>
          <span className="rounded-ctl border border-line bg-elevated px-2 py-0.5 uppercase text-ink-secondary">
            {status.role ?? ''}
          </span>
        </div>
        {status.requiresUserAuth && (
          <p className="mt-2 rounded-ctl border border-amber/40 bg-amber/10 px-2.5 py-2 text-xs text-amber">
            Per-user TrackSeerr settings require a non-admin Plex gateway user.
          </p>
        )}
      </div>
    </SettingsCard>
  );
}
