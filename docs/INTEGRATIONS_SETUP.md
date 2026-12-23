# Setting up integrations

Every integration in Home Lobby is configured through environment variables on the container. Leave an integration's variables blank if you do not use it.

For security, keep your backend apps (Calibre-Web, Seerr, TrackSeerr, Shelfmark, Tautulli) on your private LAN or Docker network and point Home Lobby at their internal addresses (for example `http://192.168.1.10:8083` or `http://calibre-web:8083`). None of them need to be exposed to the internet.

---

## Branding

```env
APP_NAME=Home Lobby
APP_LOGO_URL=
```

- `APP_NAME` sets the name shown in the header, login screen, and browser tab title (for example `MyMedia`). Defaults to `Home Lobby`.
- `APP_LOGO_URL` is an optional `https://` URL (or root-relative `/...` path) to a custom SVG or PNG logo shown in the header and login screen. Leave blank to use the default icon.

---

## Plex (required)

Plex handles sign-in and membership checks. The Plex server owner automatically gets the `admin` role in Home Lobby; everyone else with active library access to your server gets the `user` role. Anyone else is blocked with `403`.

```env
PLEX_SERVER_URL=http://192.168.1.10:32400
PLEX_SERVER_TOKEN=your-plex-token
PLEX_MACHINE_ID=
```

- Leave `PLEX_MACHINE_ID` blank unless you want to pin it manually — Home Lobby reads it from `PLEX_SERVER_URL/identity` on first sign-in.
- How to find `PLEX_SERVER_TOKEN`: open Plex Web, open any media item's **Get Info > View XML**, and copy the `X-Plex-Token` value from the URL.

---

## Calibre-Web (Books tab)

Home Lobby talks to Calibre-Web's built-in OPDS feed to browse, search, show covers, and download books. Bookmarks (**Saved**) and download history (**My Downloads**) are stored per Plex user inside Home Lobby's own database, so you do not need to create Calibre-Web accounts for your users.

**Intended setup: one dedicated, read-only Home Lobby account with download access.** Home Lobby uses a single service account for every user; your users never get Calibre-Web accounts and Calibre-Web stays on your LAN. Create the account only for Home Lobby — don't reuse your own login or one shared with another app — so its access can be limited and revoked independently.

1. In Calibre-Web, go to **Admin > Add New User** and create a dedicated service account (for example `homelobby-reader`) with a long random password.
2. Turn **Download** ON. Leave **Admin**, **Edit**, **Upload**, **Delete**, **Change password** and **Edit shelves** OFF.
3. If you restrict libraries or tags per user, give this account exactly what you want Home Lobby users to see.
4. Add these variables to Home Lobby:

```env
CALIBRE_WEB_URL=http://192.168.1.10:8083
CALIBRE_WEB_USERNAME=homelobby-reader
CALIBRE_WEB_PASSWORD=your-reader-password
```

### Series and similar books

A book's detail view shows **More in this series** and **More by {author}** rows. Series names and order come from Shelfmark's Hardcover-backed metadata when Shelfmark is connected, and otherwise from Calibre-Web's own series. Home Lobby indexes this in the background at startup and every six hours, so newly added books get series info after the next refresh. When neither source knows a book's series, the row is simply hidden.

---

## Audiobookshelf (Books & Audiobooks Library)

Home Lobby connects to Audiobookshelf as a read-only LAN proxy for browsing audiobooks, availability badges on Discover, and authenticated `.m4b` file downloads without exposing Audiobookshelf to the internet.

**Intended setup: one dedicated, read-only Home Lobby account with download access.** Home Lobby uses a single Audiobookshelf account for every user; your users never get Audiobookshelf accounts, and they download files to play in their own app. Create the account only for Home Lobby — don't reuse an admin token or one shared with another integration (for example Home Assistant) — so it can be limited and revoked on its own.

1. In Audiobookshelf, go to **Settings > Users** and add a user (for example `homelobby`) with account type **User** (not Admin or Root).
2. Permissions: turn **Can Download** ON. Leave **Can Update**, **Can Delete** and **Can Upload** OFF.
3. Library access: grant only the libraries (and tags / explicit content) you want Home Lobby users to browse.
4. Copy that user's API token (from the user's page in **Settings > Users**, or **Settings > API Keys** on newer versions, tied to this user).
5. Add these variables to Home Lobby:

