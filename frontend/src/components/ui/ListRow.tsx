import type { ReactNode } from 'react';
import { useDensity } from './density';

export interface ListRowProps {
  readonly media?: ReactNode;
  readonly tag?: ReactNode;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  readonly meta?: ReactNode;
  readonly status?: ReactNode;
  readonly tools?: ReactNode;
  readonly children?: ReactNode;
  readonly as?: 'li' | 'div';
  readonly className?: string;
  /** Phones put the tag chips above the title, and a long title runs to two lines. */
  readonly wrapTitle?: boolean;
}

export function ListRow({
  media,
  tag,
  title,
  subtitle,
  meta,
  status,
  tools,
  children,
  as = 'li',
  className,
  wrapTitle = false,
}: ListRowProps) {
  const Root = as;
  const compact = useDensity() === 'compact';
  const spacing = compact ? 'gap-x-2 gap-y-1 p-2' : 'gap-x-3 gap-y-1.5 p-3';
  const hasMedia = Boolean(media);
  const gridCols = hasMedia ? 'grid-cols-[auto_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto]';
  const infoCol = hasMedia ? 'col-start-2' : 'col-start-1';
  const statusCol = hasMedia ? 'col-start-3' : 'col-start-2';
  const toolsCol = hasMedia
    ? 'col-span-2 col-start-2 sm:col-span-1 sm:col-start-3'
    : 'col-span-2 col-start-1 sm:col-span-1 sm:col-start-2';
  const childrenCol = hasMedia ? 'col-span-3 col-start-1' : 'col-span-2 col-start-1';
  return (
    <Root
      className={`grid ${gridCols} ${spacing} rounded-card border border-line-subtle bg-card hover:border-line${className ? ` ${className}` : ''}`}
    >
      {media ? <div className="col-start-1 row-span-2 row-start-1 self-start">{media}</div> : null}
      <div className={`${infoCol} row-start-1 min-w-0`}>
        <div
          className={
            wrapTitle
              ? 'flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2'
              : 'flex min-w-0 items-center gap-2'
          }
        >
          {tag ? <span className={wrapTitle ? 'max-w-full sm:shrink-0' : 'shrink-0'}>{tag}</span> : null}
          <div
            className={`min-w-0 text-sm font-semibold text-ink ${wrapTitle ? 'line-clamp-2 max-w-full break-words' : 'truncate'}`}
          >
            {title}
          </div>
        </div>
        {subtitle ? <div className="mt-0.5 truncate text-xs text-ink-secondary">{subtitle}</div> : null}
        {meta ? <div className="mt-0.5 text-tiny text-ink-muted">{meta}</div> : null}
      </div>
      {status ? <div className={`${statusCol} row-start-1 self-start justify-self-end`}>{status}</div> : null}
      {tools ? (
        <div className={`${toolsCol} row-start-2 justify-self-end sm:self-end`}>
          {tools}
        </div>
      ) : null}
      {children ? <div className={childrenCol}>{children}</div> : null}
    </Root>
  );
}
