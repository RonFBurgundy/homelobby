# Integration Roadmap & Open-Source Backlog

Home Lobby is the lobby for your media server: the one app your users see. Integrations are built behind clean TypeScript provider adapters (`server/src/providers/`) so admins can mix and match ecosystems without exposing backend admin UIs.

---

## Already Supported

These integrations are implemented in Home Lobby today:

| Category | Service | Notes |
| --- | --- | --- |
| **Sign-in** | **Plex** | PIN OAuth + server membership verification |
| **Sign-in** | **Jellyfin** | Username and password checked against Jellyfin; Jellyfin administrators become admins |
| **Sign-in** | **Emby** | Local Emby username and password; Emby administrators become admins; no Quick Connect |
| **Sign-in** | **OpenID Connect** | Authentik, Authelia, Keycloak, Pocket ID. PKCE, groups claim, allowed and admin groups, provider-reported second factor |
| **Sign-in** | **Authenticator app codes** | TOTP, recovery codes, admin reset, optional requirement for admins |
| **Forward-auth** | **`/api/auth/verify`** | Gate for standalone apps; `Remote-User`, `Remote-Subject`, `Remote-Email` (verified only), per-service allowlists, admin authenticator policy |
| **Movies & TV Requests** | **Seerr / Overseerr / Jellyseerr** | Unified v1 API adapter with per-user attribution and quotas |
| **Movies & TV Requests** | **Ombi** | Requests made as the Ombi user linked by media-server account id |
| **Library availability** | **Jellyfin** | "In library" on movies, TV and music, matched by TMDB or MusicBrainz id |
| **Library availability** | **Emby** | Same as Jellyfin: "In library" on movies, TV and music, matched by TMDB or MusicBrainz id |
| **Music Requests** | **TrackSeerr** | Discovery, requests, playlists, concerts, HMAC-SHA256 Gateway Assertions |
| **Books & Audio Requests** | **Shelfmark** | Metadata search & eBook/Audiobook request forwarding (+ Hardcover / Open Library discovery) |
| **Audiobook Requests** | **AudioBookRequest** | Audiobook requests under one service key, requester kept in Home Lobby |
| **eBook Library & Delivery** | **Calibre-Web / CWA** | OPDS browsing, cover/download proxy, and direct SMTP **Send to Kindle / Kobo** |
| **Audiobook Library** | **Audiobookshelf (ABS)** | Read-only LAN proxy for browse, discover, availability badges, and authenticated downloads |
| **Podcasts** | **Audiobookshelf podcasts** | Browse shows and download episodes through Home Lobby (no RSS feeds by design) |
| **Comics** | **Komga, Kavita** | Comics page, per-book downloads, `comic` library format |
| **Music Library** | **Navidrome / OpenSubsonic** | Music Library page and "In Library" badges, browse only |
| **Notifications** | **Apprise** | Delivery channel using tags from the admin's config key |
| **Watch Stats** | **Tautulli, Jellystat** | Per-user watch stats scoped strictly to the signed-in user: Tautulli for Plex accounts, Jellystat v2 for Jellyfin accounts |
| **Status & Launchpad** | **Uptime Kuma + Service Launchpad** | Built-in SSRF-guarded health probes, Uptime Kuma status pages and incident banners, visibility-scoped app cards, native-app links, announcements |
| **Discover** | **Recommendations and library formats** | Personal recommendations row and a unified formats panel per title |
| **Issues** | **Every request backend + Home Lobby + Plex** | One Issues page with real titles, covers and episodes; Seerr, Ombi and TrackSeerr issues, Home Lobby's own book and music reports, and Plex "Report an issue" reports synced from plex.tv |
| **Watchlist** | **Home Lobby + Plex** | Home Lobby-owned watchlist; Plex users see and edit their real Plex watchlist |

---

## Open-Source Integration Backlog

### 1. Authentication & Identity

