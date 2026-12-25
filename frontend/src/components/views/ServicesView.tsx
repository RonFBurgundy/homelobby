import { useEffect, useId, useMemo, useState } from 'react';
import {
  Eye,
  EyeOff,
  Search,
  Settings,
} from 'lucide-react';
import type { ServiceCategory, ServiceItem, ServiceStatusEntry } from '@homelobby/shared';
import { usePreferencesContext, useServices } from '../../hooks';
import { detectViewerPlatform } from '../../services/appLinkPlatform';
import { cardGridClass, useDensity, useToast } from '../ui';
import { ServiceCard } from './ServiceCard';

export interface ServicesViewProps {
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly userId?: number | null;
  readonly statusByServiceId?: ReadonlyMap<number, ServiceStatusEntry>;
  /** Opens the admin Settings launchpad section. */
  readonly onOpenSettings?: () => void;
}

type CategoryFilter = 'all' | ServiceCategory;

const CATEGORY_FILTERS: ReadonlyArray<{ readonly id: CategoryFilter; readonly label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'media', label: 'Media' },
  { id: 'music', label: 'Music' },
  { id: 'requests', label: 'Requests' },
  { id: 'books', label: 'Books' },
  { id: 'audiobooks', label: 'Audiobooks' },
  { id: 'utilities', label: 'Utilities' },
  { id: 'other', label: 'Other' },
];

/**
 * Category filters worth showing: "All" plus categories used by at least one card the user can
 * currently see (after hiding, before search and category). Fewer than two categories yields none.
 */
export function availableCategoryFilters(
  visible: ReadonlyArray<Pick<ServiceItem, 'categories'>>,
): ReadonlyArray<{ readonly id: CategoryFilter; readonly label: string }> {
  const used = new Set<ServiceCategory>();
  for (const service of visible) {
    for (const category of service.categories) {
      used.add(category);
    }
  }
  if (used.size < 2) {
    return [];
  }
  return CATEGORY_FILTERS.filter((filter) => filter.id === 'all' || used.has(filter.id as ServiceCategory));
}

/** The selected category, or "All" once it is no longer among the offered filters. */
export function resolveActiveCategory(
  active: CategoryFilter,
  filters: ReadonlyArray<{ readonly id: CategoryFilter }>,
): CategoryFilter {
  return active === 'all' || filters.some((filter) => filter.id === active) ? active : 'all';
}

/**
 * Launchpad visibility: hidden slugs are removed unless the user opted to reveal them.
 */
export function visibleServices<T extends Pick<ServiceItem, 'slug'>>(
  services: readonly T[],
  hiddenSlugs: readonly string[],
  showHidden: boolean,
): T[] {
  if (showHidden || hiddenSlugs.length === 0) {
    return [...services];
  }
  const hidden = new Set(hiddenSlugs);
  return services.filter((service) => !hidden.has(service.slug));
}

export function ServicesView({
  isAdmin,
  csrfToken,
  userId = null,
  statusByServiceId,
  onOpenSettings,
}: ServicesViewProps): JSX.Element {
  const { services, loading, error } = useServices(isAdmin, csrfToken, userId);

  const [selectedCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showHidden, setShowHidden] = useState<boolean>(false);
  const density = useDensity();
  const toast = useToast();
  const viewerPlatform = useMemo(() => detectViewerPlatform(), []);
  const {
    preferences,
    error: preferencesError,
    hideService,
    unhideService,
  } = usePreferencesContext();
  const hiddenSlugs = preferences.hiddenServices;
  const hiddenCount = useMemo(() => {
    const known = new Set(services.map((service) => service.slug));
    return hiddenSlugs.filter((slug) => known.has(slug)).length;
  }, [hiddenSlugs, services]);

  const searchInputId = useId();

  const categoryFilters = useMemo(
    () => availableCategoryFilters(visibleServices(services, hiddenSlugs, showHidden)),
    [hiddenSlugs, services, showHidden],
  );
  const activeCategory = resolveActiveCategory(selectedCategory, categoryFilters);

  const filteredServices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return visibleServices(services, hiddenSlugs, showHidden).filter((service) => {
      if (activeCategory !== 'all' && !service.categories.includes(activeCategory)) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      return (
        service.name.toLowerCase().includes(query) ||
        service.description.toLowerCase().includes(query) ||
        service.slug.toLowerCase().includes(query) ||
        service.actionLabel.toLowerCase().includes(query) ||
        service.categories.some((cat) => cat.toLowerCase().includes(query)) ||
        service.extraLinks.some((link) => link.label.toLowerCase().includes(query))
      );
    });
  }, [activeCategory, hiddenSlugs, searchQuery, services, showHidden]);

  useEffect(() => {
    if (preferencesError) {
      toast.error(preferencesError);
    }
  }, [preferencesError, toast]);

  useEffect(() => {
    if (error && services.length > 0) {
      toast.error(error);
    }
  }, [error, services.length, toast]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-64">
            <label htmlFor={searchInputId} className="sr-only">
              Filter services
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              name="serviceSearch"
              type="search"
              aria-label="Filter services"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter services…"
              className="h-9 w-full rounded-ctl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
            />
          </div>

          {loading && services.length === 0 ? (
            <div
              aria-hidden="true"
              className="tape-transport-bay flex h-[38px] w-44 items-center gap-1"
            >
              <span className="h-8 flex-1 animate-pulse rounded-ctl bg-elevated" />
            </div>
          ) : (
            categoryFilters.length > 0 && (
              <div
                role="group"
                aria-label="Service categories"
                className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
              >
                {categoryFilters.map((filter) => {
                  const engaged = activeCategory === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      data-active={engaged}
                      onClick={() => setActiveCategory(filter.id)}
                      className="tape-deck-btn h-8 shrink-0 px-2.5 text-micro"
                    >
                      {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                      <span>{filter.label}</span>
                    </button>
                  );
                })}
              </div>
            )
          )}
        </div>

        {hiddenCount > 0 && (
          <button
            type="button"
            aria-pressed={showHidden}
            onClick={() => setShowHidden((prev) => !prev)}
            className="tape-deck-btn min-h-[40px] shrink-0 px-3 text-xs sm:h-9 sm:min-h-0"
          >
            {showHidden ? (
              <EyeOff className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            )}
            <span>{showHidden ? `Hide hidden (${hiddenCount})` : `Show hidden (${hiddenCount})`}</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4">
        {error && services.length === 0 && (
          <div
            role="alert"
            className="mb-4 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}

        {loading && services.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            Loading services…
          </div>
        ) : filteredServices.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center">
            <p className="text-sm font-medium text-ink">
              {services.length === 0
                ? isAdmin
                  ? 'No launchpad cards yet'
                  : 'No services available yet'
                : 'No services match your current filter'}
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              {services.length === 0
                ? isAdmin
                  ? 'Add your first launchpad link in Settings.'
                  : 'Check back once an administrator publishes services.'
                : 'Try clearing the search box or switching categories.'}
            </p>
            {isAdmin && services.length === 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="tape-deck-btn h-9 px-4 text-xs text-amber"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Set up launchpad</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className={cardGridClass(density, 'tile')}>
            {filteredServices.map((service) => {
              const isHidden = hiddenSlugs.includes(service.slug);
              return (
                <ServiceCard
                  key={service.id}
                  service={service}
                  isAdmin={isAdmin}
                  isHidden={isHidden}
                  statusEntry={statusByServiceId?.get(service.id)}
                  showStatus={statusByServiceId !== undefined}
                  viewerPlatform={viewerPlatform}
                  onHide={hideService}
                  onUnhide={unhideService}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
