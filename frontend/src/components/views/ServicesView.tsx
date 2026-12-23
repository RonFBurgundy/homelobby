import { useId, useMemo, useState } from 'react';
import {
  BookOpen,
  Eye,
  EyeOff,
  ExternalLink,
  Film,
  Globe,
  Music,
  Radio,
  Search,
  Server,
  Settings,
  Sparkles,
  Tv,
} from 'lucide-react';
import type { ServiceCategory, ServiceIcon, ServiceItem, ServiceStatusEntry } from '@homelobby/shared';
import { usePreferencesContext, useServices } from '../../hooks';
import { detectViewerPlatform, filterAppLinksForPlatform } from '../../services/appLinkPlatform';
import { AudiobookIcon } from '../media';
import { ToolButton, cardGridClass, useDensity } from '../ui';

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

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  media: 'Media',
  music: 'Music',
  requests: 'Requests',
  books: 'Books',
  audiobooks: 'Audiobooks',
  utilities: 'Utilities',
  other: 'Other',
};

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

function renderServiceIcon(icon: ServiceIcon): JSX.Element {
  const iconClass = 'h-5 w-5 text-amber';
  switch (icon) {
    case 'tv':
      return <Tv className={iconClass} aria-hidden="true" />;
    case 'music':
      return <Music className={iconClass} aria-hidden="true" />;
    case 'film':
      return <Film className={iconClass} aria-hidden="true" />;
    case 'book':
      return <BookOpen className={iconClass} aria-hidden="true" />;
    case 'headphones':
      return <AudiobookIcon className={iconClass} aria-hidden="true" />;
    case 'search':
      return <Search className={iconClass} aria-hidden="true" />;
    case 'server':
      return <Server className={iconClass} aria-hidden="true" />;
    case 'globe':
      return <Globe className={iconClass} aria-hidden="true" />;
    case 'radio':
      return <Radio className={iconClass} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles className={iconClass} aria-hidden="true" />;
  }
}

function getServiceLedMeta(entry: ServiceStatusEntry | undefined): {
  readonly title: string;
  readonly ledClass: string;
} {
  if (!entry || entry.state === 'unknown') {
    return {
      title: 'Unmonitored',
      ledClass: 'bg-[var(--text-muted)]',
    };
  }
  switch (entry.state) {
    case 'online':
      return {
        title: entry.latencyMs !== null ? `Online · ${entry.latencyMs} ms` : 'Online',
        ledClass: 'bg-status-success shadow-led-success',
      };
    case 'degraded':
      return {
        title: entry.latencyMs !== null ? `Degraded · ${entry.latencyMs} ms` : 'Degraded',
        ledClass: 'bg-amber shadow-led-amber',
      };
    case 'offline':
      return {
        title: 'Offline',
        ledClass: 'bg-status-error shadow-led-error',
      };
  }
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-64">
            <label htmlFor={searchInputId} className="sr-only">
              Filter services
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              name="serviceSearch"
              type="search"
              aria-label="Filter services"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter services..."
              className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>

          {categoryFilters.length > 0 && (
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
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4">
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}

        {preferencesError && (
          <div
            role="alert"
            className="mb-4 break-words rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {preferencesError}
          </div>
        )}

        {hiddenCount > 0 && (
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              aria-pressed={showHidden}
              onClick={() => setShowHidden((prev) => !prev)}
              className="tape-deck-btn min-h-[40px] px-3 text-xs sm:h-9 sm:min-h-0"
            >
              {showHidden ? (
                <EyeOff className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
              )}
              <span>{showHidden ? `Hide hidden (${hiddenCount})` : `Show hidden (${hiddenCount})`}</span>
            </button>
          </div>
        )}

        {loading && services.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading services...
          </div>
        ) : filteredServices.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {services.length === 0
                ? isAdmin
                  ? 'No launchpad cards yet'
                  : 'No services available yet'
                : 'No services match your current filter'}
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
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
              // Without status monitoring there is nothing to say about a card, so no LED at all.
              const ledMeta = statusByServiceId
                ? getServiceLedMeta(statusByServiceId.get(service.id))
                : null;
              const isHidden = hiddenSlugs.includes(service.slug);
              return (
                <article
                  key={service.id}
                  className="flex flex-col justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-hover)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)]">
                          {renderServiceIcon(service.icon)}
                        </div>
                        <div className="min-w-0">
                          <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {service.name}
                          </h2>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {service.categories.map((cat) => (
                              <span
                                key={cat}
                                className="inline-block rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]"
                              >
                                {CATEGORY_LABELS[cat]}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      {ledMeta && (
                        <span
                          title={ledMeta.title}
                          aria-label={ledMeta.title}
                          className={`mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${ledMeta.ledClass}`}
                        />
                      )}
                    </div>

                    {service.description && (
                      <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {service.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                    {isHidden ? (
                      <ToolButton
                        icon={<Eye />}
                        label="Unhide"
                        ariaLabel={`Unhide ${service.name}`}
                        onClick={() => unhideService(service.slug)}
                      />
                    ) : (
                      <ToolButton
                        icon={<EyeOff />}
                        label="Hide"
                        ariaLabel={`Hide ${service.name}`}
                        onClick={() => hideService(service.slug)}
                      />
                    )}
                    {filterAppLinksForPlatform(service.appLinks, viewerPlatform).map(
                      (appLink, index) => (
                        <a
                          key={`app-${appLink.url}-${index}`}
                          href={appLink.url}
                          rel="noopener noreferrer"
                          data-app-link-platform={appLink.platform}
                          className="tape-deck-btn h-9 px-2.5 text-xs text-[var(--text-secondary)]"
                        >
                          <span>{appLink.label}</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ),
                    )}
                    {service.extraLinks.map((extra, index) => (
                      <a
                        key={`${extra.url}-${index}`}
                        href={extra.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tape-deck-btn h-9 px-2.5 text-xs text-[var(--text-secondary)]"
                      >
                        <span>{extra.label}</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ))}
                    <a
                      href={service.launchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tape-deck-btn h-9 px-3 text-xs text-amber"
                    >
                      <span>{service.actionLabel}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
