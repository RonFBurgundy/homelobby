# Home Lobby — Architecture & Product Spec

Home Lobby is a self-hosted, Plex-authenticated landing portal for your media server and companion services. It uses an **Obsidian & Matte Carbon + Amber** tactile hardware UI and strict least-privilege security discipline in a lightweight, single-container TypeScript stack.

## 1. Core Features

1. **Plex Auth & Access Control**
   - Sign in with Plex (OAuth PIN flow via `plex.tv/api/v2/pins`).
   - Membership verified against the configured Plex server's shared user list; server owner automatically gets `admin` role.
   - Non-members are rejected cleanly (`403`).
2. **Service Launchpad (Directory)**
   - Categorized launch cards for self-hosted services: Music (TrackSeerr / Plexamp), Requests (Seerr / Overseerr / Jellyseerr), Books, Audiobooks (Audiobookshelf), Movies & TV (Plex), and custom links.
   - Each card shows live status indicator LED (from the status probe engine), description, category, and outbound link.
   - Admin-configurable visibility per service (`all_users`, `admin_only`, or explicit Plex user allowlist).
3. **Server Status Page**
   - Background HTTP health probe runner (with SSRF guard, configurable interval & timeout) checking each registered service's internal or external health URL.
   - Optional Uptime Kuma status-page / API integration for historical uptime percentages and incidents.
   - Latency sparklines / response time + last checked timestamp + incident/maintenance banner support.
4. **Per-User Stats (Tautulli)**
   - Connects server-side to Tautulli (`get_user_watch_time_stats`, `get_user_player_stats`, `get_history`, `get_recently_added`) mapped by the signed-in user's verified Plex user ID / email.
   - Regular users see only their own stats (plus optional anonymized server-wide totals); admins can view server-wide breakdown.
5. **Server Upgrades & Donations**
   - Admin-managed hardware / storage / server upgrade goals (title, target amount, current funded amount, status: `planned` | `funding` | `ordered` | `installed`, description, priority).
   - Configured external donation links (Ko-fi, Buy Me a Coffee, Stripe Payment Link, Venmo, CashApp, etc.) rendered as clear outbound cards.
   - Optional "Recent Upgrades" changelog so users see where support goes.

## 2. Architecture & Monorepo Layout

```text
homelobby/
├── shared/                  # @homelobby/shared — Zod schemas & canonical TS types
│   └── src/
├── server/                  # @homelobby/server — Fastify API, SQLite, background probes
│   └── src/
│       ├── config.ts        # Validated env config
│       ├── db/              # better-sqlite3 connection + SQL migrations
│       ├── security/        # SSRF validator, session signing, CSRF, redaction
│       ├── routes/          # Fastify route plugins (/api/health, /api/auth, ...)
│       ├── providers/       # Adapters for external services (Seerr, Shelfmark, ...)
│       ├── integrations/    # Descriptors that register adapters with the core
│       └── services/        # Capability registries, health probe worker, request watcher
├── frontend/                # @homelobby/frontend — React 18 + Vite + Tailwind SPA
│   └── src/
│       ├── components/      # ui/, layout/, views/
│       ├── hooks/           # Custom data & state hooks
│       └── services/        # Typed fetch client
├── docs/                    # Documentation
├── Dockerfile               # Multi-stage node:20-slim, non-root uid 1000
└── docker-compose.yml       # Single hardened container behind reverse proxy
```

## 3. Security Model (Single Hardened Container)

Because Home Lobby does not touch media files, download clients, or host administration, a single hardened container (exposed directly via Cloudflare Tunnel or behind a reverse proxy) is the right security boundary:
- Non-root `node:20-slim` container (uid 1000), no Docker socket, no shell execution.
- Signed `HttpOnly` / `SameSite=Lax` session cookies backed by SQLite sessions (instant revocation).
- Strict SSRF guard on all admin-configured outbound URLs.
- All secrets (`SESSION_SECRET`, `PLEX_SERVER_TOKEN`, `TAUTULLI_API_KEY`, and the other integration keys) stay server-side and are redacted from logs.

## 4. Further reading

- [Configuration reference](CONFIGURATION.md): every environment variable.
- [Adding an integration](ADDING_AN_INTEGRATION.md): how adapters register with the core.
- [Security](SECURITY.md): the security model in detail.
- [UI kit](UI_KIT.md): card, list, and control anatomy for the frontend.