```env
AUDIOBOOKSHELF_URL=http://192.168.1.10:13378
AUDIOBOOKSHELF_API_KEY=your-audiobookshelf-api-key
```

**Podcasts (optional).** If the Home Lobby user can access an Audiobookshelf library of type **Podcast**, Home Lobby shows a **Podcasts** page where users browse shows and download episodes through Home Lobby. Nothing extra to configure: grant that user the podcast library (with **Can Download** ON) and the page appears within a few minutes (immediately after a restart). Users without a podcast library never see the page, and an admin can switch the `podcasts` feature off globally or per user like any other feature. Episode audio streams through Home Lobby; Audiobookshelf URLs, file paths and the API key never reach the browser.

---

## SMTP e-Reader Delivery (Send to Kindle / Kobo)

Enables 1-click **Send to Kindle / Kobo** directly from the Books library. Users configure their own e-reader email address in Home Lobby's **Account Hub > e-Readers**.

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-username
SMTP_PASS=your-smtp-app-password
SMTP_FROM=homelobby@example.com
```

- Use `SMTP_PORT=587` with `SMTP_SECURE=false` for STARTTLS, or `SMTP_PORT=465` with `SMTP_SECURE=true` for implicit TLS.
- For Kindle delivery, users must add `SMTP_FROM` to their Amazon **Approved Personal Document E-mail List**.

### E-reader guides

The in-app **Guides** tab (Kindle and Kobo setup) is filled from your server config: it shows the bare address from `SMTP_FROM` (for `Home Lobby <books@example.com>` it shows `books@example.com`) and the 50 MB attachment limit, to signed-in users only. If `SMTP_HOST`/`SMTP_FROM` are not set, the guides say email sending is unavailable and only the download/USB route applies.

To add a launchpad service card that opens a guide directly, point it at `https://<your-host>/?guide=kindle` or `https://<your-host>/?guide=kobo`.

---

## Hardcover (Books & Audiobooks Discovery)

Optional API token for rich **Trending Books**, **New Releases**, and genre discovery rows. When left blank, Home Lobby automatically falls back to **Open Library**.

```env
HARDCOVER_API_TOKEN=your-hardcover-api-token
```

---

## Seerr / Overseerr / Jellyseerr (Requests > Movies & TV)

Home Lobby proxies discovery, search, and requests to Seerr, and attributes every request to the signed-in Plex user so Seerr applies their quotas and auto-approve rules.

1. In Seerr, go to **Settings > General** and copy the **API Key**.
2. Make sure Seerr is connected to the same Plex server as Home Lobby. Home Lobby automatically imports verified Plex members into Seerr on their first request if they haven't signed into Seerr yet.
3. Add these variables to Home Lobby:

```env
SEERR_URL=http://192.168.1.10:5055
SEERR_API_KEY=your-seerr-api-key
```

### Instant notifications via webhook (optional)

Home Lobby already polls Seerr every few minutes and notifies users when a request changes status. A webhook only makes that faster; if you skip it, nothing is lost. Both paths share the same snapshots, so a user is never notified twice for the same change.

1. Generate a secret and add it to Home Lobby (at least 16 characters; without it the endpoint stays disabled and answers 404):

```env
INBOUND_WEBHOOK_SECRET_SEERR=<output of: openssl rand -hex 32>
```

2. In Seerr, go to **Settings > Notifications > Webhook** and enable it:
   - **Webhook URL**: `https://<homelobby>/api/hooks/seerr` (use the public Home Lobby address Seerr can reach)
   - **Authorization Header**: `Bearer <the same secret>`
   - **Notification Types**: tick *Request Pending Approval*, *Request Approved*, *Request Automatically Approved*, *Request Declined*, *Request Available* and *Request Processing Failed*. Other events are ignored.
   - **JSON Payload**, pasted exactly:

