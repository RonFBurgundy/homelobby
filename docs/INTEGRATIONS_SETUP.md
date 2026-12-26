# Setting up integrations

Every integration in Home Lobby is configured through environment variables on the container. Leave an integration's variables blank if you do not use it. Every variable is also listed in the [configuration reference](CONFIGURATION.md).

For security, keep your backend apps (Calibre-Web, Seerr, Ombi, TrackSeerr, Shelfmark, Komga, Kavita, Navidrome, Tautulli, and so on) on your private LAN or Docker network and point Home Lobby at their internal addresses (for example `http://192.168.1.10:8083` or `http://calibre-web:8083`). None of them need to be exposed to the internet.

Contents:

- Sign-in: [Plex](#plex), [Jellyfin](#jellyfin-sign-in-and-library-availability), [Emby](#emby-sign-in-and-library-availability), [OpenID Connect](#openid-connect-sign-in), [authenticator app codes](#authenticator-app-codes)
- [Branding](#branding)
- Movies and TV: [Seerr](#seerr--overseerr--jellyseerr-requests--movies--tv), [Ombi](#ombi-requests--movies--tv)
- Music: [TrackSeerr](#trackseerr-requests--music), [Navidrome](#navidrome-music-library)
- Books and more: [Shelfmark and AudioBookRequest](#books--audiobooks-request-gate--shelfmark-requests--books--audio), [Komga](#komga-comics-and-manga), [Kavita](#kavita-comics-manga-and-ebooks), [Calibre-Web](#calibre-web-books-tab), [Audiobookshelf](#audiobookshelf-audiobooks-and-podcasts), [SMTP e-reader delivery](#smtp-e-reader-delivery-send-to-kindle--kobo), [Hardcover](#hardcover-books--audiobooks-discovery), [request quotas](#request-quotas-home-lobby-enforced)
- [Tautulli](#tautulli-stats-tab), [Jellystat](#jellystat-stats-for-jellyfin-users) and [Uptime Kuma](#uptime-kuma-status-tab)
- [Apprise](#apprise-notification-delivery)
- [Launchpad, announcements and other features without variables](#launchpad-announcements-and-other-features-without-variables)

---

## Plex

Plex sign-in is on when both `PLEX_SERVER_URL` and `PLEX_SERVER_TOKEN` are set. Home Lobby uses Plex to sign people in and to check membership. The Plex server owner automatically gets the `admin` role in Home Lobby; everyone else with active library access to your server gets the `user` role. Anyone else is blocked with `403`.

```env
PLEX_SERVER_URL=http://192.168.1.10:32400
PLEX_SERVER_TOKEN=your-plex-token
PLEX_MACHINE_ID=
```

- Leave `PLEX_MACHINE_ID` blank unless you want to pin it manually — Home Lobby reads it from `PLEX_SERVER_URL/identity` on first sign-in.
- How to find `PLEX_SERVER_TOKEN`: open Plex Web, open any media item's **Get Info > View XML**, and copy the `X-Plex-Token` value from the URL.

### Plex issue reports

When Plex is set up, the reports your users make with Plex's own **Report an issue** button show up on Home Lobby's Issues page. Nothing extra to configure; it uses `PLEX_SERVER_TOKEN`.

- Home Lobby checks plex.tv every 5 minutes and keeps only reports for your server.
- Each report shows the title, season and episode, the user's note and who sent it. If the item is gone from your library, it shows as "Item no longer in library".
- Admins get a notification for each new report (email is on by default; change it in **Account → Notifications**). The first sync imports existing reports without notifying.
- The reporter sees their own reports, matched by their Plex username.
- Resolve reports in Home Lobby. Plex has no way to close a report, so they stay open in Plex itself.
- plex.tv's reports API isn't documented. If it changes or is unreachable, reports already synced keep showing and the sync tries again later.

---

## Jellyfin (sign-in and library availability)

Setting `JELLYFIN_URL` turns on Jellyfin sign-in. People enter their Jellyfin username and password on Home Lobby's sign-in page. Home Lobby checks them against your Jellyfin server, then immediately signs that Jellyfin session out and keeps its own session. Jellyfin administrators become Home Lobby admins, disabled Jellyfin accounts are refused, and failed attempts are throttled per account (10 failures in 15 minutes). Jellyfin does not report a verified email, so a Jellyfin sign-in never links to an existing account by email.

```env
JELLYFIN_URL=http://192.168.1.10:8096
# Optional, for library availability:
JELLYFIN_API_KEY=
```

### Quick Connect

When Quick Connect is turned on in Jellyfin (Dashboard > General, on by default), the sign-in page also shows **Use Jellyfin Quick Connect**. Home Lobby shows a six-digit code; the person opens a Jellyfin app they are already signed in to, goes to Settings > Quick Connect, and enters the code. The code expires after five minutes. The resulting account is the same one a password sign-in creates, and authenticator codes still apply.

### Library availability

With `JELLYFIN_API_KEY` set next to `JELLYFIN_URL`, Home Lobby pages your Jellyfin library every six hours (and shortly after startup) and indexes each movie, show and album by its provider ids. Create the key in Jellyfin under Dashboard > API Keys; Home Lobby only reads item names and ids with it, never file paths.

- Movies and shows that Seerr or Ombi report as unknown show as "In library" when Jellyfin holds the same TMDB id (matched by id, never by title). A title that is requested, processing or partly available keeps that status.
- Music items on Discover show as in library when an album with the same title and artist is in Jellyfin (or the MusicBrainz id matches).
- Metadata matters: items Jellyfin could not identify (no TMDB id) are not matched. Refresh the metadata in Jellyfin if a title you own does not show up.
- Without the API key, Jellyfin sign-in still works; only availability is off.

---

## Emby (sign-in and library availability)

Setting `EMBY_URL` turns on Emby sign-in next to Jellyfin or Plex. It works the same way as Jellyfin: people enter their Emby username and password, Home Lobby checks them against your Emby server, signs that Emby session out right away and keeps its own session. Emby administrators become Home Lobby admins, disabled Emby accounts are refused, and failed attempts are throttled per account (10 failures in 15 minutes). Emby does not report a verified email, so an Emby sign-in never links to an existing account by email. Jellyfin and Emby can both be set; each person's Emby and Jellyfin accounts are separate sign-in identities.

```env
EMBY_URL=http://192.168.1.11:8096
# Optional, for the user list and library availability:
EMBY_API_KEY=
```

- **Emby Connect.** Sign-in uses a local Emby password. An account that only signs in to Emby with Emby Connect has no local password, so it cannot sign in here until a local password is set in Emby (Profile > Password). Emby answers a wrong password and a missing local password the same way, so every refused Emby sign-in shows a hint about this.
- **No Quick Connect.** Emby has no Quick Connect endpoint, so only username and password sign-in exists for Emby.
- **API key.** Create it in Emby under Dashboard > Advanced > API Keys. It lets Home Lobby list Emby users in Settings > Users (so access can be set before someone's first sign-in) and read the library. Home Lobby reads only user names, admin and disabled flags, item names and provider ids with it, never file paths.
- **Library availability.** Same rules as [Jellyfin](#library-availability): the library is paged every six hours, and "In library" is shown when Emby holds the same TMDB id (movies and shows) or MusicBrainz id (music), never by title alone.
- **Seerr and Ombi.** Seerr links an Emby user through the media-server user id Seerr stored when it imported the Emby user. Ombi links through its imported Emby users (type Emby, not Emby Connect). Neither links by name.

---

## OpenID Connect (sign-in)

One standards-based adapter covers Authentik, Authelia, Keycloak, Pocket ID, and other OpenID Connect providers. Configure it in **Settings > Sign-in**, or with the `OIDC_*` variables listed in the [configuration reference](CONFIGURATION.md#openid-connect). A value set in the environment wins over a saved one and is locked in the admin page.

What your provider must offer:

- Authorization code flow with PKCE using `S256`. Home Lobby refuses a provider that does not advertise it in its discovery document.
- A confidential client. The token endpoint can use `client_secret_basic` or `client_secret_post`.
- A discovery document at `<issuer>/.well-known/openid-configuration`, served over `https`.
- The scopes `openid profile email groups`. Home Lobby asks for `groups` only when the provider lists it (or lists no scopes at all).

In Home Lobby:

1. Open **Settings > Sign-in** and copy the redirect URI shown there. It is `<APP_ORIGIN>/api/auth/oidc/callback`.
2. Create a client in your provider (see the notes below) and register that redirect URI.
3. Enter the **Issuer URL** exactly as the provider reports it, including any trailing slash, then the **Client ID** and **Client secret**. Save, then use the test button.
4. Optionally set **Groups claim** (default `groups`), **Allowed groups** (empty means everyone the provider signs in), and **Admin groups** (members become admins; everyone else is a regular user). Members of an admin group are always allowed in.

Account options in the same page:

- **Create new users on first sign-in** (default on). When off, only people who already have an account can sign in.
- **Match existing users by verified email** (default on). Links a new sign-in to the one account with that verified email.
- **Trust the provider's emails** (default off). Treats emails as verified even when the provider says they are not.
- **Second-step authentication levels.** `acr` values your provider sends after a second step. Home Lobby also accepts these `amr` values without any setup: `mfa`, `otp`, `hwk`, `swk`, `sms`, `fido`, `webauthn`, `totp`. When the ID token reports a second factor, people who have an authenticator app are not asked for a code again. This can be switched off under **Settings > Sign-in > Security**.

The username comes from `preferred_username`, then `name`, then the part of the email before the `@`. Usernames are unique: a name already used by another account is stored as `<name>-oidc`.

### Provider notes

These are general pointers for each provider's own admin screens. Menu names change between versions, so check your provider's documentation too. They have not been tested against every release.

- **Authentik.** Create an OAuth2/OpenID provider and an application. Client type **Confidential**, redirect URI `<APP_ORIGIN>/api/auth/oidc/callback` (strict match), scopes `openid`, `profile`, `email` and a mapping that adds `groups`. The issuer is `https://<authentik>/application/o/<slug>/` with the trailing slash. Authentik sends `email_verified` as false by default, so email matching does not work until you turn on **Trust the provider's emails** (fine when only people you manage can sign up).
- **Pocket ID.** Create an OIDC client, copy the client ID and secret, set the callback URL, and keep PKCE on. Restrict who can use the client with allowed user groups. The issuer is the root URL of your Pocket ID instance.
- **Keycloak.** Create a client with **Client authentication** on and the standard flow enabled. Add a **Group Membership** mapper to the client's dedicated scope with token claim name `groups`, **Full group path** off, and **Add to ID token** and **Add to userinfo** on. The issuer is `https://<keycloak>/realms/<realm>`. If you use roles instead of groups, set **Groups claim** to the claim that holds them, for example `realm_access.roles`.
- **Authelia.** Add a client under `identity_providers.oidc.clients` with `public: false`, an `authorization_policy`, the redirect URI, scopes `openid profile email groups`, `grant_types: [authorization_code]`, `pkce_challenge_method: S256`, and a `token_endpoint_auth_method` of `client_secret_basic` or `client_secret_post`. The issuer is your Authelia root URL.

If sign-in fails, the page shows a short reason ("Your account isn't in an allowed group", "The identity provider response could not be verified") and the server log has the details without secrets.

---

## Authenticator app codes

Each person can add an authenticator app (any time-based code app) under **Account**. Setup shows a key, asks for one code to confirm, and gives 10 single-use recovery codes. After that, sign-ins ask for a code, or a recovery code, before the session starts, unless the provider already reported a second factor (see below). Wrong codes are limited to 10 in 15 minutes.

- **Require for admins.** In **Settings > Sign-in > Security**, an admin can require authenticator codes for admin accounts. An admin without one is held at the setup screen, and forward-auth checks refuse them with `403` until they enrol.
- **Provider second factor.** By default, a provider that reports its own second factor (see [OpenID Connect](#openid-connect-sign-in)) skips Home Lobby's code step. Switch this off in the same place to always ask.
- **Reset.** An admin can reset someone's enrolment in **Settings > Users**. The person enrols again.
- **`SESSION_SECRET`.** Authenticator secrets and recovery codes are encrypted with it. Changing it makes every enrolment unusable until an admin resets it. See the [install guide](INSTALL.md#before-you-start).

---

## Branding

```env
APP_NAME=Home Lobby
APP_LOGO_URL=
```

- `APP_NAME` sets the name shown in the header, login screen, and browser tab title (for example `MyMedia`). Defaults to `Home Lobby`.
- `APP_LOGO_URL` is an optional `https://` URL (or root-relative `/...` path) to a custom SVG or PNG logo shown in the header and login screen. Leave blank to use the default icon.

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

## Ombi (Requests > Movies & TV)

[Ombi](https://ombi.io) takes movie and TV requests for setups that do not run Seerr. Home Lobby uses one service API key and the `UserName` header, so each request is made as the matching Ombi user: Ombi applies that user's request limits and permissions, and the request shows under their name in Ombi.

1. In Ombi, open Settings > Configuration and copy the API key.
2. Make sure every Home Lobby user who should request has an Ombi user imported from the same media-server account (Settings > User Importer in Ombi, for Plex, Jellyfin or Emby). Home Lobby links by the Plex, Jellyfin or Emby account id, never by name, so a Jellyfin user called "bob" is not linked to Plex "bob". Users who sign in another way (OpenID Connect, local credentials) are not linked and see "Your account is not linked to Ombi".
3. Set the variables and restart Home Lobby:

```env
OMBI_URL=http://192.168.1.10:3579
OMBI_API_KEY=
# OMBI_PREFERRED=true
```

- **Treat the key as an admin key.** Ombi's key plus `UserName` can act as any Ombi user. It lives only in the environment; Home Lobby never logs it or returns it from its API. Home Lobby also refuses to map a regular Home Lobby user to an Ombi administrator.
- Ombi alone is enough to browse (trending, popular, upcoming movies, popular TV, search), open a title, request movies and shows (all seasons or chosen seasons), see "My Requests" and cancel a pending request. The watchlist is Home Lobby's own and works with either backend. The Seerr-only extras (genres, networks, studios, issues, person and collection pages, recommendations) need Seerr.
- **Both Seerr and Ombi configured:** one backend is active for browse, requests, "My Requests" and cancel. Seerr is active unless you set `OMBI_PREFERRED=true`, which makes Ombi active. Both always feed the Recently Requested list, the "your request is available" notifications and the quota display.
- Ombi's own limits are shown as **Movies & TV (Ombi)** on the account page and enforced by Ombi; a refused request shows Ombi's message.
- Users can cancel their own request only while it is pending. Ombi does not let regular users delete requests, so Home Lobby checks ownership and deletes it with the service key.
- Notifications need the Home Lobby user and Ombi user linked, which happens at sign-in.
- Not supported: music requests (they need Ombi's Lidarr setup and TrackSeerr already covers music), 4K requests and Ombi's issue threads.
- The Settings > Connections card probes `GET /api/v1/Status/info`.

---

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

## Navidrome (music library)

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

- Home Lobby will try Shelfmark's `/api/metadata/search` first (falling back to Open Library if Shelfmark does not answer) and forward book/audiobook requests to Shelfmark (unless another service is chosen under **Settings > Request routing**).
- When `SHELFMARK_AUTO_FULFILL=false` (default), every request is forwarded to Shelfmark as a pending book request for admin review.
- When `SHELFMARK_AUTO_FULFILL=true`, Home Lobby checks Shelfmark's Prowlarr releases for a high-confidence match (matching author + title, preferred `epub`/`m4b` formats, healthy seeders, and rejecting comics/graphic novels, box sets, and non-English releases). Confident matches are queued directly via `/api/releases/download` and marked `approved`; ambiguous or missing matches fall back safely to a pending Shelfmark request.
- Admins get a quick **Shelfmark** button on each pending request to open that title in Shelfmark. Regular users never see `SHELFMARK_URL`.

#### Missing series volumes and scheduler health (Shelfmark 1.9+)

- Books and Audiobooks each get a **Missing** tab listing the volumes of series you already own that the library lacks, with a Request button per volume. It needs **Shelfmark 1.9 or newer** and a **Hardcover API token set in Shelfmark** (not in Home Lobby). Home Lobby reads Shelfmark's admin series report with `SHELFMARK_API_KEY` (an admin key) and caches it for 30 minutes, so opening the tab never starts a rebuild. The first build can take a couple of minutes; the tab shows progress. An admin can press **Refresh** to rebuild (rate limited).
- Requesting a missing volume goes through the normal Home Lobby request path, so per-user quotas, the in-flight guard, "Requested by <user> via Home Lobby" attribution and the configured fulfilment backend all apply. Home Lobby never uses Shelfmark's bulk series-gap request endpoint for users.
- Older Shelfmark answers 404 and the tab explains it needs 1.9; a missing Hardcover token is explained the same way.
- Settings > Connections shows a **Hardcover sync scheduler** line on the Shelfmark card (running, off, or stale or failing) from Shelfmark's `/api/health`. It is visible to admins only and hidden for older Shelfmark versions.
- Leave Shelfmark's **Also fulfil users' book requests** setting **off** while `SHELFMARK_AUTO_FULFILL=true`. Pick one owner: with both on, the same request can be downloaded twice.

### AudioBookRequest (audiobook requests)

[AudioBookRequest](https://github.com/markbeep/AudioBookRequest) (ABR) can fulfil audiobook requests instead of Shelfmark. Home Lobby sends every request under one service key and keeps the real requester in its own request record, the same model as Shelfmark: "Requested by <user> via Home Lobby".

1. In ABR, create a user for Home Lobby (an admin user is recommended, see below) and sign in as that user.
2. Open Settings > Account > API keys, create a key and copy it (it is shown once). Over the API: `POST /api/settings/account/api-keys` with `{"name": "home-lobby"}`.
3. Set the variables and restart Home Lobby:

```env
AUDIOBOOKREQUEST_URL=http://192.168.1.10:8000
AUDIOBOOKREQUEST_API_KEY=
```

- By default (`Automatic`), with both Shelfmark and AudioBookRequest configured, audiobook requests go to ABR and ebook requests go to Shelfmark. To change which service handles each format (for example sending audiobooks to Shelfmark while keeping ABR connected), open **Settings > Request routing**. That section appears whenever two or more services are configured for at least one format.
- **Fallback on error:** **Settings > Request routing** also has a switch (*Fall back to another service if the chosen one is down*, on by default). When the chosen service cannot be reached or answers with a `5xx` error, Home Lobby tries the next configured service for that format and records whichever one accepted the request. Validation (`4xx`) errors never fall back so a rejected request is not submitted twice.
- Only the Home Lobby server needs to reach ABR.
- Home Lobby searches ABR's Audible catalogue for the title and author to find the ASIN. If nothing matches, it files a manual request in ABR instead.
- Attribution lives in Home Lobby (My Requests, quotas, notifications). If the key belongs to an ABR admin, Home Lobby also writes the requester into the request's note so ABR's own page shows it. A non-admin key still works; the note is skipped and a warning is logged once.
- When ABR marks a request fulfilled, Home Lobby marks it available and notifies the requester within about five minutes. A fulfilled request that also appears in Audiobookshelf is picked up by the normal library check as well.
- The Settings > Connections card probes `GET /api/health`.

---

## Komga (comics and manga)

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

---

## Kavita (comics, manga and ebooks)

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

## Audiobookshelf (audiobooks and podcasts)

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

To add a launchpad service card that opens a guide directly, point it at `https://<your-host>/?guide=kindle` or `https://<your-host>/?guide=kobo`. The same works for the other guides, such as `?guide=getting-started` and `?guide=report-problems`.

---

## Hardcover (Books & Audiobooks Discovery)

Optional API token for rich **Trending Books**, **New Releases**, and genre discovery rows. When left blank, Home Lobby automatically falls back to **Open Library**.

```env
HARDCOVER_API_TOKEN=your-hardcover-api-token
```

---

## Request quotas (Home Lobby-enforced)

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

## Jellystat (stats for Jellyfin users)

Shows each signed-in Jellyfin user their own watch time, recent plays, top players and watch history, fills the Discover footer, and feeds the "Because you watched" row. Plex users keep Tautulli; both can run side by side.

Home Lobby supports **Jellystat v2** (the .NET rewrite, image `ghcr.io/jellystat/jellystat-api-core`). The older v1 (`cyfershepard/jellystat`) is no longer developed and is not supported.

1. In Jellystat, create an API key (read-only is enough, `CanView`) for your Jellyfin server.
2. Add these variables to Home Lobby:

```env
JELLYSTAT_URL=http://192.168.1.10:8080
JELLYSTAT_API_KEY=your-jellystat-api-key
```

A Jellystat key sees every user on the server, so Home Lobby asks for the signed-in user only and drops any other user's row it receives. The key is sent in the `x-api-token` header and never returned to the browser or logged. A Jellyfin account is matched to Jellystat by its Jellyfin user id.

For the "Because you watched" row, Jellystat only knows Jellyfin item ids, so Home Lobby also needs `JELLYFIN_API_KEY` to read each item's TMDB id from Jellyfin. Without it the stats pages still work and the row stays hidden for Jellyfin users.

---

## Uptime Kuma (Status tab)

Home Lobby already runs its own HTTP health probes for every Launchpad service with a Health Probe URL. Adding Uptime Kuma is optional and adds historical uptime percentages and incident banners.

```env
UPTIME_KUMA_URL=http://192.168.1.10:3001
UPTIME_KUMA_SLUG=your-status-page-slug
```

---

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

---

## Adding notifications for a new integration

Seerr and TrackSeerr notify users themselves; Home Lobby shows their inboxes. An integration that cannot (like ebook/audiobook requests) uses the shared notification capability in `server/src/services/notifications/`. The inbox routes, email channel, scheduler and bell read from registries, so none of them change.

1. Register a source in `createDefaultNotificationSourceRegistry()` (`services/notifications/index.ts`): a lowercase slug, a label, and `emailByDefault`. Users can override the email default per source in their preferences (`notificationEmail`).
2. Call `notify(userId, { source, kind, title, body, link?, dedupeKey? })` wherever the event happens. A repeated `dedupeKey` for the same user and source is a no-op, so retries and sweeps never double-notify. The in-app inbox row is always written first; email follows only if SMTP is configured, the user has an address, and their preference for that source is on. Channel failures are logged and never thrown.
3. If the integration only changes state out of band (a download finishing, a library import), also register an `AvailabilityWatcher` (`id`, `intervalMs`, `run({ notify, logger })`) in `createDefaultWatcherRegistry()`. The scheduler runs each watcher on its interval, never overlaps runs of the same watcher, and logs failures. See `services/notifications/books.ts` for the reference adapter.
4. A new delivery channel (push, webhook) is a `NotificationChannel` added to the `channels` list in `app.ts`.

The user-facing API is `GET /api/account/notifications/{inbox,unread-count,sources}` and `POST /api/account/notifications/inbox/{id/read,read-all}`.

---

## Launchpad, announcements and other features without variables

These need no environment variables. An admin sets them up inside Home Lobby.

- **Launchpad app links.** A launchpad card can carry up to four app links for phones and desktops (platform `ios`, `android`, `desktop`, or `any`). Allowed schemes are `plex:`, `plexamp:`, `jellyfin:`, `swiftfin:`, `findroid:`, `infuse:`, `vlc:`, `prologue:`, `bookplayer:`, `kybook:`, `moonreader:`, `symfonium:`, `substreamer:`, `audiobookshelf:` and `overseerr:`, plus `https` links to `apps.apple.com`, `play.google.com` and `app.plex.tv`. Links to private addresses are refused.
- **Service access by sign-in identity.** A launchpad service set to **allowlist** is limited to the people you pick. They are stored by sign-in identity (`<provider>:<id>`), so Plex, Jellyfin, Emby and OpenID Connect users can all be listed. Forward-auth (`/api/auth/verify?service=<slug>`) applies the same rule.
- **Announcements and status banners.** Admins can post announcements that show as banners on Discover, optionally with a start and end time. Users can dismiss an announcement when the admin allows it. When Uptime Kuma is set up, incidents and maintenance on its status page also show as banners.
- **Recommendations.** Discover shows a personal recommendations row built from the signed-in user's own watch history. Nothing is shared between users.
- **Library formats.** A title that exists in more than one format in your libraries (for example ebook, audiobook and comic) shows them together in one panel.