Shipped: the sign-in provider registry (Plex, Jellyfin with Quick Connect, Emby, generic OpenID Connect), verified-email account linking with unique usernames, authenticator app codes with recovery codes and an admin requirement, forward-auth that follows the same rules, and service allowlists by sign-in identity. Details are in [Setting up integrations](INTEGRATIONS_SETUP.md#plex).

Also shipped: Jellyfin Quick Connect (sign in with a code from another signed-in Jellyfin app) and first-admin setup for installs with no Plex, Jellyfin, Emby, or identity-provider admin.

### 2. Request Backends (Movies, TV, Music, Books)

Home Lobby routes user requests through dedicated, multi-user request managers — never directly to `*arr` apps.

- **AudioBookRequest (Supported):**
  - Fulfils audiobook requests through one service API key. Home Lobby records who asked in its own request record (and writes it to ABR's request note when the key is an admin key), enforces its own per-user quotas, and tells the requester when ABR marks the request fulfilled.
- **Ombi (Supported):**
  - Movies and TV request backend for homelabs not running Seerr. Requests are made as the Ombi user imported from the same Plex or Jellyfin account (service key plus `UserName`, linked by account id, never by name), and browse, My Requests, cancel, availability notifications, recent feed and Ombi's own limits all work through the same registries as Seerr. With both configured, Seerr stays active unless `OMBI_PREFERRED=true`. Music, 4K and issue threads are not wired.
- **ReadMeABook (Watch / Community Candidate):**
  - Emerging book/audiobook request frontend; candidate for a community adapter once its public REST API stabilizes.

### 3. Library Browsing & Direct File Delivery (Books, Audiobooks, Comics, Music)

Read-only, non-admin adapters so off-site users can browse libraries and grab files for e-readers and offline players without exposing backend UIs.

- **Kavita & Komga — First-Class REST Adapters (Medium Priority):**
  - Komga is done (Supported): the `comics` feature, a Comics page, per-book downloads and a `comic` library format, behind a generic comics source registry (`comicSources`). Kavita is done (Supported) as the second source on that registry (0.9.x Auth Key, series browsing, per-book downloads); collections and reading lists are not browsed yet.
  - Basic OPDS already works via the Calibre-Web provider.
- **Missing series volumes (Done, Supported):** a "Missing" tab on Books and Audiobooks lists volumes of owned series that the library lacks, behind a generic collection gap registry (`collectionGaps`) with Shelfmark 1.9 as the first source. Requests reuse Home Lobby's own request path. The Shelfmark card also shows the Hardcover sync scheduler's health.
- **Booklore (Medium Priority):**
  - The Komga adapter can point at Booklore's `/komga` API once Booklore accepts an API key there (it documents Basic auth only).
  - Modern Calibre-Web alternative with a clean REST API, OPDS, and e-reader delivery support.
- **Audiobookshelf Enhancements (Low/Medium Priority):**
  - Podcast browsing and per-episode downloads through Home Lobby are supported (`podcasts` feature, generic podcast source registry with Audiobookshelf as the first source).
  - RSS feeds are intentionally not exposed: Audiobookshelf serves feeds unauthenticated from its own origin, which would require making Audiobookshelf internet-facing. Home Lobby stays the only public service, so episodes are downloaded through Home Lobby instead.
- **Navidrome / OpenSubsonic (Supported):**
  - A Music Library page (recently added, albums A-Z, artists A-Z, search, album track lists), and "In Library" badges on music discovery, behind the `music_library` feature and a generic music library source registry (`musicLibrarySources`) with Navidrome as the first source. Browse only: no streaming.

### 4. Stats & Quality of Life

- **Jellystat (Supported, v2):**
  - The Tautulli equivalent for Jellyfin: the Stats page, watch history, Discover footer and the "Because you watched" row for Jellyfin accounts, through a generic personal stats source registry (`personalStats`) with Tautulli and Jellystat as the two adapters. Built against Jellystat v2 (`JellyStat/Jellystat`, API core `JellyStat-API-Core`); the abandoned v1 is not supported.
- **Streamystats (Not planned):**
  - Its public API has no stats endpoints and authenticates with each user's own Jellyfin token, which Home Lobby does not hold. Revisit if upstream ships a documented stats API and a service key.
- **Mobile Deep Links on Launchpad Cards (Supported):**
  - Native app URI schemes (`plex:`, `plexamp:`, `jellyfin:`, and others) and app-store links on launchpad cards, up to four per card, without exposing LAN URLs.
- **Server Announcements & Maintenance Banners (Supported):**
  - Admin-posted announcement banners on Discover, plus Uptime Kuma incident and maintenance banners.
- **Apprise (Supported):**
  - Another delivery channel next to email and personal webhooks, driven by the same per-source toggles. Targets live in a stored config on an Apprise server the admin runs; Home Lobby only calls `POST /notify/{key}` with a tag it chose from the admin's list (`APPRISE_TAGS`, plus `APPRISE_ADMIN_TAGS` for administrators only). Users pick tags, never addresses, so there is no user-supplied Apprise URL and no SSRF path to the LAN. Home Lobby never sends the stateless `urls` field or attachments.

---

## Explicit Non-Goals & Rejected Services

Home Lobby is a **user-facing portal**, not an admin dashboard. The following categories and specific tools are intentionally **out of scope**:

| Service / Category | Reason for Rejection |
| --- | --- |
| **`*arr` Stack (Sonarr, Radarr, Lidarr, Readarr, Prowlarr, Bazarr)** | Admin-only automation tools. Giving a public-facing user lobby direct `*arr` API keys exposes indexers, root folders, and destructive media controls. Use a request manager (Seerr, TrackSeerr, Shelfmark) in between. |
| **Chaptarr** | Fork/replacement of Readarr (an `*arr` admin app). Rejected under the same no-`*arr` security boundary. |
| **Lidify** | Single-user discovery tool that adds artists directly to Lidarr without multi-user request governance, quotas, or attribution. Conflicts with Home Lobby's user-facing model (use TrackSeerr instead). |
| **Requestrr** | A chat bot frontend (Discord/Telegram) that forwards to Seerr/Ombi/`*arr`, not a request backend with a user-facing REST API. It is a peer frontend to Home Lobby, not an upstream provider. |
| **Download Clients (qBittorrent, SABnzbd, NZBGet, Transmission)** | Purely admin infrastructure; never appropriate in a shared user lobby. |
| **Host / Container Admin (Docker socket, Portainer, Unraid/Proxmox)** | Violates Home Lobby's single hardened non-root container boundary. |
| **Per-user Audiobookshelf / Calibre-Web accounts** | Home Lobby reaches each library through one dedicated read-only account with download access (see [Setting up integrations](INTEGRATIONS_SETUP.md)). We do not provision per-user accounts or store per-user tokens for these services: that would mean Home Lobby holding a credential for every user, and the features that need them (below) only work if the library itself is reachable from users' devices. Only Home Lobby is internet-facing. |
| **Features that need those per-user accounts** | Audiobookshelf listening progress / continue listening / in-portal playback / personalised shelves / bookmarks / finished stats; Calibre-Web per-user shelves, read/unread and online reader. Not planned. Users download files and use their own player or e-reader app. |
| **Calibre-Web Kobo sync** | Requires a per-user Calibre-Web account and exposing Calibre-Web's `/kobo/*` endpoints to the internet past any auth gate. Not planned; use e-reader email delivery (Kindle, Kobo Stack) or USB from Home Lobby's Guides tab. |

---

## Want to Contribute an Adapter?

See [Contributing](../CONTRIBUTING.md#contributing-an-integration) for the provider contract, SSRF/CSRF security checklist, and test requirements, and [Adding an integration](ADDING_AN_INTEGRATION.md) for registration.
