import { useSyncExternalStore } from 'react';
import type { TasteMapWindow } from '@homelobby/shared';

let currentWindow: TasteMapWindow = '365d';
const listeners = new Set<() => void>();

/** Returns the active taste map time window. */
export function getTasteMapWindow(): TasteMapWindow {
  return currentWindow;
}

/** Updates the active taste map time window and notifies subscribers on change. */
export function setTasteMapWindow(next: TasteMapWindow): void {
  if (currentWindow === next) return;
  currentWindow = next;
  for (const listener of listeners) {
    listener();
  }
}

/** Subscribes to taste map time window changes and returns an unsubscribe callback. */
export function subscribeTasteMapWindow(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook returning the current taste map time window. */
export function useTasteMapWindowValue(): TasteMapWindow {
  return useSyncExternalStore(subscribeTasteMapWindow, getTasteMapWindow, getTasteMapWindow);
}
