import { useEffect, useMemo, useState } from 'react';
import { Settings } from 'lucide-react';
import type { ServiceCategory, ServiceItem, ServiceStatusEntry } from '@homelobby/shared';
import { usePreferencesContext, useServices } from '../../hooks';
import { detectViewerPlatform } from '../../services/appLinkPlatform';
import {
  SearchField,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
  cardGridClass,
  useDensity,
  useToast,
} from '../ui';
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

const HIDDEN_OPTIONS = [
  { id: 'hide', label: 'Hide' },
  { id: 'show', label: 'Show' },
] as const;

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

  const categoryFilters = useMemo(
    () => availableCategoryFilters(visibleServices(services, hiddenSlugs, showHidden)),
    [hiddenSlugs, services, showHidden],
  );
  const activeCategory = resolveActiveCategory(selectedCategory, categoryFilters);
  const revealingHidden = showHidden && hiddenCount > 0;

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
      <ViewToolbar
        fill
        right={
          <SearchField
            name="serviceSearch"
            label="Search services"
            placeholder="Search services…"
            value={searchQuery}
            onChange={setSearchQuery}
          />
        }
        filtersActiveCount={(activeCategory !== 'all' ? 1 : 0) + (revealingHidden ? 1 : 0)}
        filtersState={
          loading && services.length === 0
            ? 'loading'
            : categoryFilters.length > 0 || hiddenCount > 0
              ? 'ready'
              : 'empty'
        }
        filters={
          categoryFilters.length > 0 || hiddenCount > 0 ? (
            <>
              {categoryFilters.length > 0 && (
                <ViewOptionsGroup title="Show">
                  <ViewOptionsPills
                    items={categoryFilters}
                    activeId={activeCategory}
                    onSelect={(id) => {
                      const next = categoryFilters.find((filter) => filter.id === id);
                      if (next) setActiveCategory(next.id);
                    }}
                    ariaLabel="Filter services by category"
                  />
                </ViewOptionsGroup>
              )}
              {hiddenCount > 0 && (
                <ViewOptionsGroup title={`Hidden services (${hiddenCount})`}>
                  <ViewOptionsPills
                    items={HIDDEN_OPTIONS}
                    activeId={showHidden ? 'show' : 'hide'}
                    onSelect={(id) => setShowHidden(id === 'show')}
                    ariaLabel="Hidden services"
                  />
                </ViewOptionsGroup>
              )}
            </>
          ) : undefined
        }
      />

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
