import type { ComponentType } from 'react';
import { BookOpen, Disc3, Film, Inbox, Tv } from 'lucide-react';

export interface DomainPresentation {
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  /** App page a request of this domain opens from a recent-request card; defaults to `requests`. */
  readonly page?: string;
}

/** Resolves a label/icon for a domain, optionally refined by the item's media type. */
export type DomainPresenter = (mediaType: string | null) => DomainPresentation;

const presenters = new Map<string, DomainPresenter>();

export function registerDomainPresentation(domain: string, presenter: DomainPresenter): void {
  presenters.set(domain, presenter);
}

function titleCase(domain: string): string {
  const words = domain.replace(/[-_]+/g, ' ').trim();
  return words.length === 0 ? 'Request' : words.charAt(0).toUpperCase() + words.slice(1);
}

/** Label and placeholder icon for a domain; unknown domains get a generic fallback. */
export function domainPresentation(domain: string, mediaType: string | null = null): DomainPresentation {
  const presenter = presenters.get(domain);
  if (presenter) return presenter(mediaType);
  return { label: titleCase(domain), icon: Inbox };
}

registerDomainPresentation('media', (mediaType) =>
  mediaType === 'tv' ? { label: 'TV', icon: Tv } : { label: 'Movie', icon: Film },
);
registerDomainPresentation('music', () => ({ label: 'Music', icon: Disc3 }));
registerDomainPresentation('books', (mediaType) => ({
  label: mediaType === 'audiobook' ? 'Audiobook' : 'Book',
  icon: BookOpen,
  page: 'books',
}));
