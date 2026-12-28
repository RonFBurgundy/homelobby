import { readPalette } from './tasteMapRender';
import { useTasteMapWindowValue } from './tasteMapWindowStore';

/** Colour key for the taste map. Sits in the Discover footer slot while Map mode is on. */
export function TasteMapLegend(): JSX.Element {
  const palette = readPalette();
  const window = useTasteMapWindowValue();
  const showDiscover = window === '30d' || window === '365d';
  return (
    <footer
      aria-label="Map legend"
      className="shrink-0 border-t border-line px-1 py-2 font-mono"
    >
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro uppercase tracking-wider text-ink-muted">
        <span>Legend</span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${palette.amber})` }} />
          your music
        </span>
        <span className="inline-flex items-center gap-1">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: `rgb(${palette.hot})`, boxShadow: `0 0 4px rgb(${palette.hot})` }}
          />
          liked
        </span>
        {showDiscover && (
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${palette.white})` }} />
            to discover
          </span>
        )}
      </p>
    </footer>
  );
}
