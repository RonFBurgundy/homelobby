import { useEffect } from 'react';
import { useServices } from '../hooks';
import { AdminServicesPanel } from '../components/views/AdminServicesPanel';

export interface LaunchpadSectionProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
}

/** Admin launchpad card management; owns its own services state. */
export function LaunchpadSection({ csrfToken, userId }: LaunchpadSectionProps): JSX.Element {
  const { adminServices, loading, error, mutating, loadAdminServices, create, update, remove, syncFromEnv } =
    useServices(true, csrfToken, userId);

  useEffect(() => {
    void loadAdminServices();
  }, [loadAdminServices]);

  return (
    <AdminServicesPanel
      services={adminServices}
      loading={loading}
      mutating={mutating}
      error={error}
      onCreate={create}
      onUpdate={update}
      onDelete={remove}
      onSyncFromEnv={syncFromEnv}
    />
  );
}
