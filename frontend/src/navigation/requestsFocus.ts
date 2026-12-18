/**
 * Generic deep link into the Requests tab: which request domain to show, which section of it,
 * and optionally one item inside that section. Integrations describe their own targets with
 * plain strings; the Requests view and each domain panel consume what they recognise.
 */
export interface RequestsFocus {
  /** Request domain tab, e.g. `music`. */
  readonly domain: string;
  /** Section inside the domain, e.g. `playlists`. */
  readonly section?: string;
  /** Item to open inside the section, e.g. a playlist id. */
  readonly itemId?: string;
}

let pending: RequestsFocus | null = null;

/** Records where the Requests tab should land next time it becomes active. */
export function setRequestsFocus(focus: RequestsFocus): void {
  pending = focus;
}

/** Reads the pending focus without clearing it. */
export function peekRequestsFocus(): RequestsFocus | null {
  return pending;
}

/** Takes the pending focus when it targets `domain`; leaves other domains' focus in place. */
export function consumeRequestsFocus(domain: string): RequestsFocus | null {
  if (pending === null || pending.domain !== domain) {
    return null;
  }
  const taken = pending;
  pending = null;
  return taken;
}
