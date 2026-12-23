import type {
  AdminBookRoutingResponse,
  BookRoutingKind,
  UpdateBookRoutingRequest,
} from '@homelobby/shared';

export interface BookRoutingDraft {
  readonly ebook: string;
  readonly audiobook: string;
  readonly fallback: boolean;
}

/** True when at least one format has two or more configured fulfilment backends to choose between. */
export function hasBookRoutingChoice(data: AdminBookRoutingResponse): boolean {
  return data.hasChoice && data.kinds.some((row) => row.backends.length >= 2);
}

export function draftFromBookRouting(data: AdminBookRoutingResponse): BookRoutingDraft {
  return {
    ebook: data.ebook,
    audiobook: data.audiobook,
    fallback: data.fallback,
  };
}

export function withKindChoice(
  draft: BookRoutingDraft,
  kind: BookRoutingKind,
  value: string,
): BookRoutingDraft {
  return kind === 'ebook' ? { ...draft, ebook: value } : { ...draft, audiobook: value };
}

export function isBookRoutingChanged(draft: BookRoutingDraft, base: BookRoutingDraft): boolean {
  return (
    draft.ebook !== base.ebook ||
    draft.audiobook !== base.audiobook ||
    draft.fallback !== base.fallback
  );
}

export function buildBookRoutingPatch(
  draft: BookRoutingDraft,
  base: BookRoutingDraft,
): UpdateBookRoutingRequest | null {
  const patch: { ebook?: string; audiobook?: string; fallback?: boolean } = {};
  if (draft.ebook !== base.ebook) patch.ebook = draft.ebook;
  if (draft.audiobook !== base.audiobook) patch.audiobook = draft.audiobook;
  if (draft.fallback !== base.fallback) patch.fallback = draft.fallback;
  if (patch.ebook === undefined && patch.audiobook === undefined && patch.fallback === undefined) {
    return null;
  }
  return patch;
}
