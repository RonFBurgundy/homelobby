import type { MutableRefObject, ReactNode } from 'react';

export interface PageFrameProps {
  /** Always-pinned chrome above the body (tab strips). Never scrolls. */
  nav?: ReactNode;
  /** Pinned toolbar row below `nav` (search, filters, primary actions). */
  actions?: ReactNode;
  /** Page content; this is the single scroll region of the page column when `scroll` is true. */
  children: ReactNode;
  /** Extra classes for the frame root. */
  className?: string;
  /** Extra classes for the body container. */
  bodyClassName?: string;
  /** Optional ref to the body element. */
  bodyRef?: MutableRefObject<HTMLDivElement | null>;
  /** Accessible name for the body region. */
  ariaLabel?: string;
  /**
   * Default true: the body scrolls its own content. Pass false when a child owns the scroller;
   * the body then clips and lays its children out as a flex column that fills it.
   */
  scroll?: boolean;
}

/**
 * Viewport-fit page column: `nav` and `actions` stay pinned while the body takes the remaining
 * height and owns the single scroll region when `scroll` is enabled.
 */
export function PageFrame({
  nav,
  actions,
  children,
  className = '',
  bodyClassName = '',
  bodyRef,
  ariaLabel,
  scroll = true,
}: PageFrameProps): JSX.Element {
  const hasNav = nav !== undefined && nav !== null && nav !== false;
  const hasActions = actions !== undefined && actions !== null && actions !== false;

  return (
    <div
      data-page-frame=""
      className={`mx-auto flex min-h-0 min-w-0 w-full max-w-7xl flex-1 flex-col px-3 sm:px-6 ${className}`}
    >
      {hasNav && <div className="shrink-0 pb-2">{nav}</div>}
      {hasActions && <div className="shrink-0 pb-2">{actions}</div>}
      <div
        ref={bodyRef}
        data-page-body=""
        aria-label={ariaLabel}
        className={`min-h-0 flex-1 ${
          scroll
            ? 'overflow-y-auto overscroll-y-contain pb-safe'
            : 'flex flex-col overflow-hidden'
        } ${bodyClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
