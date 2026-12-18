import { useEffect, useState } from 'react';
import { BookOpen, Film, Music } from 'lucide-react';
import type { RequestDomain } from '../../hooks';
import { peekRequestsFocus } from '../../navigation/requestsFocus';
import {
  SeerrRequestsPanel,
  ShelfmarkBooksPanel,
  TrackseerrRequestsPanel,
} from './requests';

export interface RequestsViewProps {
  readonly active: boolean;
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
}

const DOMAIN_TABS: ReadonlyArray<{
  readonly id: RequestDomain;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: typeof Film;
}> = [
  { id: 'media', label: 'Movies & TV', shortLabel: 'Movies', icon: Film },
  { id: 'music', label: 'Music', shortLabel: 'Music', icon: Music },
  { id: 'books', label: 'Books & Audio', shortLabel: 'Books', icon: BookOpen },
];

export function RequestsView({ active, isAdmin, csrfToken, userId }: RequestsViewProps) {
  const [domain, setDomain] = useState<RequestDomain>('media');

  // A deep link (e.g. "Open playlist" from a detail modal) picks the domain tab; the domain
  // panel then consumes the rest of the focus.
  useEffect(() => {
    if (!active) {
      return;
    }
    const focus = peekRequestsFocus();
    const target = DOMAIN_TABS.find((tab) => tab.id === focus?.domain);
    if (target !== undefined) {
      setDomain(target.id);
    }
  }, [active]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-2.5">
        <h2 className="hidden text-lg font-semibold tracking-tight text-text-primary sm:block">
          Requests
        </h2>

        <div
          className="tape-transport-bay grid w-full grid-cols-3 items-center gap-1 sm:flex sm:w-auto"
          role="tablist"
          aria-label="Request domains"
        >
          {DOMAIN_TABS.map(({ id, label, shortLabel, icon: Icon }) => {
            const engaged = domain === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={engaged}
                data-active={engaged}
                onClick={() => setDomain(id)}
                className="tape-deck-btn relative flex h-9 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 text-micro text-text-secondary sm:px-3.5 sm:text-xs"
              >
                {engaged ? <span className="tape-deck-indicator" aria-hidden="true" /> : null}
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">{shortLabel}</span>
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4">
        {domain === 'media' ? (
          <SeerrRequestsPanel
            active={active && domain === 'media'}
            isAdmin={isAdmin}
            csrfToken={csrfToken}
            userId={userId}
          />
        ) : domain === 'music' ? (
          <TrackseerrRequestsPanel
            active={active && domain === 'music'}
            isAdmin={isAdmin}
            csrfToken={csrfToken}
            userId={userId}
          />
        ) : (
          <ShelfmarkBooksPanel
            active={active && domain === 'books'}
            isAdmin={isAdmin}
            csrfToken={csrfToken}
            userId={userId}
          />
        )}
      </div>
    </div>
  );
}
