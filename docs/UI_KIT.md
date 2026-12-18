# Home Lobby UI Kit — card, list and control anatomy

The contract every view and every bolt-on integration builds against. If a view needs something this kit lacks, add it to the kit; never hand-roll it in a view.
This file defines **placement and components**; the palette is under [Theme tokens](#theme-tokens-colours).

## The one rule: four zones, always in the same place

| Zone | Holds | Where |
|---|---|---|
| **Media** | cover, poster, avatar, or a domain icon fallback | left (rows) / top (art cards) |
| **Info** | title, subtitle, meta lines (dates, counts, requester) | left-aligned, beside or below media |
| **Status** | exactly one `StatusChip` (Pending, Available, Online…) | **top-right**, always |
| **Tools** | the item's actions (Report issue, Cancel, Request, Expand…) | **bottom-right**, always |

- Status and tools never share a line, so a chip can never collide with a button.
- On phones a row's tools drop to their own line under the info, still right-aligned. The chip stays top-right.
- Secondary tags (domain "Movie", format "EPUB") are not status: they go in the info zone as a `neutral` chip before the title, or top-left on art cards.
- The whole card may be clickable (opens detail). Tools are separate buttons, never nested inside another interactive element.

## Components (`frontend/src/components/ui/`)

| Component | Use for |
|---|---|
| `StatusChip` | Every status badge. Props: `tone` (`success` `attention` `error` `info` `neutral` `off`), `label`, optional `icon`. No ad-hoc badge class maps in views. |
| `ListRow` | Every list item: requests, issues, services, devices, admin lists. Slots: `media`, `title`, `subtitle`, `meta`, `tag`, `status`, `tools`, `children` (expandable detail), `onOpen`. |
| `ToolButton` | Every tool-zone action: icon plus short label (label hidden below `sm`, kept as `aria-label`). Variants: `default`, `danger`, `accent`. Supports `busy`. |
| `ToolTray` | Lays out `ToolButton`s, right-aligned, wraps cleanly. |
| `ArtCard` | Poster/cover/album/audiobook grid and rail cards: art with status top-right and an optional tag top-left, tools bottom-right over the art, info below. `aspect`: `poster` (2:3), `square`, `book` (2:3). |
| `HorizontalRail` / `FeedRowFrame` | Every sideways rail (native touch scrolling, mouse-only snap). |
| `ViewToolbar` | Every view's top toolbar (segments, search, refresh). |
| `PageFrame` | Every view's outer shell (single scroll region). |

## Status tone mapping (shared, `ui/statusTones.ts`)

| Tone | Meaning | Examples |
|---|---|---|
| `success` | done or healthy | Available, Online, Approved, Resolved |
| `info` | in progress | Processing, Downloading, Checking |
| `attention` | waiting on someone | Pending, Partially available, Needs action |
| `error` | failed or refused | Declined, Failed, Down |
| `neutral` | metadata | domain or format tags |
| `off` | disabled or hidden | Disabled, Hidden |

## Density

Users pick **Comfortable** or **Compact** in Account. Components read density from context, never from props, so no view needs edits when density changes. Compact tightens grids (more columns, smaller gaps) and vertical rhythm (row padding, rail spacing), with an extra step on phones. Hit targets stay ≥40px.

## Adding an integration

1. Map the service's statuses to tones in `statusTones.ts`.
2. Render items with `ArtCard` (grids and rails) or `ListRow` (lists), passing a `StatusChip` and `ToolButton`s.
3. Use `ViewToolbar`, `HorizontalRail` and `PageFrame` for the page. No custom card markup.

## Theme tokens (colours)

No view, component or stylesheet may contain a hex or `rgb(<number>...)` literal; a vitest guard (`frontend/src/theme/__tests__/theme-tokens.test.ts`) fails on any. Every colour is a theme token defined in `frontend/src/index.css` `:root` as an RGB channel triple (`--c-*`), exposed as named CSS vars and as Tailwind colours that support alpha (`bg-amber/20`). Defaults are the Obsidian & Amber palette; a theme only has to override the `--c-*` triples.

| Channel token | Default | CSS var | Tailwind utility |
|---|---|---|---|
| `--c-canvas` | `10 10 10` | `--bg-canvas` | `obsidian` (`bg-obsidian`) |
| `--c-surface` | `18 18 18` | `--bg-surface` | `surface` |
| `--c-elevated` | `24 24 24` | `--bg-surface-elevated` | `elevated` |
| `--c-card` | `20 20 20` | `--bg-card` | `card` |
| `--c-card-hover` | `28 28 28` | `--bg-card-hover` | `card-hover` |
| `--c-border-subtle` | `34 34 34` | `--border-subtle` | `line-subtle` (`border-`, `divide-`, `bg-`) |
| `--c-border-default` | `42 42 42` | `--border-default` | `line` |
| `--c-text-primary` | `255 255 255` | `--text-primary` | `ink` |
| `--c-text-secondary` | `163 163 163` | `--text-secondary` | `ink-secondary` |
| `--c-text-muted` | `102 102 102` | `--text-muted` | `ink-muted` |
| `--c-accent` | `229 160 13` | `--accent` (alias `--accent-amber`), `--accent-amber-glow`, `--border-hover` | `amber` (name kept for the accent) |
| `--c-success` / `--c-error` / `--c-info` | `34 197 94` / `239 68 68` / `96 165 250` | `--status-*` | `status-success` / `status-error` / `status-info` |

`--c-black` and `--c-white` are fixed overlay channels for shadows and highlights (`rgb(var(--c-black) / 0.8)`), not themeable. LED glows are Tailwind shadows: `shadow-led-amber`, `-success`, `-error`, `-info`, `-success-dim`, `-amber-soft`. A separate document (the Plex popup) cannot see the stylesheet, so it reads resolved values with `getComputedStyle(document.documentElement)`. Static PWA `theme-color` stays hard-coded until runtime theming lands.
