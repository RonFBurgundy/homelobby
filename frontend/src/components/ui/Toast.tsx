import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import { AlertOctagon, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastButtonAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastOptions {
  readonly action?: ToastButtonAction;
}

export interface ToastItem {
  readonly id: string;
  readonly tone: ToastTone;
  readonly message: string;
  readonly action?: ToastButtonAction;
}

export type ToastAction =
  | { readonly type: 'add'; readonly item: ToastItem }
  | { readonly type: 'dismiss'; readonly id: string };

export const MAX_VISIBLE_TOASTS = 3;
export const TOAST_DURATION_MS: Record<ToastTone, number> = {
  success: 4000,
  info: 4000,
  error: 10000,
};
export const TOAST_ACTION_MIN_DURATION_MS = 8000;

/** Pure state transition for the toast stack: caps at 3 visible, dropping oldest. */
export function toastReducer(
  state: readonly ToastItem[],
  action: ToastAction,
): readonly ToastItem[] {
  switch (action.type) {
    case 'add': {
      const next = [...state, action.item];
      return next.length > MAX_VISIBLE_TOASTS
        ? next.slice(next.length - MAX_VISIBLE_TOASTS)
        : next;
    }
    case 'dismiss':
      return state.filter((item) => item.id !== action.id);
  }
}

export interface ToastApi {
  readonly success: (message: string, options?: ToastOptions) => void;
  readonly error: (message: string, options?: ToastOptions) => void;
  readonly info: (message: string, options?: ToastOptions) => void;
}

function noop(): void {}

const ToastContext = createContext<ToastApi>({
  success: noop,
  error: noop,
  info: noop,
});

export interface ToastProviderProps {
  readonly children: ReactNode;
}

const TONE_STYLES: Record<
  ToastTone,
  {
    readonly border: string;
    readonly led: string;
    readonly iconColor: string;
    readonly Icon: typeof CheckCircle2;
  }
> = {
  success: {
    border: 'border-status-success/40',
    led: 'bg-status-success shadow-led-success',
    iconColor: 'text-status-success',
    Icon: CheckCircle2,
  },
  error: {
    border: 'border-status-error/40',
    led: 'bg-status-error shadow-led-error',
    iconColor: 'text-status-error',
    Icon: AlertOctagon,
  },
  info: {
    border: 'border-amber/40',
    led: 'bg-amber shadow-led-amber',
    iconColor: 'text-amber',
    Icon: Info,
  },
};

export interface ToastStackProps {
  readonly items: readonly ToastItem[];
  readonly onDismiss: (id: string) => void;
}

/** Pure toast viewport; renders fixed-position toasts without affecting document layout. */
export function ToastStack({ items, onDismiss }: ToastStackProps): JSX.Element {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-16 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:top-16 sm:right-4 sm:w-96 sm:items-end md:top-20"
    >
      {items.map((item) => {
        const style = TONE_STYLES[item.tone];
        const ToneIcon = style.Icon;
        return (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : undefined}
            data-tone={item.tone}
            className={`pointer-events-auto toast-enter flex w-full max-w-sm items-start gap-2.5 rounded-card border bg-card px-3 py-2.5 shadow-lg sm:max-w-none ${style.border}`}
          >
            <span
              aria-hidden="true"
              className={`mt-1.5 h-2 w-1 shrink-0 rounded-hair ${style.led}`}
            />
            <ToneIcon
              className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`}
              aria-hidden="true"
            />
            <p className="min-w-0 flex-1 break-words text-xs text-ink">{item.message}</p>
            {item.action ? (
              <button
                type="button"
                onClick={() => {
                  item.action?.onClick();
                  onDismiss(item.id);
                }}
                className="tape-deck-btn inline-flex h-7 shrink-0 items-center px-2 text-micro text-amber"
              >
                {item.action.label}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="Dismiss"
              className="tape-deck-btn inline-flex h-7 w-7 shrink-0 items-center justify-center p-0 text-ink-secondary hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ToastProvider({ children }: ToastProviderProps): JSX.Element {
  const [items, dispatch] = useReducer(toastReducer, []);
  const seqRef = useRef(0);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string): void => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    dispatch({ type: 'dismiss', id });
  }, []);

  const enqueue = useCallback(
    (tone: ToastTone, message: string, options?: ToastOptions): void => {
      const id = `toast-${++seqRef.current}`;
      const action = options?.action;
      dispatch({
        type: 'add',
        item: action ? { id, tone, message, action } : { id, tone, message },
      });
      const durationMs = action
        ? Math.max(TOAST_DURATION_MS[tone], TOAST_ACTION_MIN_DURATION_MS)
        : TOAST_DURATION_MS[tone];
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        dispatch({ type: 'dismiss', id });
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [],
  );

  // Clear timers for items evicted by the 3-toast cap and on unmount.
  useEffect(() => {
    const activeIds = new Set(items.map((item) => item.id));
    for (const [id, timer] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(timer);
        timersRef.current.delete(id);
      }
    }
  }, [items]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message, options) => enqueue('success', message, options),
      error: (message, options) => enqueue('error', message, options),
      info: (message, options) => enqueue('info', message, options),
    }),
    [enqueue],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastStack items={items} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
