/** Empty state of a list filtered by the search bar. */
export function NoMatches({ onClear }: { readonly onClear: () => void }): JSX.Element {
  return (
    <div className="rounded-card border border-line-subtle bg-card p-6 text-center">
      <p className="text-sm font-medium text-ink">No matches</p>
      <button type="button" onClick={onClear} className="tape-deck-btn mt-4 px-3 py-1.5 text-xs text-ink">
        Clear
      </button>
    </div>
  );
}
