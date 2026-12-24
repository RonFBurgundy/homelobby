# Home Lobby — Architecture & Product Spec

Home Lobby is a self-hosted landing portal for your media server and companion services. It uses an **Obsidian & Matte Carbon + Amber** tactile hardware UI and strict least-privilege security discipline in a lightweight, single-container TypeScript stack.

## 1. Core Features

1. **Sign-in & Access Control**
   - Provider-neutral sign-in via a provider registry (`server/src/services/auth/`): Plex, Jellyfin, Jellyfin Quick Connect, Emby, and OIDC.
   - Providers use one of three kinds: `redirect` (Plex PIN OAuth, OIDC), `credentials` (Jellyfin and Emby username/password), or `code` (Jellyfin Quick Connect).
   - Generic auth endpoints in `server/src/routes/auth.ts` (`start`, `complete`, `credentials`, `callback`, plus `/api/auth/providers` and `/api/auth/me`) handle all providers uniformly.
   - Session creation runs after an optional TOTP authenticator step-up (`server/src/routes/totp.ts`, `server/src/security/`); providers that report their own second factor (such as OIDC with MFA) can skip Home Lobby's TOTP step when enabled by an admin.
   - Identity linking maps external accounts in `user_auth_identities` to a single `users` record with a stable `users.subject` (linking by verified email so one person keeps one account across providers).
   - First-admin bootstrap (`server/src/services/auth/adminBootstrap.ts`) promotes the first sign-in to `admin` when no admin exists and no configured provider can grant admin on its own.
   - Reverse-proxy forward-auth headers are also supported; see [Forward-auth gate](FORWARD_AUTH_GATE.md).
2. **Service Launchpad (Directory)**
   - Categorized launch cards for self-hosted services: Music (TrackSeerr / Plexamp / Navidrome), Requests (Seerr / Ombi), Books (Calibre-Web / Shelfmark), Audiobooks (Audiobookshelf / AudiobookRequest), Comics (Komga / Kavita), Movies & TV (Plex / Jellyfin), and custom links.
   - Each card shows a live status indicator LED (from the status probe engine), description, category, and outbound link.
   - Admin-configurable visibility per service (`all_users`, `admin_only`, or explicit user allowlist).
3. **Server Status Page**
   - Background HTTP health probe runner (with SSRF guard, configurable interval & timeout) checking each registered service's internal or external health URL.
   - Optional Uptime Kuma status-page / API integration for historical uptime percentages and incidents.
   - Latency sparklines / response time + last checked timestamp + incident/maintenance banner support.
4. **Per-User Stats (Tautulli)**
   - Connects server-side to Tautulli (`get_user_watch_time_stats`, `get_user_player_stats`, `get_history`, `get_recently_added`) mapped by the signed-in user's verified Plex user ID / email.
   - Regular users see only their own stats (plus optional anonymized server-wide totals); admins can view server-wide breakdown.
   - Jellyfin accounts are served by Jellystat v2 instead (`/History/Activity`, `/Stats/UserStats`), filtered to the signed-in user's Jellyfin id; both sit behind the `personalStats` registry.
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

## 4. Capabilities and adapters

Integrations declare capability registrations in `server/src/integrations/descriptors.ts` against the registries defined in `server/src/integrations/types.ts` (`CapabilityRegistries`) and wired in `server/src/integrations/registries.ts`:

- `mediaBackends`: Movie and TV request backends (one active at a time) — `seerr`, `ombi`.
- `requestSources`: Unified request list and status sources — `seerr`, `trackseerr`, `ombi`, `homelobby` (books).
- `issueProviders`: Media issue reporting and lookup providers — `seerr`, `trackseerr`, `homelobby` (books).
- `nativeQuotas`: Upstream-enforced request quota readers — `seerr`, `trackseerr`, `ombi`.
- `quotas`: Home Lobby-managed request quota definitions — `homelobby` (books).
- `notificationSources`: Event sources that emit user notifications — `seerr`, `ombi`, `homelobby` (books).
- `watchers`: Background pollers that watch for request fulfilment — `homelobby` (books).
- `availabilityCheckers`: Direct checks for whether a requested book or audiobook is already in a library — `calibre-web`, `audiobookshelf`.
- `availabilityListeners`: Listeners notified when a library item becomes available — `homelobby` (books).
- `libraryTitleSources`: Sources that populate the local library title index — `jellyfin`, `emby`, `calibre-web`, `audiobookshelf`.
- `mediaAvailability`: Libraries that report which movies and shows they hold — `jellyfin`, `emby`.
- `bookFulfilment`: Backends that fulfil book or audiobook requests — `audiobookrequest`.
- `comicSources`: Comic and manga library sources — `komga`, `kavita`.
- `musicLibrarySources`: Music library sources — `navidrome`.
- `collectionGaps`: Services that report missing volumes in library series — `shelfmark`.
- `onboarding`: Client setup templates shown to users — `plex`, `trackseerr`, `calibre-web`.
- `webhookAdapters`: Inbound webhook handlers for external services — `seerr`.
- `userStats`: Per-user watch and listen statistics providers — `trackseerr`, `tautulli`, `jellystat`.
- `personalStats`: Who serves a user's own Stats page and watch history, first configured source that handles the account wins — `jellystat` (Jellyfin accounts), `tautulli` (Plex accounts, and the default).
- `tasteSources`: User taste profile sources for recommendations — `tautulli`, `jellystat`.
- `candidateSources`: Recommendation candidate sources — `seerr`.
- `accountData`: Per-user account data and linking helpers — `seerr`, `trackseerr`.

See [Adding an integration](ADDING_AN_INTEGRATION.md) for how to register a new adapter.

## 5. Further reading

- [Configuration reference](CONFIGURATION.md): every environment variable.
- [Forward-auth gate](FORWARD_AUTH_GATE.md): reverse-proxy forward-auth header setup.
- [Adding an integration](ADDING_AN_INTEGRATION.md): how adapters register with the core.
- [Security](SECURITY.md): the security model in detail.
- [UI kit](UI_KIT.md): card, list, and control anatomy for the frontend.
