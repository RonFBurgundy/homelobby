import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ModalCoverContext } from '../components/ui/Modal';
import type { DetailRegistry } from './registry';
import type { DetailContext, DetailOpenExtras, DetailProvider, DetailRef } from './types';

const MAX_STACK_DEPTH = 12;

export interface OpenDetail {
  readonly ref: DetailRef;
  readonly extras: DetailOpenExtras;
}

export interface DetailHostState {
  readonly current: OpenDetail | null;
  readonly stack: readonly OpenDetail[];
  openDetail(ref: DetailRef, extras?: DetailOpenExtras): void;
  closeDetail(): void;
  closeAll(): void;
  replaceDetail(ref: DetailRef, extras?: DetailOpenExtras): void;
}

function sameDetailTarget(a: DetailRef, b: DetailRef): boolean {
  return a.provider === b.provider && a.kind === b.kind && a.id === b.id;
}

const closeEntryByHost = new WeakMap<DetailHostState, (entry: OpenDetail) => void>();

/** Holds the stack of open detail windows; `openDetail` pushes, `closeDetail` pops. */
export function useDetailHost(): DetailHostState {
  const [stack, setStack] = useState<readonly OpenDetail[]>([]);

  const openDetail = useCallback((ref: DetailRef, extras?: DetailOpenExtras): void => {
    setStack((prev) => {
      const top = prev[prev.length - 1];
      if (top !== undefined && sameDetailTarget(top.ref, ref)) {
        return prev;
      }
      const appended = [...prev, { ref, extras: extras ?? {} }];
      return appended.length > MAX_STACK_DEPTH
        ? appended.slice(appended.length - MAX_STACK_DEPTH)
        : appended;
    });
  }, []);

  const closeDetail = useCallback((): void => {
    setStack((prev) => (prev.length === 0 ? prev : prev.slice(0, -1)));
  }, []);

  const closeAll = useCallback((): void => {
    setStack((prev) => (prev.length === 0 ? prev : []));
  }, []);

  const replaceDetail = useCallback((ref: DetailRef, extras?: DetailOpenExtras): void => {
    const next: OpenDetail = { ref, extras: extras ?? {} };
    setStack((prev) => (prev.length === 0 ? [next] : [...prev.slice(0, -1), next]));
  }, []);

  const closeEntry = useCallback((entry: OpenDetail): void => {
    setStack((prev) => {
      const index = prev.indexOf(entry);
      return index === -1 ? prev : prev.slice(0, index);
    });
  }, []);

  return useMemo(() => {
    const current = stack[stack.length - 1] ?? null;
    const state: DetailHostState = {
      current,
      stack,
      openDetail,
      closeDetail,
      closeAll,
      replaceDetail,
    };
    closeEntryByHost.set(state, closeEntry);
    return state;
  }, [stack, openDetail, closeDetail, closeAll, replaceDetail, closeEntry]);
}

export interface DetailHostProps {
  readonly registry: DetailRegistry;
  readonly state: DetailHostState;
  readonly csrfToken: string | null;
  readonly isAdmin: boolean;
  readonly onNavigate: (target: string) => void;
}

interface ResolvedStackEntry {
  readonly entry: OpenDetail;
  readonly index: number;
  readonly provider: DetailProvider;
}

/** Renders the stack of open details bottom to top, covering all entries beneath the top. */
export function DetailHost({
  registry,
  state,
  csrfToken,
  isAdmin,
  onNavigate,
}: DetailHostProps): JSX.Element | null {
  const { stack, openDetail, closeDetail, closeAll } = state;
  if (stack.length === 0) {
    return null;
  }

  const resolved: ResolvedStackEntry[] = [];
  for (let index = 0; index < stack.length; index += 1) {
    const entry = stack[index];
    if (entry === undefined) continue;
    const provider = registry.resolve(entry.ref);
    if (provider !== undefined) {
      resolved.push({ entry, index, provider });
    }
  }
  if (resolved.length === 0) {
    return null;
  }

  const closeEntry = closeEntryByHost.get(state);
  const handleNavigate = (target: string): void => {
    closeAll();
    onNavigate(target);
  };

  return (
    <>
      {resolved.map(({ entry, index, provider }, pos) => {
        const isCovered = pos < resolved.length - 1;
        const onClose = (): void => {
          if (closeEntry !== undefined) {
            closeEntry(entry);
            return;
          }
          if (index === 0 && stack.length > 1) {
            closeAll();
          } else {
            for (let count = stack.length - index; count > 0; count -= 1) {
              closeDetail();
            }
          }
        };
        const ctx: DetailContext = {
          onClose,
          openDetail,
          csrfToken,
          onNavigate: handleNavigate,
          isAdmin,
          ...entry.extras,
        };
        const key = `${index}:${entry.ref.provider}:${entry.ref.kind}:${entry.ref.id}`;
        const node: ReactNode = provider.render(entry.ref, ctx);
        return (
          <ModalCoverContext.Provider key={key} value={isCovered}>
            {node}
          </ModalCoverContext.Provider>
        );
      })}
    </>
  );
}
