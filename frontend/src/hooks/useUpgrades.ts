import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateDonationLinkRequest,
  CreateUpgradeGoalRequest,
  DonationLink,
  UpdateDonationLinkRequest,
  UpdateUpgradeGoalRequest,
  UpgradeGoal,
} from '@homelobby/shared';
import {
  createAdminDonationLink,
  createAdminUpgradeGoal,
  deleteAdminDonationLink,
  deleteAdminUpgradeGoal,
  fetchAdminUpgrades,
  fetchUpgradesOverview,
  updateAdminDonationLink,
  updateAdminUpgradeGoal,
} from '../services';
import { compareByOrderAndId, removeById, replaceById, upsertSorted } from '../lib';

function compareGoals(a: UpgradeGoal, b: UpgradeGoal): number {
  return compareByOrderAndId(a.priority, b.priority, a.id, b.id);
}

function compareDonations(a: DonationLink, b: DonationLink): number {
  return compareByOrderAndId(a.sortOrder, b.sortOrder, a.id, b.id);
}

export interface UseUpgradesResult {
  readonly goals: UpgradeGoal[];
  readonly donationLinks: DonationLink[];
  readonly adminGoals: UpgradeGoal[];
  readonly adminDonationLinks: DonationLink[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
  readonly loadAdminUpgrades: () => Promise<void>;
  readonly createGoal: (input: CreateUpgradeGoalRequest) => Promise<UpgradeGoal>;
  readonly updateGoal: (id: number, input: UpdateUpgradeGoalRequest) => Promise<UpgradeGoal>;
  readonly removeGoal: (id: number) => Promise<void>;
  readonly createDonation: (input: CreateDonationLinkRequest) => Promise<DonationLink>;
  readonly updateDonation: (id: number, input: UpdateDonationLinkRequest) => Promise<DonationLink>;
  readonly removeDonation: (id: number) => Promise<void>;
}

/** The lists a visit loaded, kept so a return shows them at once. */
export interface UpgradesSnapshot {
  readonly goals: UpgradeGoal[];
  readonly donationLinks: DonationLink[];
  readonly adminGoals: UpgradeGoal[];
  readonly adminDonationLinks: DonationLink[];
}

export interface UseUpgradesOptions {
  /** Lists kept from an earlier visit; the public lists still refetch quietly. */
  readonly initial?: UpgradesSnapshot;
  /** Called with the latest lists whenever any of them changes. */
  readonly onData?: (snapshot: UpgradesSnapshot) => void;
}

export function useUpgrades(
  enabled: boolean,
  isAdmin: boolean,
  csrfToken: string | null,
  userId: number | null,
  options: UseUpgradesOptions = {},
): UseUpgradesResult {
  const { initial, onData } = options;
  const [goals, setGoals] = useState<UpgradeGoal[]>(initial?.goals ?? []);
  const [donationLinks, setDonationLinks] = useState<DonationLink[]>(initial?.donationLinks ?? []);
  const [adminGoals, setAdminGoals] = useState<UpgradeGoal[]>(initial?.adminGoals ?? []);
  const [adminDonationLinks, setAdminDonationLinks] = useState<DonationLink[]>(
    initial?.adminDonationLinks ?? [],
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [mutating, setMutating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const lastUserRef = useRef<number | null>(userId);
  const publicSeqRef = useRef(0);
  const adminSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Kept data survives the first run; only a different user clears it.
    if (lastUserRef.current === userId) {
      return;
    }
    lastUserRef.current = userId;
    publicSeqRef.current += 1;
    adminSeqRef.current += 1;
    setGoals([]);
    setDonationLinks([]);
    setAdminGoals([]);
    setAdminDonationLinks([]);
    setError(null);
    setLoading(false);
    setMutating(false);
  }, [userId]);

  useEffect(() => {
    if (!enabled || userId === null) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const seq = ++publicSeqRef.current;

    fetchUpgradesOverview()
      .then((overview) => {
        if (cancelled || !mountedRef.current || seq !== publicSeqRef.current) {
          return;
        }
        setGoals(overview.goals);
        setDonationLinks(overview.donationLinks);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || !mountedRef.current || seq !== publicSeqRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load upgrades.');
      })
      .finally(() => {
        if (!cancelled && mountedRef.current && seq === publicSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, userId]);

  useEffect(() => {
    onData?.({ goals, donationLinks, adminGoals, adminDonationLinks });
  }, [goals, donationLinks, adminGoals, adminDonationLinks, onData]);

  const reload = useCallback(async () => {
    if (!mountedRef.current || userId === null) {
      return;
    }
    setLoading(true);
    const seq = ++publicSeqRef.current;
    try {
      const overview = await fetchUpgradesOverview();
      if (mountedRef.current && seq === publicSeqRef.current) {
        setGoals(overview.goals);
        setDonationLinks(overview.donationLinks);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === publicSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load upgrades.');
      }
    } finally {
      if (mountedRef.current && seq === publicSeqRef.current) {
        setLoading(false);
      }
    }
  }, [userId]);

  const hasAdminDataRef = useRef(false);
  useEffect(() => {
    hasAdminDataRef.current = adminGoals.length > 0 || adminDonationLinks.length > 0;
  }, [adminGoals.length, adminDonationLinks.length]);

  const loadAdminUpgrades = useCallback(async () => {
    if (!isAdmin || userId === null || !mountedRef.current) {
      return;
    }
    setLoading((prev) => (hasAdminDataRef.current ? prev : true));
    const seq = ++adminSeqRef.current;
    try {
      const overview = await fetchAdminUpgrades();
      if (mountedRef.current && seq === adminSeqRef.current) {
        setAdminGoals(overview.goals);
        setAdminDonationLinks(overview.donationLinks);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === adminSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load admin upgrades.');
      }
    } finally {
      if (mountedRef.current && seq === adminSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isAdmin, userId]);

  const refreshPublicOverviewSilently = useCallback(async () => {
    const publicSeq = ++publicSeqRef.current;
    try {
      const publicOverview = await fetchUpgradesOverview();
      if (mountedRef.current && publicSeq === publicSeqRef.current) {
        setGoals(publicOverview.goals);
        setDonationLinks(publicOverview.donationLinks);
      }
    } catch (err: unknown) {
      console.error('Failed to silently refresh upgrades overview', err);
    }
  }, []);

  const runMutation = useCallback(
    async <T>(
      missingTokenMsg: string,
      action: (token: string) => Promise<T>,
      applyAdminState: (result: T) => void,
    ): Promise<T> => {
      if (!csrfToken) {
        throw new Error(missingTokenMsg);
      }
      setMutating(true);
      try {
        const result = await action(csrfToken);
        if (mountedRef.current) {
          applyAdminState(result);
        }
        await refreshPublicOverviewSilently();
        return result;
      } finally {
        if (mountedRef.current) {
          setMutating(false);
        }
      }
    },
    [csrfToken, refreshPublicOverviewSilently],
  );

  const createGoal = useCallback(
    (input: CreateUpgradeGoalRequest): Promise<UpgradeGoal> =>
      runMutation(
        'Missing CSRF token for upgrade goal creation.',
        (token) => createAdminUpgradeGoal(input, token),
        (created) => setAdminGoals((prev) => upsertSorted(prev, created, compareGoals)),
      ),
    [runMutation],
  );

  const updateGoal = useCallback(
    (id: number, input: UpdateUpgradeGoalRequest): Promise<UpgradeGoal> =>
      runMutation(
        'Missing CSRF token for upgrade goal update.',
        (token) => updateAdminUpgradeGoal(id, input, token),
        (updated) => setAdminGoals((prev) => replaceById(prev, updated)),
      ),
    [runMutation],
  );

  const removeGoal = useCallback(
    (id: number): Promise<void> =>
      runMutation(
        'Missing CSRF token for upgrade goal deletion.',
        (token) => deleteAdminUpgradeGoal(id, token),
        () => setAdminGoals((prev) => removeById(prev, id)),
      ),
    [runMutation],
  );

  const createDonation = useCallback(
    (input: CreateDonationLinkRequest): Promise<DonationLink> =>
      runMutation(
        'Missing CSRF token for donation link creation.',
        (token) => createAdminDonationLink(input, token),
        (created) =>
          setAdminDonationLinks((prev) => upsertSorted(prev, created, compareDonations)),
      ),
    [runMutation],
  );

  const updateDonation = useCallback(
    (id: number, input: UpdateDonationLinkRequest): Promise<DonationLink> =>
      runMutation(
        'Missing CSRF token for donation link update.',
        (token) => updateAdminDonationLink(id, input, token),
        (updated) => setAdminDonationLinks((prev) => replaceById(prev, updated)),
      ),
    [runMutation],
  );

  const removeDonation = useCallback(
    (id: number): Promise<void> =>
      runMutation(
        'Missing CSRF token for donation link deletion.',
        (token) => deleteAdminDonationLink(id, token),
        () => setAdminDonationLinks((prev) => removeById(prev, id)),
      ),
    [runMutation],
  );

  return {
    goals,
    donationLinks,
    adminGoals,
    adminDonationLinks,
    loading,
    mutating,
    error,
    reload,
    loadAdminUpgrades,
    createGoal,
    updateGoal,
    removeGoal,
    createDonation,
    updateDonation,
    removeDonation,
  };
}
