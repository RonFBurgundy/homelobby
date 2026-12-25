import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { useInViewOnce } from '../../hooks';
import { useDensity } from './density';
import { ToolTray } from './ToolButton';

export type ArtCardAspect = 'poster' | 'square' | 'book';

export interface ArtCardProps {
  readonly aspect: ArtCardAspect;
  readonly imageUrl: string | null;
  readonly imageAlt: string;
  readonly placeholderIcon: ReactNode;
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly meta?: ReactNode;
  /** Secondary tag, top-left over the art (neutral chip). */
  readonly tag?: ReactNode;
  /** Exactly one StatusLed, top-right over the art. */
  readonly status?: ReactNode;
  /** ToolButtons, bottom-right over the art. */
  readonly tools?: ReactNode;
  readonly onOpen?: () => void;
  readonly openLabel?: string;
  /** When defined, sets aria-pressed on the open button (toggle cards). */
  readonly pressed?: boolean;
  /** Top-right action menu (an OverflowMenu); the status LED moves left to make room. */
  readonly menu?: ReactNode;
  /** Ref to the card's root element, e.g. for visibility tracking. */
  readonly cardRef?: Ref<HTMLDivElement>;
  /** True for cards in the first visible row so the browser prioritizes above-the-fold art. */
  readonly priority?: boolean;
  readonly className?: string;
}

const ASPECT_CLASSES: Record<ArtCardAspect, string> = {
  poster: 'aspect-[2/3]',
  square: 'aspect-square',
  book: 'aspect-[2/3]',
};

/**
 * UI kit art card: art with tag top-left, status top-right and tools bottom-right,
 * info below. The open action is a full-cover overlay button, so tools are never
 * nested inside another interactive element.
 */
export function ArtCard({
  aspect,
  imageUrl,
  imageAlt,
  placeholderIcon,
  title,
  subtitle,
  meta,
  tag,
  status,
  tools,
  onOpen,
  openLabel,
  pressed,
  menu,
  cardRef,
  priority = false,
  className = '',
}: ArtCardProps): JSX.Element {
  const compact = useDensity() === 'compact';
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [artRef, inView] = useInViewOnce<HTMLDivElement>({ disabled: priority });
  const showImage = imageUrl !== null && imageUrl !== '' && failedUrl !== imageUrl;
  const shouldLoad = priority || inView;

  return (
    <div
      ref={cardRef}
      className={`group relative snap-start flex flex-col overflow-hidden rounded-card border border-line-subtle bg-card transition-colors hover:border-amber/45 hover:bg-card-hover ${className}`}
    >
      <div ref={artRef} className={`relative w-full overflow-hidden bg-obsidian ${ASPECT_CLASSES[aspect]}`}>
        {showImage && shouldLoad ? (
          <img
            src={imageUrl}
            alt={imageAlt}
            loading={priority ? 'eager' : 'lazy'}
            fetchpriority={priority ? 'high' : undefined}
            decoding="async"
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-elevated text-ink-muted">
            {placeholderIcon}
          </div>
        )}
        {tag ? (
          <div
            data-art-zone="tag"
            className="pointer-events-none absolute left-1.5 top-1.5 z-20 flex max-w-[70%] flex-wrap items-center gap-1 [&>*]:min-w-0 [&>*]:max-w-full [&>*]:overflow-hidden [&>*]:text-ellipsis [&>*]:bg-obsidian/90 [&>*]:backdrop-blur-sm"
          >
            {tag}
          </div>
        ) : null}
        {status ? (
          <div
            data-art-zone="status"
            className={`pointer-events-none absolute right-1.5 top-1.5 z-20 flex items-center ${menu ? '!right-9' : ''}`}
          >
            {status}
          </div>
        ) : null}
        {menu ? (
          <div data-art-zone="menu" className="absolute -right-0.5 -top-0.5 z-30">
            {menu}
          </div>
        ) : null}
        {tools ? (
          <div data-art-zone="tools" className="absolute bottom-1.5 right-1.5 z-20">
            <ToolTray>{tools}</ToolTray>
          </div>
        ) : null}
      </div>

      <div className={`flex flex-1 flex-col gap-0.5 ${compact ? 'p-1.5' : 'p-2.5'}`}>
        <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-ink">{title}</h3>
        {subtitle ? (
          <div className="truncate text-micro text-ink-secondary">{subtitle}</div>
        ) : null}
        {meta ? <div className="text-micro text-ink-secondary">{meta}</div> : null}
      </div>

      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={openLabel ?? title}
          aria-pressed={pressed}
          className="absolute inset-0 z-10 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber"
        />
      ) : null}
    </div>
  );
}