```json
{
  "notification_type": "{{notification_type}}",
  "subject": "{{subject}}",
  "media": {
    "media_type": "{{media_type}}",
    "tmdbId": "{{media_tmdbid}}",
    "status": "{{media_status}}"
  },
  "request": {
    "request_id": "{{request_id}}",
    "requestedBy_username": "{{requestedBy_username}}",
    "requestedBy_email": "{{requestedBy_email}}"
  }
}
```

Notes: Seerr may offer only one webhook slot, so if you already use it for something else, rely on polling. The request owner is matched to a Home Lobby user only through an identity already linked to their account (by Seerr username or email); a webhook never creates links or guesses by name. Requests that cannot be matched are picked up by polling instead. The secret is compared in constant time, requests are limited to 60 per minute per IP and 32 KB per body, and payloads are never logged.

---

## Jellyfin library availability (Movies, TV and Music)

With `JELLYFIN_API_KEY` set next to `JELLYFIN_URL`, Home Lobby pages your Jellyfin library every six hours (and shortly after startup) and indexes each movie, show and album by its provider ids. Create the key in Jellyfin under Dashboard > API Keys; Home Lobby only reads item names and ids with it, never file paths.

- Movies and shows that Seerr or Ombi report as unknown show as "In library" when Jellyfin holds the same TMDB id (matched by id, never by title). A title that is requested, processing or partly available keeps that status.
- Music items on Discover show as in library when an album with the same title and artist is in Jellyfin (or the MusicBrainz id matches).
- Metadata matters: items Jellyfin could not identify (no TMDB id) are not matched. Refresh the metadata in Jellyfin if a title you own does not show up.
- Without the API key, Jellyfin sign-in still works; only availability is off.

---

## Ombi (Requests > Movies & TV)

