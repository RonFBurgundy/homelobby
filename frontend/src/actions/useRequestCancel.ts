import { useCallback, useState } from 'react';
import type { RecentRequestItem } from '@homelobby/shared';
import { useToast } from '../components/ui';
import { cancelRequestItem } from '../services';
import type { CancelControl } from './cancelAction';
import { cancelSuccessMessage } from './cancelMessages';

/** What the generic cancel route needs to know about one request. */
export type CancelableRequest = Pick<
  RecentRequestItem,
  'sourceId' | 'id' | 'canCancel' | 'cancelRemovesRecordOnly'
>;

export interface CancelControlOptions {
  readonly label?: string;
  readonly ariaLabel?: string;
  /** Runs after the server accepted the cancel. */
  readonly onCancelled?: () => void;
}

export interface RequestCancelState {
  /** True once this window cancelled the request, even though its opener still holds the old record. */
  readonly isCancelled: (request: CancelableRequest) => boolean;
  /** Null when the server does not allow cancelling, so no control is ever invented. */
  readonly controlFor: (
    request: CancelableRequest | null | undefined,
    options?: CancelControlOptions,
  ) => CancelControl | null;
  /** Forgets cancelled ids; call when the window switches to another title. */
  readonly reset: () => void;
}

const keyOf = (request: CancelableRequest): string => `${request.sourceId}/${request.id}`;

/** Cancel state shared by every title window: one generic DELETE, one toast, busy and cancelled flags. */
export function useRequestCancel(csrfToken: string | null): RequestCancelState {
  const toast = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<ReadonlySet<string>>(() => new Set<string>());

  const isCancelled = useCallback(
    (request: CancelableRequest): boolean => cancelled.has(keyOf(request)),
    [cancelled],
  );

  const reset = useCallback((): void => {
    setBusyKey(null);
    setCancelled(new Set<string>());
  }, []);

  const controlFor = useCallback(
    (
      request: CancelableRequest | null | undefined,
      options: CancelControlOptions = {},
    ): CancelControl | null => {
      if (!request || !request.canCancel || !csrfToken || cancelled.has(keyOf(request))) {
        return null;
      }
      const key = keyOf(request);
      return {
        key: `cancel-request:${key}`,
        label: options.label ?? 'Cancel request',
        ...(options.ariaLabel !== undefined ? { ariaLabel: options.ariaLabel } : {}),
        recordOnly: request.cancelRemovesRecordOnly,
        busy: busyKey === key,
        onRun: async () => {
          setBusyKey(key);
          try {
            await cancelRequestItem(request.sourceId, request.id, csrfToken);
            setCancelled((prev) => new Set(prev).add(key));
            toast.success(cancelSuccessMessage(request.cancelRemovesRecordOnly));
            options.onCancelled?.();
          } finally {
            setBusyKey((prev) => (prev === key ? null : prev));
          }
        },
      };
    },
    [csrfToken, cancelled, busyKey, toast],
  );

  return { isCancelled, controlFor, reset };
}
