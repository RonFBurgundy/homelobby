import { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, AlertTriangle, ChevronDown, Info, X } from 'lucide-react';
import type { Banner, BannerSeverity } from '@homelobby/shared';
import { dismissBanner, fetchBanners } from '../../services/bannersApi';
import { StatusChip } from './StatusChip';
import { STATUS_TONE_CLASSES, type StatusTone } from './statusTones';
import { useToast } from './Toast';

export const BANNER_TONES: Record<BannerSeverity, StatusTone> = {
  info: 'info',
  warning: 'attention',
  critical: 'error',
};

const BANNER_LABELS: Record<BannerSeverity, string> = {
  info: 'Notice',
  warning: 'Warning',
  critical: 'Critical',
};

const BANNER_ICONS = { info: Info, warning: AlertTriangle, critical: AlertOctagon } as const;

/** Banners hidden for this page session only (those the server does not remember). */
const sessionDismissed = new Set<string>();

/** Module-level cache primed at app start so BannerStack renders on first paint with zero shift. */
let cachedBanners: readonly Banner[] | null = null;
let inflightBanners: Promise<readonly Banner[]> | null = null;

const BANNERS_STORAGE_KEY = 'homelobby:banners';

function isBannerRecord(value: unknown): value is Banner {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  const severity = rec['severity'];
  return (
    typeof rec['id'] === 'string' &&
    typeof rec['sourceId'] === 'string' &&
    (severity === 'info' || severity === 'warning' || severity === 'critical') &&
    typeof rec['title'] === 'string' &&
    typeof rec['body'] === 'string' &&
    typeof rec['dismissible'] === 'boolean' &&
    typeof rec['persistentDismiss'] === 'boolean'
  );
}

function readStoredBanners(): readonly Banner[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BANNERS_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(isBannerRecord);
    cachedBanners = valid;
    return valid;
  } catch (err: unknown) {
    console.warn('Unable to read cached banners', err);
    return null;
  }
}

function writeStoredBanners(list: readonly Banner[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BANNERS_STORAGE_KEY, JSON.stringify(list));
  } catch (err: unknown) {
    console.warn('Unable to write cached banners', err);
  }
}

function clearStoredBanners(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(BANNERS_STORAGE_KEY);
  } catch (err: unknown) {
    console.warn('Unable to clear cached banners', err);
  }
}

function visibleBanners(list: readonly Banner[]): readonly Banner[] {
  return list.filter((b) => !sessionDismissed.has(b.id));
}

export function getCachedBanners(): readonly Banner[] | null {
  const list = cachedBanners ?? readStoredBanners();
  return list ? visibleBanners(list) : null;
}

/** Primes or refreshes the module-level banner cache; deduplicates concurrent fetches. */
export function prefetchBanners(force = false): Promise<readonly Banner[]> {
  if (!force) {
    const cached = getCachedBanners();
    if (cached !== null) {
      return Promise.resolve(cached);
    }
    if (inflightBanners !== null) {
      return inflightBanners;
    }
  }
  const req = fetchBanners()
    .then((list) => {
      cachedBanners = list;
      writeStoredBanners(list);
      return visibleBanners(list);
    })
    .catch((err: unknown) => {
      console.error('Unable to load banners', err);
      return cachedBanners ? visibleBanners(cachedBanners) : [];
    })
    .finally(() => {
      if (inflightBanners === req) {
        inflightBanners = null;
      }
    });
  inflightBanners = req;
  return req;
}

/** Clears cached banners and session dismissals (call on sign-out, user switch, or in tests). */
export function clearBannerCache(): void {
  cachedBanners = null;
  inflightBanners = null;
  sessionDismissed.clear();
  clearStoredBanners();
}

export interface BannerListProps {
  readonly banners: readonly Banner[];
  readonly onDismiss: (banner: Banner) => void;
}

function BannerItem({
  banner,
  onDismiss,
}: {
  readonly banner: Banner;
  readonly onDismiss: (banner: Banner) => void;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const Icon = BANNER_ICONS[banner.severity];
  const tone = BANNER_TONES[banner.severity];
  return (
    <li
      data-severity={banner.severity}
      role={banner.severity === 'critical' ? 'alert' : 'status'}
      className={`flex items-start gap-3 rounded-card border p-3 ${STATUS_TONE_CLASSES[tone]}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={tone} label={BANNER_LABELS[banner.severity]} />
          <span className="min-w-0 truncate text-xs font-semibold text-ink sm:whitespace-normal">
            {banner.title}
          </span>
        </div>
        {banner.body ? (
          <p
            className={`whitespace-pre-line break-words text-xs text-ink-secondary sm:line-clamp-none ${
              expanded ? '' : 'line-clamp-1'
            }`}
          >
            {banner.body}
          </p>
        ) : null}
      </div>
      {banner.body ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? 'Show less' : 'Show more'}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-ink-secondary sm:hidden"
        >
          <ChevronDown className={`h-4 w-4 ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      ) : null}
      {banner.dismissible ? (
        <button
          type="button"
          aria-label={`Dismiss: ${banner.title}`}
          onClick={() => onDismiss(banner)}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-ink-secondary hover:text-ink"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

/** Pure presentation: one row per banner, tinted by severity. Text only, never markup. */
export function BannerList({ banners, onDismiss }: BannerListProps): JSX.Element | null {
  if (banners.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="Announcements">
      {banners.map((banner) => (
        <BannerItem key={banner.id} banner={banner} onDismiss={onDismiss} />
      ))}
    </ul>
  );
}

export interface BannerStackProps {
  readonly csrfToken: string | null;
}

/** Active announcements and incident/maintenance notices for the signed-in viewer. */
export function BannerStack({ csrfToken }: BannerStackProps): JSX.Element | null {
  const toast = useToast();
  const [banners, setBanners] = useState<readonly Banner[]>(() => getCachedBanners() ?? []);

  useEffect(() => {
    let cancelled = false;
    void prefetchBanners(cachedBanners !== null).then((list) => {
      if (!cancelled) setBanners(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onDismiss = useCallback(
    (banner: Banner): void => {
      setBanners((current) => current.filter((b) => b.id !== banner.id));
      if (cachedBanners) {
        cachedBanners = cachedBanners.filter((b) => b.id !== banner.id);
        writeStoredBanners(cachedBanners);
      }
      if (!banner.persistentDismiss) {
        sessionDismissed.add(banner.id);
        return;
      }
      if (!csrfToken) return;
      dismissBanner(banner.id, csrfToken).catch((err: unknown) => {
        console.error('Unable to save banner dismissal', { bannerId: banner.id, err });
        if (cachedBanners && !cachedBanners.some((b) => b.id === banner.id)) {
          cachedBanners = [...cachedBanners, banner];
          writeStoredBanners(cachedBanners);
        }
        setBanners((current) => (current.some((b) => b.id === banner.id) ? current : [...current, banner]));
        toast.error(err instanceof Error ? err.message : 'Unable to save banner dismissal.');
      });
    },
    [csrfToken, toast],
  );

  return <BannerList banners={banners} onDismiss={onDismiss} />;
}
