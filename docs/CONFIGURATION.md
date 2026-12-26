# Configuration reference

Home Lobby is configured with environment variables, read once at startup. Per-service settings are covered step by step in [Setting up integrations](INTEGRATIONS_SETUP.md). Appearance is set in the admin panel; see [Theming](#theming).

Variables are checked when the server starts. An invalid value (for example a port outside 1-65535) stops startup with an error.

- [Server](#server)
- [Sessions and cookies](#sessions-and-cookies)
- [Plex](#plex)
- [Jellyfin](#jellyfin)
- [Emby](#emby)
- [OpenID Connect](#openid-connect)
- [Integrations](#integrations)
- [Books and e-readers](#books-and-e-readers)
- [Notifications and webhooks](#notifications-and-webhooks)
- [Request quotas](#request-quotas)
- [Status probes](#status-probes)
- [Theming](#theming)

"Required" below means Home Lobby will not start, or sign-in will not work, without it. Everything else can be left unset. You need at least one working sign-in method: [Plex](#plex), [Jellyfin](#jellyfin), [Emby](#emby), or [OpenID Connect](#openid-connect).

## Server

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development`, `production`, or `test`. The Docker image sets `production`. Production requires `SESSION_SECRET` and turns on secure cookies by default. |
| `PORT` | No | `3001` | Port the server listens on (1-65535). |
| `HOST` | No | `0.0.0.0` | Address the server binds to. |
| `READ_ONLY` | No | `false` | For development or testing copies only. `true` (or `1`) turns off every background job, makes outbound notifications (email, webhook, Apprise) do nothing, and refuses every write request with `403` and code `read_only`. Sign-in is refused too, so enter the copy with an existing session. A banner tells users the copy is read-only. |
| `DATA_DIR` | No | `./data` | Folder for the SQLite database. The Docker image sets `/data`; mount a volume there. |
| `FRONTEND_DIST_DIR` | No | unset | Folder holding the built web app. The Docker image sets `/app/frontend/dist`. Leave unset in local development, where Vite serves the app. |
| `APP_NAME` | No | `Home Lobby` | Name shown in the header, login screen, and page title (1-64 characters). An admin can also change the name while the app runs; a saved name wins over the variable. |
| `APP_LOGO_URL` | No | unset | Custom logo: an `http(s)` URL or a root-relative path such as `/logo.svg` (max 500 characters). |
| `APP_ORIGIN` | Yes in practice | `http://localhost:5173` | The exact public URL users visit, for example `https://home.example.com`. Used for CSRF and origin checks, so sign-in fails if it does not match. Must be a valid URL. |
| `LOG_LEVEL` | No | `info` in production, `debug` otherwise | Least severe event written to the log: `fatal`, `error`, `warn`, `info`, `debug`, or `trace`. Health checks are never logged. |
| `LOG_FORMAT` | No | `pretty` | `pretty` writes one readable line per event. `json` writes raw JSON lines; use it for log collectors. |
| `ADDITIONAL_ORIGINS` | No | empty | Extra origins (comma-separated) allowed to use the UI, e.g. a LAN address `http://192.168.1.10:3010`. Bare `http(s)` origins only (no path or credentials). Plain HTTP on the LAN sends the session cookie unencrypted on your network. Cookies and HSTS are decided per request: the `APP_ORIGIN` host keeps `COOKIE_DOMAIN` and Secure, other hosts get host-only cookies that are Secure only over https. OIDC sign-in started on an additional origin completes on `APP_ORIGIN`. |
| `TRUST_PROXY` | No | unset (off) | Which proxies to trust for `X-Forwarded-For` and `X-Forwarded-Proto`. Empty or `false` trusts none, `true` trusts all, anything else is passed through as an IP or CIDR such as `172.17.0.1`. Set it when Home Lobby is behind a reverse proxy or tunnel, so rate limits and secure cookies see the real client. Signed-in users are limited to 600 requests per minute each; signed-out visitors and sign-in are limited to 120 per minute per IP. Without it behind a proxy, all signed-out visitors share one limit, and Home Lobby logs a warning the first time it sees `X-Forwarded-For` while this is unset. |

## Sessions and cookies

| Variable | Required | Default | Description |
|---|---|---|---|
| `SESSION_SECRET` | Yes in production | unset | Key used to sign session cookies. In production it must be at least 32 characters and placeholder values (anything containing `change-me`, `changeme`, `replace`, `example` or `dev-only-insecure`) are rejected at startup. Generate one with `openssl rand -hex 32`. Outside production a fixed insecure development value is used when this is unset. It also seals authenticator-app secrets, recovery codes, the stored OpenID Connect client secret and Plex user tokens (used for Plex watchlist sync), so changing it signs everyone out, pauses Plex watchlist sync until each person signs in with Plex again, makes existing authenticator enrolments unusable (admins reset them in Settings > Users and people enrol again) and means the OIDC client secret must be entered again. Home Lobby logs one warning at startup when it finds stored secrets it can no longer open. |
| `SESSION_TTL_DAYS` | No | `14` | How long a sign-in lasts, 1-90 days. |
| `COOKIE_SECURE` | No | `true` in production, otherwise `false` | `true` or `false`. Secure cookies only travel over HTTPS. Set `false` only for local HTTP testing of a production build. |
| `COOKIE_DOMAIN` | No | unset | Shares the session cookie across subdomains for [forward-auth](FORWARD_AUTH_GATE.md#option-b-optional-forward-auth-gate-for-standalone-subdomain-apps), for example `.example.com`. Must be a valid domain. |

## Plex

Plex sign-in is on only when both `PLEX_SERVER_URL` and `PLEX_SERVER_TOKEN` are set.

| Variable | Required | Default | Description |
|---|---|---|---|
| `PLEX_SERVER_URL` | Yes, for Plex sign-in | empty | Base URL of your Plex server, for example `http://192.168.1.10:32400`. |
| `PLEX_SERVER_TOKEN` | Yes, for Plex sign-in | empty | An `X-Plex-Token` for your server. Used to check that a user has access to it. |
| `PLEX_MACHINE_ID` | No | empty | Your server's `machineIdentifier`. When blank it is read from `PLEX_SERVER_URL/identity`. |
| `PLEX_CLIENT_IDENTIFIER` | No | `homelobby` | Client identifier sent to Plex during PIN sign-in. |

## Jellyfin

Jellyfin is both a sign-in method and a library source. Set up steps are in [Jellyfin](INTEGRATIONS_SETUP.md#jellyfin-sign-in-and-library-availability).

| Variable | Required | Default | Description |
|---|---|---|---|
| `JELLYFIN_URL` | Yes, for Jellyfin sign-in | empty | Base URL of your Jellyfin server, for example `http://192.168.1.10:8096`. Setting it turns on username and password sign-in with Jellyfin accounts. |
| `JELLYFIN_API_KEY` | No | empty | Jellyfin API key (Dashboard > API Keys). Turns on library availability ("In library" on Discover). Without it, sign-in still works. |

## Emby

Emby is both a sign-in method and a library source. Set up steps are in [Emby](INTEGRATIONS_SETUP.md#emby-sign-in-and-library-availability).

| Variable | Required | Default | Description |
|---|---|---|---|
| `EMBY_URL` | Yes, for Emby sign-in | empty | Base URL of your Emby server, for example `http://192.168.1.11:8096`. Setting it turns on username and password sign-in with local Emby accounts. |
| `EMBY_API_KEY` | No | empty | Emby API key (Dashboard > Advanced > API Keys). Turns on the Emby user list in Settings > Users and library availability ("In library" on Discover). Without it, sign-in still works. |

## OpenID Connect

You can set these here or in **Settings > Sign-in**. A value set in the environment wins over a saved value, and the matching field is locked in the admin page. When `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` are all set, OpenID Connect is on and cannot be turned off from the admin page. Other options (create users on first sign-in, match by verified email, trust the provider's emails, second-step `acr` values) are set only in the admin page. Set-up steps are in [OpenID Connect sign-in](INTEGRATIONS_SETUP.md#openid-connect-sign-in).

| Variable | Required | Default | Description |
|---|---|---|---|
| `OIDC_ISSUER` | No | empty | Issuer URL, exactly as the provider reports it. Must be `https`. |
| `OIDC_CLIENT_ID` | No | empty | Client ID from your provider. |
| `OIDC_CLIENT_SECRET` | No | empty | Client secret. A secret saved in the admin page is encrypted with `SESSION_SECRET`; see [Sessions and cookies](#sessions-and-cookies). |
| `OIDC_LABEL` | No | `Single sign-on` | Text on the sign-in button. |
| `OIDC_GROUPS_CLAIM` | No | `groups` | Name of the claim that holds the user's groups. |
| `OIDC_ALLOWED_GROUPS` | No | empty (everyone the provider signs in) | Comma-separated groups allowed to sign in. Members of an admin group are always allowed. |
| `OIDC_ADMIN_GROUPS` | No | empty (nobody is admin) | Comma-separated groups whose members become admins. |

The redirect URI to register with your provider is `<APP_ORIGIN>/api/auth/oidc/callback`.

## Integrations

Each integration is optional. Leave its variables empty to turn it off. URLs should point at the private address of the service (see [Setting up integrations](INTEGRATIONS_SETUP.md)).

| Variable | Default | Description |
|---|---|---|
| `SEERR_URL`, `SEERR_API_KEY` | empty | Seerr, Overseerr, or Jellyseerr for Movies and TV. |
| `OMBI_URL`, `OMBI_API_KEY` | empty | Ombi for movie and TV requests (admin-grade key). See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `OMBI_PREFERRED` | `false` | `true` makes Ombi the active browse and request backend when Seerr is also configured. |
| `APPRISE_URL`, `APPRISE_CONFIG_KEY` | empty | Apprise API as a notification channel, using one stored config key. See [Apprise](INTEGRATIONS_SETUP.md#apprise-notification-delivery). |
| `APPRISE_TAGS`, `APPRISE_ADMIN_TAGS` | empty | Tags users may choose, and tags only administrators may choose. |
| `APPRISE_USERNAME`, `APPRISE_PASSWORD` | empty | HTTP Basic login for an Apprise server with auth on. |
| `TRACKSEERR_URL`, `TRACKSEERR_API_KEY` | empty | TrackSeerr for music. |
| `TRACKSEERR_INTERNAL_SECRET` | empty | TrackSeerr's `INTERNAL_CORE_SECRET`, at least 32 characters. Lets Home Lobby sign per-user assertions so TrackSeerr can attribute requests to the right Plex user. |
| `CALIBRE_WEB_URL`, `CALIBRE_WEB_USERNAME`, `CALIBRE_WEB_PASSWORD` | empty | Calibre-Web OPDS library. Use a dedicated read-only account. |
| `AUDIOBOOKSHELF_URL`, `AUDIOBOOKSHELF_API_KEY` | empty | Audiobookshelf, read-only: browse audiobooks, availability badges, downloads. If the account can see a podcast library, the Podcasts page appears with no extra variables. |
| `SHELFMARK_URL`, `SHELFMARK_API_KEY` | empty | Shelfmark for ebook and audiobook search and requests. |
| `SHELFMARK_AUTO_FULFILL` | `false` | `true` or `false`. When `true`, a request with a high-confidence release is queued in Shelfmark automatically; otherwise it waits for approval. |
| `KOMGA_URL`, `KOMGA_API_KEY` | empty | Komga, read-only: browse comics and manga series and download volumes. See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `KAVITA_URL`, `KAVITA_API_KEY` | empty | Kavita 0.9.x, read-only: browse comics, manga and ebook series and download volumes next to Komga. See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `NAVIDROME_URL`, `NAVIDROME_API_KEY` or `NAVIDROME_USERNAME` + `NAVIDROME_PASSWORD` | empty | Navidrome (or another OpenSubsonic server), read-only: Music Library page and "In Library" badges on music discovery. Prefer the API key. See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `AUDIOBOOKREQUEST_URL`, `AUDIOBOOKREQUEST_API_KEY` | empty | AudioBookRequest for audiobook requests. Set both to route audiobook requests there instead of Shelfmark. See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `HARDCOVER_API_TOKEN` | empty | Hardcover token for book discovery rows. When unset, Home Lobby falls back to Open Library. |
| `TAUTULLI_URL`, `TAUTULLI_API_KEY` | empty | Tautulli for per-user watch stats. |
| `JELLYSTAT_URL`, `JELLYSTAT_API_KEY` | empty | Jellystat v2 for per-user watch stats of Jellyfin accounts (the Tautulli equivalent). The "Because you watched" row also needs `JELLYFIN_API_KEY`. See [Integrations setup](INTEGRATIONS_SETUP.md). |
| `TAUTULLI_CACHE_TTL_MS` | `120000` | How long each user's Tautulli response is cached, 5000-600000 ms. |
| `UPTIME_KUMA_URL`, `UPTIME_KUMA_SLUG` | empty | Uptime Kuma status page. |

## Features

Settings has a Features tab where an admin can turn off any feature that is set up. A feature that is off disappears from the menus for everyone, and the server refuses its requests, so a bookmarked page or an old browser tab stops working too.

A switch can only turn off something that is already set up. It cannot turn on a feature whose variables are missing; those are listed under "Not set up", with a shortcut to Connections. Turning a feature off keeps its data: requests, issues, history and settings are all still there when you turn it back on.

## Users

**Settings > Users** is where an admin manages who can use Home Lobby.

- The list shows every user on your Plex server (the owner plus everyone the server is shared with), whether they have signed in yet or not, with their sign-in status and role. It is read from Plex live when the page loads, not stored in Home Lobby.
- **Feature access** denies individual features to a user. It can be set before that user has ever signed in, and takes effect on their first sign-in. Admins always keep access.
- **Request limits** for ebook and audiobook requests are set here too (see [Request quotas](#request-quotas)).

## Books and e-readers

These send ebooks to a Kindle or Kobo by email. See [SMTP e-reader delivery](INTEGRATIONS_SETUP.md#smtp-e-reader-delivery-send-to-kindle--kobo).

| Variable | Default | Description |
|---|---|---|
| `SMTP_HOST` | empty | SMTP server hostname. Delivery is off while this is empty. |
| `SMTP_PORT` | `587` | SMTP port (1-65535). |
| `SMTP_SECURE` | `true` when `SMTP_PORT` is `465`, otherwise `false` | `true` uses implicit TLS from the first byte. Leave `false` for STARTTLS on 587. |
| `SMTP_USER`, `SMTP_PASS` | empty | SMTP login. |
| `SMTP_FROM` | empty | Sender address. Users add it to their Kindle's approved senders list. |
| `ONBOARDING_LINK_HOSTS` | `www.plexamp.com`, `plexamp.com`, `listenbrainz.org`, `www.amazon.com`, `www.kobo.com`, `help.kobo.com` | Comma-separated hosts that onboarding and guide cards may link to. Not listed in `.env.example`. |

## Notifications and webhooks

| Variable | Default | Description |
|---|---|---|
| `USER_WEBHOOKS_ENABLED` | `true` | `true` or `false`. Lets users send their own notifications to a webhook. |
| `USER_WEBHOOK_ALLOWED_HOSTS` | `discord.com,discordapp.com,ntfy.sh,hooks.slack.com` | Comma-separated public hosts users may target. Subdomains are included. Never add hosts on your LAN. |
| `REQUEST_WATCH_INTERVAL_MS` | `180000` | How often Home Lobby polls Seerr for request status changes, in ms. Values below `60000` are raised to `60000`. Not validated at startup: a non-numeric value falls back to the default. |
| `INBOUND_WEBHOOK_SECRET_SEERR` | unset | Bearer secret that lets Seerr push status changes instantly to `/api/hooks/seerr`. At least 16 characters; shorter or unset leaves the endpoint disabled (it answers 404). See [Seerr setup](INTEGRATIONS_SETUP.md#seerr--overseerr--jellyseerr-requests--movies--tv). |

`INBOUND_WEBHOOK_SECRET_<INTEGRATION>` follows one naming rule: the integration slug in upper case.

## Request quotas

Seerr and TrackSeerr enforce their own quotas. Home Lobby enforces limits for ebook and audiobook requests. Admins are exempt.

| Variable | Default | Description |
|---|---|---|
| `REQUEST_LIMIT_BOOKS_EBOOK` | unset (unlimited) | Ebook requests allowed per window. `0` disables ebook requests. |
| `REQUEST_LIMIT_BOOKS_AUDIOBOOK` | unset (unlimited) | Audiobook requests allowed per window. `0` disables audiobook requests. |
| `REQUEST_LIMIT_DAYS_BOOKS` | `7` | Window length in days, 1-365. |

An invalid value logs a warning and is treated as unlimited (or as 7 days for the window). These variables are read straight from the environment, not through the startup check.

An admin can also change these limits and the window while the app runs. A saved value wins over the variable. Going back to the server default restores the variable.

Admins can see what is connected and which variables are still missing under **Settings** > **Connections**. It shows variable names only, never values.

## Status probes

| Variable | Default | Description |
|---|---|---|
| `STATUS_PROBE_INTERVAL_MS` | `60000` | How often service health is checked, 5000-600000 ms. |
| `STATUS_PROBE_TIMEOUT_MS` | `5000` | How long one check waits for an answer, 1000-15000 ms. |

## Theming

Admins can change Home Lobby's colours without touching the server.

1. Sign in as an admin, open **Settings**, then **Branding**.
2. Start from a preset (**Obsidian & Amber**, **Midnight Blue**, or **Forest Green**), or edit individual colours with the pickers. Changes preview live.
3. Click **Save** to apply the theme for every user, including the sign-in page. Unsaved previews are discarded when you leave the section.
4. **Reset to Obsidian & Amber** restores the default.

Colours are `#rrggbb` values. Home Lobby refuses to save a theme whose text and background colours fall below its contrast minimums, and shows contrast warnings while you edit. The theme is stored in the database in `DATA_DIR`, so it survives updates. The app name and logo are set with `APP_NAME` and `APP_LOGO_URL`, not in the theme editor.
