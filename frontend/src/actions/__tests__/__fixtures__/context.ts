import { vi } from 'vitest';
import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../../emptyApis';
import type { TitleActionContext } from '../../types';

/** A fully stubbed `TitleActionContext`; override only what a test cares about. */
export function makeTestContext(overrides: Partial<TitleActionContext> = {}): TitleActionContext {
  return {
    csrfToken: 'csrf-token',
    userId: 1,
    isAdmin: false,
    featureAvailable: () => true,
    saved: {
      items: [],
      isSaved: () => false,
      isBusy: () => false,
      toggle: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    },
    ereaders: { smtpConfigured: false, devices: [], send: vi.fn(async () => { throw new Error('unused'); }) },
    quotas: { groups: [], get: () => null, refresh: vi.fn(async () => undefined) },
    issueProviders: [],
    mediaBackend: null,
    titleLinks: EMPTY_TITLE_LINKS,
    watchlist: EMPTY_WATCHLIST,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}
