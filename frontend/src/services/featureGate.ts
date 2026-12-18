/** Code the server sends with a 403 when an admin has switched the requested feature off. */
export const FEATURE_DISABLED_CODE = 'feature_disabled';
export const FEATURE_DISABLED_MESSAGE = 'This feature is turned off';

/** Shortest gap between two "something was switched off" notifications. */
export const FEATURE_REFRESH_THROTTLE_MS = 5_000;

type Listener = () => void;

const listeners = new Set<Listener>();
let lastNotifiedAt = Number.NEGATIVE_INFINITY;

/** Subscribe to "a request was refused because its feature is off". Returns the unsubscribe. */
export function onFeatureDisabled(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells subscribers once per throttle window; extra refusals inside the window are dropped. */
export function notifyFeatureDisabled(now: number = Date.now()): boolean {
  if (now - lastNotifiedAt < FEATURE_REFRESH_THROTTLE_MS) {
    return false;
  }
  lastNotifiedAt = now;
  listeners.forEach((listener) => listener());
  return true;
}

/** Test hook: forget the throttle window and every subscriber. */
export function resetFeatureGate(): void {
  listeners.clear();
  lastNotifiedAt = Number.NEGATIVE_INFINITY;
}

export function isFeatureDisabledBody(status: number, body: unknown): boolean {
  return (
    status === 403 &&
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    body.code === FEATURE_DISABLED_CODE
  );
}

/**
 * True when the failed response is a switched-off feature. Reads a clone, so the caller can
 * still read the body for its own message. Also asks the app to refresh its feature list.
 */
export async function detectFeatureDisabled(response: Response): Promise<boolean> {
  if (response.status !== 403 || typeof response.clone !== 'function') {
    return false;
  }
  let body: unknown = null;
  try {
    body = await response.clone().json();
  } catch {
    // Not JSON, so it cannot be the feature_disabled refusal.
    return false;
  }
  if (!isFeatureDisabledBody(response.status, body)) {
    return false;
  }
  notifyFeatureDisabled();
  return true;
}
