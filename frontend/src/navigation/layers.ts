/**
 * History layers: every open modal/menu/popover owns one same-URL history entry so
 * the browser/OS Back action dismisses the top-most layer before anything else.
 *
 * Each layer entry stores the cumulative list of layer ids beneath and including it
 * (`state.layers`). After any popstate, layers whose id is no longer in the landing
 * entry's list have been popped by the user and are closed (top first).
 */

export type HistoryKind = 'home' | 'page' | 'sub' | 'layer';

export interface HistoryEntryState {
  readonly hl: HistoryKind;
  readonly layers?: ReadonlyArray<number>;
  /** Stacked in-page entries above the first page entry, so Home can pop all of them. */
  readonly depth?: number;
  /** Hash of the entry directly below, when this one was stacked on it. */
  readonly from?: string;
}

export interface HistoryLayer {
  readonly id: number;
  onClose: () => void;
  released: boolean;
  /** Its history entry waits for an in-flight release traversal to land. */
  pending?: boolean;
}

const KINDS: ReadonlyArray<string> = ['home', 'page', 'sub', 'layer'];

export function readEntryState(state: unknown): HistoryEntryState | null {
  if (typeof state !== 'object' || state === null) return null;
  const record = state as Record<string, unknown>;
  const hl = record['hl'];
  if (typeof hl !== 'string' || !KINDS.includes(hl)) return null;
  const rawLayers = record['layers'];
  const layers = Array.isArray(rawLayers)
    ? rawLayers.filter((value): value is number => typeof value === 'number')
    : undefined;
  const depth = record['depth'];
  const from = record['from'];
  return {
    hl: hl as HistoryKind,
    ...(layers ? { layers } : {}),
    ...(typeof depth === 'number' && depth > 0 ? { depth } : {}),
    ...(typeof from === 'string' ? { from } : {}),
  };
}

const stack: HistoryLayer[] = [];
const afterPopListeners = new Set<() => void>();
let nextId = 1;
let listening = false;
let unwinding = false;
/** A release's `history.back()` has been asked for and its popstate has not arrived. */
let releasing = false;

function handlePopState(): void {
  unwinding = false;
  releasing = false;
  const alive = new Set(readEntryState(window.history.state)?.layers ?? []);
  const popped: HistoryLayer[] = [];
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const layer = stack[i];
    if (layer && !layer.pending && !alive.has(layer.id)) {
      stack.splice(i, 1);
      popped.push(layer);
    }
  }
  for (const layer of popped) {
    if (!layer.released) {
      layer.onClose();
    }
  }
  stack.forEach((layer, index) => {
    if (!layer.pending) return;
    layer.pending = false;
    pushEntry(stack.slice(0, index + 1));
  });
  for (const listener of [...afterPopListeners]) {
    listener();
  }
}

function ensureListener(): void {
  if (listening) return;
  window.addEventListener('popstate', handlePopState);
  listening = true;
}

/** Registers a callback that runs after layers have processed each popstate. */
export function onAfterPop(listener: () => void): () => void {
  ensureListener();
  afterPopListeners.add(listener);
  return () => {
    afterPopListeners.delete(listener);
  };
}

export function layerDepth(): number {
  return stack.length;
}

/** True while a closed layer's entry is still being popped; history must not change until then. */
export function isReleasing(): boolean {
  return releasing;
}

function pushEntry(layers: ReadonlyArray<HistoryLayer>): void {
  const state: HistoryEntryState = { hl: 'layer', layers: layers.map((entry) => entry.id) };
  window.history.pushState(state, '', window.location.href);
}

/** Marks that the caller is about to pop `layerDepth()` entries in a single traversal. */
export function beginUnwind(): number {
  unwinding = stack.length > 0;
  return stack.length;
}

export function pushLayer(onClose: () => void): HistoryLayer {
  ensureListener();
  const top = stack[stack.length - 1];
  if (top?.released) {
    // A layer released in this same tick (React StrictMode remount, or one modal
    // swapping for another) hands its still-current entry to the new owner.
    top.released = false;
    top.onClose = onClose;
    return top;
  }
  const layer: HistoryLayer = { id: nextId, onClose, released: false };
  nextId += 1;
  stack.push(layer);
  if (releasing) {
    layer.pending = true;
  } else {
    pushEntry(stack);
  }
  return layer;
}

function finalizeRelease(layer: HistoryLayer): void {
  if (!layer.released) return;
  const index = stack.indexOf(layer);
  if (index < 0) return;
  const wasTop = index === stack.length - 1;
  stack.splice(index, 1);
  if (unwinding || !wasTop) return;
  const layers = readEntryState(window.history.state)?.layers;
  if (layers && layers[layers.length - 1] === layer.id) {
    releasing = true;
    window.history.back();
  }
}

/** Called when the UI closed the layer itself: drops its history entry exactly once. */
export function releaseLayer(layer: HistoryLayer): void {
  if (layer.released || !stack.includes(layer)) return;
  layer.released = true;
  queueMicrotask(() => finalizeRelease(layer));
}

/** Test helper: forget all layers and detach the popstate listener. */
export function resetLayersForTests(): void {
  stack.length = 0;
  if (listening) {
    window.removeEventListener('popstate', handlePopState);
  }
  listening = false;
  unwinding = false;
  releasing = false;
  nextId = 1;
}
