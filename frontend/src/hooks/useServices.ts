import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminServiceItem,
  CreateServiceRequest,
  EnvServiceSyncResponse,
  ServiceItem,
  UpdateServiceRequest,
} from '@homelobby/shared';
import {
  createAdminService,
  deleteAdminService,
  fetchAdminServices,
  fetchServices,
  syncAdminServicesFromEnv,
  updateAdminService,
} from '../services';
import { compareByOrderAndId, removeById, replaceById, upsertSorted } from '../lib';

function compareServices(a: AdminServiceItem, b: AdminServiceItem): number {
  return compareByOrderAndId(a.sortOrder, b.sortOrder, a.id, b.id);
}

export interface UseServicesResult {
  readonly services: ServiceItem[];
  readonly adminServices: AdminServiceItem[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly mutating: boolean;
  readonly reload: () => Promise<void>;
  readonly loadAdminServices: () => Promise<void>;
  readonly create: (input: CreateServiceRequest) => Promise<AdminServiceItem>;
  readonly update: (id: number, input: UpdateServiceRequest) => Promise<AdminServiceItem>;
  readonly remove: (id: number) => Promise<void>;
  readonly syncFromEnv: () => Promise<EnvServiceSyncResponse>;
}

export function useServices(
  isAdmin: boolean,
  csrfToken: string | null,
  userId: number | null,
): UseServicesResult {
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [adminServices, setAdminServices] = useState<AdminServiceItem[]>([]);
  const [loading, setLoading] = useState<boolean>(userId !== null);
  const [error, setError] = useState<string | null>(null);
  const [mutating, setMutating] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const publicSeqRef = useRef(0);
  const adminSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    publicSeqRef.current += 1;
    adminSeqRef.current += 1;
    setServices([]);
    setAdminServices([]);
    setError(null);
    setLoading(false);
    setMutating(false);
  }, [userId]);

  useEffect(() => {
    if (userId === null) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const seq = ++publicSeqRef.current;

    fetchServices()
      .then((items) => {
        if (cancelled || !mountedRef.current || seq !== publicSeqRef.current) {
          return;
        }
        setServices(items);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || !mountedRef.current || seq !== publicSeqRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load services.');
      })
      .finally(() => {
        if (!cancelled && mountedRef.current && seq === publicSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const reload = useCallback(async () => {
    if (!mountedRef.current || userId === null) {
      return;
    }
    setLoading(true);
    const seq = ++publicSeqRef.current;
    try {
      const items = await fetchServices();
      if (mountedRef.current && seq === publicSeqRef.current) {
        setServices(items);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === publicSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load services.');
      }
    } finally {
      if (mountedRef.current && seq === publicSeqRef.current) {
        setLoading(false);
      }
    }
  }, [userId]);

  const hasAdminDataRef = useRef(false);
  useEffect(() => {
    hasAdminDataRef.current = adminServices.length > 0;
  }, [adminServices.length]);

  const loadAdminServices = useCallback(async () => {
    if (!isAdmin || userId === null || !mountedRef.current) {
      return;
    }
    setLoading((prev) => (hasAdminDataRef.current ? prev : true));
    const seq = ++adminSeqRef.current;
    try {
      const items = await fetchAdminServices();
      if (mountedRef.current && seq === adminSeqRef.current) {
        setAdminServices(items);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === adminSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load admin services.');
      }
    } finally {
      if (mountedRef.current && seq === adminSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isAdmin, userId]);

  const refreshPublicServicesSilently = useCallback(async () => {
    const publicSeq = ++publicSeqRef.current;
    try {
      const nextServices = await fetchServices();
      if (mountedRef.current && publicSeq === publicSeqRef.current) {
        setServices(nextServices);
      }
    } catch (err: unknown) {
      console.error('Failed to silently refresh public services', err);
    }
  }, []);

  const refreshAfterSync = useCallback(async () => {
    const publicSeq = ++publicSeqRef.current;
    const adminSeq = ++adminSeqRef.current;
    const [nextServices, nextAdminServices] = await Promise.all([
      fetchServices(),
      isAdmin ? fetchAdminServices() : Promise.resolve<AdminServiceItem[]>([]),
    ]);
    if (mountedRef.current) {
      if (publicSeq === publicSeqRef.current) {
        setServices(nextServices);
        setError(null);
      }
      if (isAdmin && adminSeq === adminSeqRef.current) {
        setAdminServices(nextAdminServices);
      }
    }
  }, [isAdmin]);

  const create = useCallback(
    async (input: CreateServiceRequest): Promise<AdminServiceItem> => {
      if (!csrfToken) {
        throw new Error('Missing CSRF token for service creation.');
      }
      setMutating(true);
      try {
        const created = await createAdminService(input, csrfToken);
        if (mountedRef.current) {
          setAdminServices((prev) => upsertSorted(prev, created, compareServices));
        }
        await refreshPublicServicesSilently();
        return created;
      } finally {
        if (mountedRef.current) {
          setMutating(false);
        }
      }
    },
    [csrfToken, refreshPublicServicesSilently],
  );

  const update = useCallback(
    async (id: number, input: UpdateServiceRequest): Promise<AdminServiceItem> => {
      if (!csrfToken) {
        throw new Error('Missing CSRF token for service update.');
      }
      setMutating(true);
      try {
        const updated = await updateAdminService(id, input, csrfToken);
        if (mountedRef.current) {
          setAdminServices((prev) => replaceById(prev, updated));
        }
        await refreshPublicServicesSilently();
        return updated;
      } finally {
        if (mountedRef.current) {
          setMutating(false);
        }
      }
    },
    [csrfToken, refreshPublicServicesSilently],
  );

  const remove = useCallback(
    async (id: number): Promise<void> => {
      if (!csrfToken) {
        throw new Error('Missing CSRF token for service deletion.');
      }
      setMutating(true);
      try {
        await deleteAdminService(id, csrfToken);
        if (mountedRef.current) {
          setAdminServices((prev) => removeById(prev, id));
        }
        await refreshPublicServicesSilently();
      } finally {
        if (mountedRef.current) {
          setMutating(false);
        }
      }
    },
    [csrfToken, refreshPublicServicesSilently],
  );

  const syncFromEnv = useCallback(async (): Promise<EnvServiceSyncResponse> => {
    if (!csrfToken) {
      throw new Error('Missing CSRF token for environment service sync.');
    }
    setMutating(true);
    try {
      const result = await syncAdminServicesFromEnv(csrfToken);
      await refreshAfterSync();
      return result;
    } finally {
      if (mountedRef.current) {
        setMutating(false);
      }
    }
  }, [csrfToken, refreshAfterSync]);

  return {
    services,
    adminServices,
    loading,
    error,
    mutating,
    reload,
    loadAdminServices,
    create,
    update,
    remove,
    syncFromEnv,
  };
}