[Ombi](https://ombi.io) takes movie and TV requests for setups that do not run Seerr. Home Lobby uses one service API key and the `UserName` header, so each request is made as the matching Ombi user: Ombi applies that user's request limits and permissions, and the request shows under their name in Ombi.

1. In Ombi, open Settings > Configuration and copy the API key.
2. Make sure every Home Lobby user who should request has an Ombi user imported from the same media-server account (Settings > User Importer in Ombi, for Plex or Jellyfin). Home Lobby links by the Plex or Jellyfin account id, never by name, so a Jellyfin user called "bob" is not linked to Plex "bob". Users who sign in another way (OpenID Connect, local credentials) are not linked and see "Your account is not linked to Ombi".
3. Set the variables and restart Home Lobby:

```env
OMBI_URL=http://192.168.1.10:3579
OMBI_API_KEY=
# OMBI_PREFERRED=true
```

- **Treat the key as an admin key.** Ombi's key plus `UserName` can act as any Ombi user. It lives only in the environment; Home Lobby never logs it or returns it from its API. Home Lobby also refuses to map a regular Home Lobby user to an Ombi administrator.
- Ombi alone is enough to browse (trending, popular, upcoming movies, popular TV, search), open a title, request movies and shows (all seasons or chosen seasons), see "My Requests" and cancel a pending request. The Seerr-only extras (genres, networks, studios, watchlists, issues, person and collection pages, recommendations) need Seerr.
- **Both Seerr and Ombi configured:** one backend is active for browse, requests, "My Requests" and cancel. Seerr is active unless you set `OMBI_PREFERRED=true`, which makes Ombi active. Both always feed the Recently Requested list, the "your request is available" notifications and the quota display.
- Ombi's own limits are shown as **Movies & TV (Ombi)** on the account page and enforced by Ombi; a refused request shows Ombi's message.
- Users can cancel their own request only while it is pending. Ombi does not let regular users delete requests, so Home Lobby checks ownership and deletes it with the service key.
- Notifications need the Home Lobby user and Ombi user linked, which happens at sign-in.
- Not supported: music requests (they need Ombi's Lidarr setup and TrackSeerr already covers music), 4K requests and Ombi's issue threads.
- The Settings > Connections card probes `GET /api/v1/Status/info`.

## TrackSeerr (Requests > Music)

Home Lobby proxies music discovery, requests, playlist controls, and account settings to TrackSeerr as the signed-in Plex user.

1. In TrackSeerr, copy your API key from **Settings > API** (or your TrackSeerr config).
2. For full per-user write actions (creating, pausing, or deleting playlists, and editing user notification/scrobble settings), also set `TRACKSEERR_INTERNAL_SECRET` to match TrackSeerr's `INTERNAL_CORE_SECRET` (32+ characters). When set, Home Lobby signs every call with a per-user HMAC Gateway Assertion; otherwise it falls back to `X-Api-Key` + `X-Api-User` (read + requests only).
3. Add these variables to Home Lobby:

```env
TRACKSEERR_URL=http://192.168.1.10:5250
TRACKSEERR_API_KEY=your-trackseerr-api-key
TRACKSEERR_INTERNAL_SECRET=your-32-plus-char-internal-core-secret
```

---

## Books & Audiobooks Request Gate + Shelfmark (Requests > Books & Audio)

The **Books & Audio** request tab works out of the box with no setup at all:
- Users search books using Open Library metadata and submit an **Ebook** or **Audiobook** request.
- Requests stay `pending` in Home Lobby's database until an admin clicks **Approve**, **Available**, or **Reject**. Regular users never touch any downloader or indexer.

If you also run **Shelfmark**, you can optionally connect it:

```env
SHELFMARK_URL=http://192.168.1.10:8084
SHELFMARK_API_KEY=
# Optional: set to true to auto-queue confident Prowlarr matches instead of holding every request for manual approval
SHELFMARK_AUTO_FULFILL=false
```

- Home Lobby will try Shelfmark's `/api/metadata/search` first (falling back to Open Library if Shelfmark does not answer) and forward book/audiobook requests to Shelfmark.
- When `SHELFMARK_AUTO_FULFILL=false` (default), every request is forwarded to Shelfmark as a pending book request for admin review.
- When `SHELFMARK_AUTO_FULFILL=true`, Home Lobby checks Shelfmark's Prowlarr releases for a high-confidence match (matching author + title, preferred `epub`/`m4b` formats, healthy seeders, and rejecting comics/graphic novels, box sets, and non-English releases). Confident matches are queued directly via `/api/releases/download` and marked `approved`; ambiguous or missing matches fall back safely to a pending Shelfmark request.
- Admins get a quick **Shelfmark** button on each pending request to open that title in Shelfmark. Regular users never see `SHELFMARK_URL`.

### AudioBookRequest (audiobook requests)

[AudioBookRequest](https://github.com/markbeep/AudioBookRequest) (ABR) can fulfil audiobook requests instead of Shelfmark. Home Lobby sends every request under one service key and keeps the real requester in its own request record, the same model as Shelfmark: "Requested by <user> via Home Lobby".

1. In ABR, create a user for Home Lobby (an admin user is recommended, see below) and sign in as that user.
2. Open Settings > Account > API keys, create a key and copy it (it is shown once). Over the API: `POST /api/settings/account/api-keys` with `{"name": "home-lobby"}`.
3. Set the variables and restart Home Lobby:

```env
AUDIOBOOKREQUEST_URL=http://192.168.1.10:8000
AUDIOBOOKREQUEST_API_KEY=
```

- With both set, audiobook requests go to ABR ahead of Shelfmark; ebook requests keep using Shelfmark. Unset them to go back to the Shelfmark path. Only the Home Lobby server needs to reach ABR.
- Home Lobby searches ABR's Audible catalogue for the title and author to find the ASIN. If nothing matches, it files a manual request in ABR instead.
- Attribution lives in Home Lobby (My Requests, quotas, notifications). If the key belongs to an ABR admin, Home Lobby also writes the requester into the request's note so ABR's own page shows it. A non-admin key still works; the note is skipped and a warning is logged once.
- When ABR marks a request fulfilled, Home Lobby marks it available and notifies the requester within about five minutes. A fulfilled request that also appears in Audiobookshelf is picked up by the normal library check as well.
- The Settings > Connections card probes `GET /api/health`.

### Komga (comics and manga)

[Komga](https://komga.org) serves comics, manga and EPUB/PDF files. Home Lobby adds a Comics page (series grid, library filter, search, per-book downloads), indexes every series so it shows next to the ebook and audiobook formats of the same title, and exposes it through the `comics` feature (admins can switch it off globally or per user).

1. In Komga, create a user for Home Lobby with only the `FILE_DOWNLOAD` role (no `ADMIN`) and share only the libraries it should expose. That user's key cannot change anything.
2. Sign in as that user and create an API key: User settings > API keys, or `POST /api/v2/users/me/api-keys` with basic auth and `{"comment": "home-lobby"}`. The key is shown once.
3. Set the variables and restart Home Lobby:

```env
KOMGA_URL=http://192.168.1.10:25600
KOMGA_API_KEY=
```

- Every Komga series is indexed and shown in the `comic` library format, whatever its files are (CBZ, CBR, EPUB, PDF). Each book row shows its file type, page count and size. EPUBs from Komga are not merged into the `ebook` format (Calibre-Web keeps that).
- Komga's filesystem paths, hashes and internal metadata never reach the browser: Home Lobby keeps only whitelisted fields and serves covers and files through its own routes. Only the Home Lobby server needs to reach Komga.
- The launchpad card (admin only) and the Settings > Connections card probe `GET /api/v1/claim`, which Komga answers without authentication, so a wrong key shows as offline.
- Komga collections and read lists are not browsed yet; filter by library instead.

**Booklore.** Booklore (now in maintenance mode) exposes a Komga-compatible API under `/komga`, so `KOMGA_URL=http://192.168.1.10:6060/komga` points this same adapter at it. Two caveats, neither verified against a running Booklore: its Komga API is documented to use HTTP Basic auth rather than API keys, while this adapter only sends `X-API-Key`, so it will not authenticate until Booklore accepts a key there; and Booklore's own OPDS feed keeps working through the Calibre-Web provider in the meantime.

### Kavita (comics, manga and ebooks)

[Kavita](https://www.kavitareader.com) is a second source for the same Comics page as Komga: series grid, library filter, search, per-book downloads, a `comic` library-format entry per series, and the `comics` feature (admins can switch it off globally or per user). Both can be configured at once; each series keeps its source, and the library filter lists both.

Supported version: **Kavita 0.9.x** (verified against 0.9.2.0). Kavita 0.9 introduced the `x-api-key` Auth Key header this adapter uses; older releases used a different key and JWT exchange and are not supported.

1. In Kavita, create a user for Home Lobby with only the `Login` and `Download` roles (no `Admin`) and give it only the libraries it should expose. That user's key cannot change anything.
2. Sign in as that user and create an Auth Key: User Settings > Manage Auth Keys (or `POST /api/Account/create-auth-key`). Do not use the OPDS URL: its key sits in the URL path and is not used here.
3. Set the variables and restart Home Lobby:

```env
KAVITA_URL=http://192.168.1.10:5000
KAVITA_API_KEY=
```

- Every Kavita series is indexed in the `comic` format, whatever its files are (CBZ, CBR, EPUB, PDF). A book is one volume or chapter; volumes come first, then loose chapters and specials.
- Kavita's list endpoint carries no authors, genres or book counts, so those appear on a series' detail view (and the list shows no book count) rather than on the grid cards or in the title index.
- Kavita's `folderPath`, `lowestFolderPath` and file paths never reach the browser: Home Lobby keeps only whitelisted fields, sends the key only in the `x-api-key` header, and serves covers and files through its own routes. Only the Home Lobby server needs to reach Kavita.
- The launchpad card (admin only) and the Settings > Connections card probe `GET /api/health`, which Kavita answers without authentication, so a wrong key still shows as online until a request is made.
- Kavita collections, reading lists and per-chapter multi-file downloads (served as one zip) are not browsed separately yet.

### Navidrome (music library)

[Navidrome](https://www.navidrome.org) (or any OpenSubsonic server) holds your own music. Home Lobby adds a Music Library page (recently added albums, albums A-Z, artists A-Z, search, album track lists), shows "In Library" on music discovery cards for albums the library already has, and exposes it through the `music_library` feature (admins can switch it off globally or per user). It never streams or downloads audio: album details say to open the album in your music app.

1. In Navidrome, create a **non-admin** user for Home Lobby. It needs no download or share rights.
2. Prefer an API key: create one for that user (Navidrome shows it once) and set `NAVIDROME_API_KEY`. Home Lobby sends it with the OpenSubsonic `apiKey` parameter and no password is stored anywhere. If you set a username and password as well, Home Lobby uses the key only when the server advertises `apiKeyAuthentication`, and falls back to the password otherwise. Without a key, set `NAVIDROME_USERNAME` and `NAVIDROME_PASSWORD`: Home Lobby sends the classic salted token (`md5(password + a fresh random salt)` on every request), never the password itself.
3. Set the variables and restart Home Lobby:

```env
NAVIDROME_URL=http://192.168.1.10:4533
NAVIDROME_API_KEY=
# or, without an API key:
# NAVIDROME_USERNAME=homelobby
# NAVIDROME_PASSWORD=
```

- Every album is indexed (about every six hours, and at startup) in the `music` library format by artist and title, and by MusicBrainz release id when your files are tagged with one. Music discovery matches on album title and artist; a MusicBrainz id match is available to any caller that supplies one on the library lookup.
- Home Lobby only calls read endpoints (`getAlbumList2`, `search3`, `getArtists`, `getArtist`, `getAlbum`, `getCoverArt`, `getOpenSubsonicExtensions`, `ping`). It never stars, rates, scrobbles or creates playlists. File paths, bit rates and play counts never reach the browser; covers are proxied through Home Lobby.
- Navidrome throttles failed sign-ins by client address, and Home Lobby calls it from one address on behalf of every user, so keep one stable credential.
- The launchpad card (admin only) and the Settings > Connections card probe the unauthenticated `getOpenSubsonicExtensions` endpoint, so they show "reachable" even with a wrong key; a wrong key shows as an empty library with an error on the Music Library page.
- Albums or artists whose ids contain characters outside letters, digits, `-` and `_` are skipped.

### Request quotas (Home Lobby-enforced)

Seerr and TrackSeerr enforce their own quotas, so Home Lobby only displays them. Integrations without native quotas, today ebook and audiobook requests, are limited by Home Lobby itself. Limits are set by env vars, and an admin can also change them while the app runs. A saved value wins over the variable, and going back to the server default restores the variable. Admins are exempt from the limits. Every variable follows one convention, `REQUEST_LIMIT_<INTEGRATION>_<KIND>` and `REQUEST_LIMIT_DAYS_<INTEGRATION>`, with upper-cased slugs:

```env
REQUEST_LIMIT_BOOKS_EBOOK=5
REQUEST_LIMIT_BOOKS_AUDIOBOOK=2
REQUEST_LIMIT_DAYS_BOOKS=7
```

- Unset or empty means unlimited, `0` disables that kind, and the window is 1-365 days (default 7). Invalid values log a warning and are treated as unlimited (or the 7-day default).
- Book requests count every non-`rejected` request in the rolling window. Past the limit, `POST /api/requests/books` returns `429` with a message such as "Request limit reached: 5 ebook requests per 7 days" and Shelfmark is not contacted.
- Users see their usage on the Account profile tab under "Books Quotas".

#### Adding a quota for a new integration

1. Create `server/src/services/quotas/<name>.ts` exporting `LocalQuotaDefinition` objects: `integration` and `kind` slugs (`[a-z0-9_]+`), their labels, and a `countUsed({ db, userId, sinceIso })` function.
2. Pick a counter. If the integration already stores requests in its own table, count rows since `sinceIso` there (see `books.ts`). Otherwise use `ledgerCounter(integration, kind)` and call `recordLocalRequest(db, { userId, integration, kind })` when a request is accepted.
3. Register the definitions in `createDefaultQuotaRegistry()` in `server/src/services/quotas/index.ts`.
4. Call `quotas.check(user, integration, kind)` before performing the request and return `429` with the message on failure.

The env vars, the account summary (`localQuotas`), and the profile UI pick up the new integration automatically; none of them need changes.

---

## Tautulli (Stats tab)

Shows each signed-in Plex user their own watch time, recent plays, and top players.

1. In Tautulli, go to **Settings > Web Interface > API** and copy the **API Key**.
2. Add these variables to Home Lobby:

```env
TAUTULLI_URL=http://192.168.1.10:8181
TAUTULLI_API_KEY=your-tautulli-api-key
TAUTULLI_CACHE_TTL_MS=120000
```

---

## Uptime Kuma (Status tab)

Home Lobby already runs its own HTTP health probes for every Launchpad service with a Health Probe URL. Adding Uptime Kuma is optional and adds historical uptime percentages and incident banners.

```env
UPTIME_KUMA_URL=http://192.168.1.10:3001
UPTIME_KUMA_SLUG=your-status-page-slug
```

## Apprise (notification delivery)

[Apprise](https://github.com/caronc/apprise-api) lets one notification reach Discord, Telegram, Pushover, ntfy and many more. Home Lobby treats it as one more delivery channel next to email and personal webhooks. Users never type an Apprise URL: you define the destinations on your Apprise server and put a tag on each, and users choose among the tags you expose.

1. Run Apprise API on your private network (image `caronc/apprise`) with these settings, so a caller cannot supply its own targets:
   - `APPRISE_STATELESS_MODE=disabled` (rejects calls that carry `urls`)
   - `APPRISE_CONFIG_LOCK=yes`, and `APPRISE_ATTACH_SIZE=0`
   - Optionally `APPRISE_AUTH_REQUIRED=yes` with `APPRISE_USER` and `APPRISE_PASSWORD`, and `APPRISE_ADMIN=no`
2. In the Apprise console, create a config key (for example `homelobby`) whose entries carry tags, for example `family=discord://...` and `ops=tgram://...`.
3. Set the variables on Home Lobby:

```env
APPRISE_URL=http://192.168.1.10:8000
APPRISE_CONFIG_KEY=homelobby
APPRISE_TAGS=family,discord
APPRISE_ADMIN_TAGS=ops
# Only when the Apprise server requires a login:
# APPRISE_USERNAME=
# APPRISE_PASSWORD=
```

- `APPRISE_TAGS` is the list every user may choose from. `APPRISE_ADMIN_TAGS` lists tags only administrators see and can choose (a tag in both lists is admin-only). Tags use letters, digits, `_` and `-`. With no tags, the channel stays off.
- Users turn on the Apprise switch per notification type under Account > Notifications, then tick their destinations. One Apprise call is sent per notification, with the user's chosen tags.
- The config key and credentials are read only from the environment, are never returned by the API and never logged. The server only ever sends `title`, `body`, `type`, `format` and `tag`; it does not follow redirects.
- Settings > Connections lists Apprise and whether its variables are set. It does not probe the server.

## Adding notifications for a new integration

Seerr and TrackSeerr notify users themselves; Home Lobby shows their inboxes. An integration that cannot (like ebook/audiobook requests) uses the shared notification capability in `server/src/services/notifications/`. The inbox routes, email channel, scheduler and bell read from registries, so none of them change.

1. Register a source in `createDefaultNotificationSourceRegistry()` (`services/notifications/index.ts`): a lowercase slug, a label, and `emailByDefault`. Users can override the email default per source in their preferences (`notificationEmail`).
2. Call `notify(userId, { source, kind, title, body, link?, dedupeKey? })` wherever the event happens. A repeated `dedupeKey` for the same user and source is a no-op, so retries and sweeps never double-notify. The in-app inbox row is always written first; email follows only if SMTP is configured, the user has an address, and their preference for that source is on. Channel failures are logged and never thrown.
3. If the integration only changes state out of band (a download finishing, a library import), also register an `AvailabilityWatcher` (`id`, `intervalMs`, `run({ notify, logger })`) in `createDefaultWatcherRegistry()`. The scheduler runs each watcher on its interval, never overlaps runs of the same watcher, and logs failures. See `services/notifications/books.ts` for the reference adapter.
4. A new delivery channel (push, webhook) is a `NotificationChannel` added to the `channels` list in `app.ts`.

The user-facing API is `GET /api/account/notifications/{inbox,unread-count,sources}` and `POST /api/account/notifications/inbox/{id/read,read-all}`.
