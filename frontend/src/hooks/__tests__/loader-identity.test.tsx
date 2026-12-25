import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminServiceItem, DonationLink, UpgradeGoal } from '@homelobby/shared';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
  callbackSlots: [] as Array<{ fn: unknown; deps: readonly unknown[] }>,
  callbackCursor: 0,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) {
        h.slots[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      return [
        h.slots[i] as T,
        (v: T | ((prev: T) => T)) => {
          h.slots[i] = typeof v === 'function' ? (v as (prev: T) => T)(h.slots[i] as T) : v;
        },
      ];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const i = h.callbackCursor++;
      const prev = h.callbackSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        h.callbackSlots[i] = { fn, deps };
      }
      return h.callbackSlots[i]!.fn as T;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = h.effectCursor++;
      const prev = h.lastDeps[i];
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push({ index: i, fn });
      }
    },
  };
});

const mocks = vi.hoisted(() => ({
  fetchServices: vi.fn(),
  fetchAdminServices: vi.fn(),
  fetchUpgradesOverview: vi.fn(),
  fetchAdminUpgrades: vi.fn(),
}));

vi.mock('../../services', () => ({
  fetchServices: mocks.fetchServices,
  fetchAdminServices: mocks.fetchAdminServices,
  createAdminService: vi.fn(),
  updateAdminService: vi.fn(),
  deleteAdminService: vi.fn(),
  syncAdminServicesFromEnv: vi.fn(),
  fetchUpgradesOverview: mocks.fetchUpgradesOverview,
  fetchAdminUpgrades: mocks.fetchAdminUpgrades,
  createAdminUpgradeGoal: vi.fn(),
  updateAdminUpgradeGoal: vi.fn(),
  deleteAdminUpgradeGoal: vi.fn(),
  createAdminDonationLink: vi.fn(),
  updateAdminDonationLink: vi.fn(),
  deleteAdminDonationLink: vi.fn(),
}));

import { useServices } from '../useServices';
import { useUpgrades } from '../useUpgrades';

function renderHook<T>(hook: () => T): T {
  h.cursor = 0;
  h.effectCursor = 0;
  h.callbackCursor = 0;
  const out = hook();
  const run = h.pending.splice(0);
  for (const effect of run) {
    h.cleanups[effect.index]?.();
    const cleanup = effect.fn();
    h.cleanups[effect.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
  return out;
}

function resetHarness(): void {
  for (let i = 0; i < h.cleanups.length; i++) {
    h.cleanups[i]?.();
    h.cleanups[i] = undefined;
  }
  h.slots = [];
  h.cursor = 0;
  h.lastDeps = [];
  h.effectCursor = 0;
  h.pending = [];
  h.cleanups = [];
  h.callbackSlots = [];
  h.callbackCursor = 0;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('admin loader identity stability', () => {
  beforeEach(() => {
    resetHarness();
    mocks.fetchServices.mockResolvedValue([]);
    mocks.fetchUpgradesOverview.mockResolvedValue({ goals: [], donationLinks: [] });
  });

  afterEach(() => {
    resetHarness();
    vi.clearAllMocks();
  });

  it('useServices keeps loadAdminServices identity stable when adminServices length changes', async () => {
    const adminItem = { id: 1 } as AdminServiceItem;
    mocks.fetchAdminServices.mockResolvedValue([adminItem]);

    const first = renderHook(() => useServices(true, null, 1));
    const initialLoader = first.loadAdminServices;
    await first.loadAdminServices();
    await flush();

    const second = renderHook(() => useServices(true, null, 1));
    expect(second.adminServices).toHaveLength(1);
    expect(second.loadAdminServices).toBe(initialLoader);
  });

  it('useUpgrades keeps loadAdminUpgrades identity stable when adminGoals/adminDonationLinks length changes', async () => {
    const goal = { id: 1 } as UpgradeGoal;
    const link = { id: 1 } as DonationLink;
    mocks.fetchAdminUpgrades.mockResolvedValue({ goals: [goal], donationLinks: [link] });

    const first = renderHook(() => useUpgrades(true, true, null, 1));
    const initialLoader = first.loadAdminUpgrades;
    await first.loadAdminUpgrades();
    await flush();

    const second = renderHook(() => useUpgrades(true, true, null, 1));
    expect(second.adminGoals).toHaveLength(1);
    expect(second.adminDonationLinks).toHaveLength(1);
    expect(second.loadAdminUpgrades).toBe(initialLoader);
  });
});
