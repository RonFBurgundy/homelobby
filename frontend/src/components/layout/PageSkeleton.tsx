/**
 * Viewport-fit Suspense fallback for lazily loaded pages.
 * Mirrors PageFrame's pinned toolbar height (ViewToolbar h-8 + pb-2.5 border) and a
 * flex-1 content surface so the real page mounts without layout shift.
 */
export function PageSkeleton(): JSX.Element {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading page"
      data-page-skeleton=""
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <span className="sr-only">Loading page…</span>

      {/* Matches ViewToolbar height (h-8 controls + border-b pb-2.5) */}
      <div
        aria-hidden="true"
        className="flex shrink-0 items-center justify-between gap-2.5 border-b border-line-subtle pb-2.5"
      >
        <div className="flex items-center gap-1.5">
          <div className="h-8 w-24 animate-pulse rounded-ctl border border-line-subtle bg-surface" />
          <div className="h-8 w-20 animate-pulse rounded-ctl border border-line-subtle bg-surface" />
        </div>
        <div className="flex items-center gap-2">
          <div className="hidden h-8 w-44 animate-pulse rounded-ctl border border-line-subtle bg-surface sm:block" />
          <div className="h-8 w-8 animate-pulse rounded-ctl border border-line-subtle bg-surface" />
        </div>
      </div>

      {/* Matches PageFrame body content well */}
      <div aria-hidden="true" className="min-h-0 flex-1 overflow-hidden pt-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="h-36 animate-pulse rounded-card border border-line-subtle bg-card" />
          <div className="h-36 animate-pulse rounded-card border border-line-subtle bg-card" />
          <div className="hidden h-36 animate-pulse rounded-card border border-line-subtle bg-card lg:block" />
        </div>
      </div>
    </div>
  );
}
