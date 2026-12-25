import { AMBER, HOT, WHITE } from './tasteMapRender';

/** Colour key for the taste map. Sits in the Discover footer slot while Map mode is on. */
export function TasteMapLegend(): JSX.Element {
  return (
    <footer
      aria-label="Map legend"
      className="shrink-0 border-t border-line px-1 py-2 font-mono"
    >
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro uppercase tracking-wider text-[var(--text-muted)]">
        <span>Legend</span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${AMBER})` }} />
          your music
        </span>
        <span className="inline-flex items-center gap-1">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: `rgb(${HOT})`, boxShadow: `0 0 4px rgb(${HOT})` }}
          />
          liked
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${WHITE})` }} />
          to discover
        </span>
      </p>
    </footer>
  );
}
