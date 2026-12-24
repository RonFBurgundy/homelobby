# External services

This page lists every server Home Lobby talks to, what it sends, when it calls them, and what credentials are used. It is written for people running Home Lobby who want to know exactly what leaves their network.

If anything here disagrees with the code, the files in `server/src/providers/` and `server/src/services/` are the source of truth.

## Public internet services

These are the only outside servers Home Lobby contacts on the public internet:

| Server | What for | When | Account needed |
|---|---|---|---|
| `plex.tv` (`/api/v2/pins`, `/api/v2/user`, `/api/servers/.../shared_servers`) | Sign-in with Plex PIN OAuth and checking that the user has access to your Plex server | Only when someone signs in | Your Plex server token (`PLEX_SERVER_TOKEN`) |
| Your OpenID Connect issuer (discovery, token, key set and userinfo endpoints) | Sign-in with OpenID Connect | Only when someone signs in, and when you test the settings. Only if you set up OpenID Connect; it may be on your own network or public | Your client ID and client secret |
| `openlibrary.org` (`/search.json`) and `covers.openlibrary.org` | Searching books and loading cover art in **Requests > Books & Audio** | Only when someone types in the book request search box, and only if `SHELFMARK_URL` is not set or does not answer | No |
| `image.tmdb.org` | Movie and TV posters shown in the browser | Only when someone opens **Requests > Movies & TV** (loaded by the browser from poster paths returned by Seerr) | No |

Home Lobby does not phone home, send telemetry, or check for updates in the background.

## Self-hosted services on your network

All of these are optional, but you need at least one sign-in method (Plex, Jellyfin, Emby, or OpenID Connect). Home Lobby only talks to the ones whose URL you set in environment variables. Every configured URL is checked by `server/src/security/ssrf.ts` (HTTP/HTTPS only, no embedded credentials, no cloud metadata IPs). All API keys and passwords stay on the server and are redacted from logs.

### Plex Media Server (`PLEX_SERVER_URL`)
- **Code:** `server/src/services/plexAuth.ts`
- **Requests:** `GET /identity` (to find your server's machine ID if `PLEX_MACHINE_ID` is blank).
- **When:** During sign-in.
- **Credentials:** `PLEX_SERVER_TOKEN` (sent in `X-Plex-Token` header).

### Calibre-Web (`CALIBRE_WEB_URL`)
- **Code:** `server/src/providers/calibreWeb.ts`
- **Requests:**
  - `GET /opds/new`, `/opds/hot`, `/opds/books`, `/opds/search?query=...` (Atom XML book catalog)
  - `GET /opds/cover/<id>` (proxied to the browser through `/api/books/:id/cover`)
  - `GET /opds/download/<id>/<format>/` (streamed to the browser through `/api/books/:id/download/:format`)
- **When:** Only when a signed-in user opens the **Books** tab, searches, views covers, or downloads a book.
- **Credentials:** HTTP Basic Auth with `CALIBRE_WEB_USERNAME` and `CALIBRE_WEB_PASSWORD`. Use a dedicated non-admin Calibre-Web account with Download enabled and Admin/Edit/Delete turned off.
- **Per-user data:** Bookmarks (**Saved**) and download history (**My Downloads**) are stored per Plex user in Home Lobby's own SQLite database, not in Calibre-Web.

### Seerr / Overseerr / Jellyseerr (`SEERR_URL`)
- **Code:** `server/src/providers/seerr.ts`
- **Requests:**
  - `GET /api/v1/discover/trending`, `/api/v1/discover/movies`, `/api/v1/discover/tv`, `/api/v1/search?query=...`
  - `GET /api/v1/user?take=100` (cached in memory for 5 minutes to match the signed-in Plex user to their Seerr user ID)
  - `POST /api/v1/request` (sends `mediaType`, `mediaId`, `seasons: "all"` for TV, and the matched `userId`)
- **When:** Only when a signed-in user opens **Requests > Movies & TV**, searches, or clicks **Request**.
- **Credentials:** `SEERR_API_KEY` sent in `X-Api-Key`. Requests are attributed to the signed-in Plex user so Seerr applies their quotas and auto-approve rules.

### TrackSeerr (`TRACKSEERR_URL`)
- **Code:** `server/src/providers/trackseerr.ts`
- **Requests:**
  - `GET /api/discovery/trending`, `/api/discovery/new-releases`, `/api/discovery/search?q=...&type=...`
  - `POST /api/requests`
- **When:** Only when a signed-in user opens **Requests > Music**, searches, or clicks **Request**.
- **Credentials:** `TRACKSEERR_API_KEY` sent in `X-Api-Key`, plus `X-Api-User: <plexUserId>` so TrackSeerr runs the request as that exact Plex user.

### Shelfmark (`SHELFMARK_URL`)
- **Code:** `server/src/providers/bookMetadata.ts`
- **Requests:** `GET /api/metadata/search?query=...`
- **When:** Only when a signed-in user searches in **Requests > Books & Audio**. If Shelfmark does not answer, Home Lobby falls back to Open Library.
- **Credentials:** Optional `SHELFMARK_API_KEY` sent in `X-Api-Key` and `Authorization: Bearer`.
- **Note:** Regular users never see `SHELFMARK_URL`. Only admins get the quick **Shelfmark** fulfillment link in the Book Approval Queue.

### Tautulli (`TAUTULLI_URL`)
- **Code:** `server/src/providers/tautulli.ts`
- **Requests:** `GET /api/v2` with `cmd=get_users`, `get_user_watch_time_stats`, `get_user_player_stats`, `get_history`, `get_recently_added`.
- **When:** Only when a signed-in user opens the **Stats** tab (cached per user for `TAUTULLI_CACHE_TTL_MS`, 2 minutes by default).
- **Credentials:** `TAUTULLI_API_KEY`. Regular users only ever receive their own stats.

### Jellystat (`JELLYSTAT_URL`)
- **Code:** `server/src/providers/jellystat.ts`
- **Requests:** `GET /History/Activity` and `GET /Stats/UserStats` (Gridify `page`, `pageSize`, `orderBy`, `filter`), `GET /health` for the connection check. A Jellyfin item lookup (`GET /Items?ids=`) on Jellyfin resolves TMDB ids for recommendations.
- **When:** Only when a signed-in Jellyfin user opens the **Stats** tab, the Discover footer or recommendations (stats cached per user for 2 minutes).
- **Credentials:** `JELLYSTAT_API_KEY` in the `x-api-token` header. The key is server-wide, so Home Lobby filters to the signed-in user and drops every other user's row.

### Uptime Kuma (`UPTIME_KUMA_URL`) and Service Health Probes
- **Code:** `server/src/services/statusEngine.ts`
- **Requests:**
  - `GET <healthProbeUrl>` for each enabled Launchpad service that has a Health Probe URL configured.
  - `GET /api/status-page/<slug>` and `/api/status-page/heartbeat/<slug>` if `UPTIME_KUMA_URL` and `UPTIME_KUMA_SLUG` are set.
- **When:** On a background timer every `STATUS_PROBE_INTERVAL_MS` (60 seconds by default), or when an admin clicks **Refresh** on the **Status** tab.
- **Timeouts:** 5 seconds per probe by default (`STATUS_PROBE_TIMEOUT_MS`), redirects are not followed.
