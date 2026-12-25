import { useEffect, useId, useRef } from 'react';
import { Eye } from 'lucide-react';
import type { UiDensity } from '@homelobby/shared';
import { useServices, usePreferencesContext } from '../../../hooks';
import { ToolButton, useToast } from '../../ui';

export interface DisplayTabProps {
  /** Map of service slug to display name; slugs missing from it fall back to the slug. */
  readonly serviceNames?: ReadonlyMap<string, string>;
}

const DENSITY_OPTIONS: ReadonlyArray<{
  readonly id: UiDensity;
  readonly label: string;
  readonly description: string;
}> = [
  { id: 'comfortable', label: 'Comfortable', description: 'Roomier cards and rows, easier to scan.' },
  { id: 'compact', label: 'Compact', description: 'More items per screen with tighter spacing.' },
];

export function DisplayTab({ serviceNames }: DisplayTabProps): JSX.Element {
  const { preferences, error, setDensity, unhideService } = usePreferencesContext();
  const groupId = useId();
  const toast = useToast();
  const lastErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (error && error !== lastErrorRef.current) {
      toast.error(error);
    }
    lastErrorRef.current = error;
  }, [error, toast]);

  return (
    <div className="space-y-4">
      <fieldset className="rounded-card border border-line-subtle bg-card p-4">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          Layout density
        </legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {DENSITY_OPTIONS.map((option) => {
            const inputId = `${groupId}-${option.id}`;
            const selected = preferences.density === option.id;
            return (
              <label
                key={option.id}
                htmlFor={inputId}
                className={`flex min-h-[40px] cursor-pointer items-start gap-3 rounded-card border p-3 ${
                  selected ? 'border-amber/60 bg-amber/10' : 'border-line bg-surface hover:border-line'
                }`}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={`${groupId}-density`}
                  value={option.id}
                  checked={selected}
                  onChange={() => setDensity(option.id)}
                  className="mt-0.5 h-4 w-4 accent-amber"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">{option.label}</span>
                  <span className="block text-xs text-ink-secondary">{option.description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <section aria-label="Hidden services" className="rounded-card border border-line-subtle bg-card p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">Hidden services</h2>
        {preferences.hiddenServices.length === 0 ? (
          <p className="mt-2 text-xs text-ink-secondary">You haven&apos;t hidden any services.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {preferences.hiddenServices.map((slug) => {
              const name = serviceNames?.get(slug) ?? slug;
              return (
                <li
                  key={slug}
                  className="flex min-h-[40px] items-center justify-between gap-3 rounded-card border border-line-subtle bg-surface px-3 py-1.5"
                >
                  <span className="min-w-0 truncate text-sm text-ink">{name}</span>
                  <ToolButton
                    icon={<Eye />}
                    label="Unhide"
                    ariaLabel={`Unhide ${name}`}
                    onClick={() => unhideService(slug)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

export interface ConnectedDisplayTabProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
}

/** Loads the launchpad services only while the Display tab is open, to resolve slugs to names. */
export function ConnectedDisplayTab({ csrfToken, userId }: ConnectedDisplayTabProps): JSX.Element {
  const { services } = useServices(false, csrfToken, userId);
  const serviceNames = new Map(services.map((service) => [service.slug, service.name]));
  return <DisplayTab serviceNames={serviceNames} />;
}
