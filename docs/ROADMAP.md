# Integration Roadmap & Open-Source Backlog

Home Lobby is the lobby for your media server: the one app your users see. Integrations are built behind clean TypeScript provider adapters (`server/src/providers/`) so admins can mix and match ecosystems without exposing backend admin UIs.

---

## Already Supported

These integrations are implemented in Home Lobby today:

| Category | Service | Notes |
| --- | --- | --- |
| **Auth** | **Plex** | PIN OAuth + server membership verification + forward-auth gate (`/api/auth/verify`) |
| **Movies & TV Requests** | **Seerr / Overseerr / Jellyseerr** | Unified v1 API adapter with per-user attribution and quotas |
| **Music Requests** | **TrackSeerr** | Discovery, requests, playlists, concerts, HMAC-SHA256 Gateway Assertions |
| **Books & Audio Requests** | **Shelfmark** | Metadata search & eBook/Audiobook request forwarding (+ Hardcover / Open Library discovery) |
| **eBook Library & Delivery** | **Calibre-Web / CWA** | OPDS browsing, cover/download proxy, and direct SMTP **Send to Kindle / Kobo** |
| **Audiobook Library** | **Audiobookshelf (ABS)** | Read-only LAN proxy for browse, discover, availability badges, and authenticated downloads |
| **Watch Stats** | **Tautulli** | Per-user watch stats scoped strictly to the signed-in user |
| **Status & Launchpad** | **Uptime Kuma + Service Launchpad** | Built-in SSRF-guarded health probes, Uptime Kuma status pages, and visibility-scoped app cards |

---

## Open-Source Integration Backlog

### 1. Authentication & Identity (Highest Priority)

Sign-in is Plex-only today. These land before the first tagged release, in this order:

1. **Sign-in providers.** One shared provider interface, with Plex as the first provider and a Plex ID no longer required on every account. The admin chooses which sign-in methods are enabled, and each person keeps one account. A new sign-in joins an existing account only when the provider reports the email as verified and exactly one account has that address (the same behavior as Audiobookshelf and Immich, with an admin toggle to turn it off). An unverified email never links accounts, and the admin decides per provider whether unknown users get a new account.
2. **Generic OIDC (Authentik, Authelia, Keycloak, Pocket ID).** One standards-compliant OpenID Connect adapter instead of vendor-specific code, with an admin group claim.
3. **Jellyfin.** Sign-in through the Jellyfin API with admin detection, and request matching for Jellyfin users in Seerr. Emby is a candidate to follow.
4. **Authenticator app codes (TOTP).** Recovery codes, and an option to require a code for admins. OIDC providers can already enforce their own second factor.

Jellyfin library availability (movies, TV, and music) is in: Home Lobby pages the library into its index, and titles Seerr reports as unknown show as in library when the TMDB id matches. Emby availability is still to do.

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
  - Komga is done: the `comics` feature, a Comics page, per-book downloads and a `comic` library format, behind a generic comics source registry (`comicSources`). Kavita is done as the second source on that registry (0.9.x Auth Key, series browsing, per-book downloads); collections and reading lists are not browsed yet.
  - Basic OPDS already works via the Calibre-Web provider.
- **Booklore (Medium Priority):**
  - The Komga adapter can point at Booklore's `/komga` API once Booklore accepts an API key there (it documents Basic auth only).
  - Modern Calibre-Web alternative with a clean REST API, OPDS, and e-reader delivery support.
- **Audiobookshelf Enhancements (Low/Medium Priority):**
  - Podcast browsing and per-episode downloads through Home Lobby are supported (`podcasts` feature, generic podcast source registry with Audiobookshelf as the first source).
  - RSS feeds are intentionally not exposed: Audiobookshelf serves feeds unauthenticated from its own origin, which would require making Audiobookshelf internet-facing. Home Lobby stays the only public service, so episodes are downloaded through Home Lobby instead.
- **Navidrome / OpenSubsonic (Supported):**
  - A Music Library page (recently added, albums A-Z, artists A-Z, search, album track lists), and "In Library" badges on music discovery, behind the `music_library` feature and a generic music library source registry (`musicLibrarySources`) with Navidrome as the first source. Browse only: no streaming.

### 4. Stats & Quality of Life

- **Jellystat / Streamystats (High Priority alongside Jellyfin):**
  - The Tautulli equivalent for Jellyfin — provides per-user personal watch stats for non-Plex servers.
- **Mobile Deep Links on Launchpad Cards (Low Effort):**
  - Support native app URI schemes (`plex://`, `plexamp://`, `jellyfin://`, etc.) on Service Launchpad cards without leaking internal LAN URLs.
- **Server Announcements & Maintenance Banners (Low Effort):**
  - Admin-posted announcement banners on Discover Home, plus surfacing active Uptime Kuma maintenance/incident banners prominently.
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
