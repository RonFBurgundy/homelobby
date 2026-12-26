<p align="center"><img src="docs/assets/homelobby-logo.svg" width="160" alt="Home Lobby"></p>

# Home Lobby

[![Release](https://img.shields.io/github/v/release/RonFBurgundy/homelobby?color=e5a00d)](https://github.com/RonFBurgundy/homelobby/releases)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE.md)
[![CI](https://github.com/RonFBurgundy/homelobby/actions/workflows/ci.yml/badge.svg)](https://github.com/RonFBurgundy/homelobby/actions/workflows/ci.yml)
[![Docker publish](https://github.com/RonFBurgundy/homelobby/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/RonFBurgundy/homelobby/actions/workflows/docker-publish.yml)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-29abe0.svg?logo=ko-fi&logoColor=white)](https://ko-fi.com/ronfburgundy)

**One front door for your media server.**

You run Plex or Jellyfin, plus Seerr, Calibre-Web, Audiobookshelf and a few more apps. Your users don't want six logins and six bookmarks. Home Lobby gives them one site where they request movies, TV, music and books, read and listen, report problems, and see what's up. You keep every other app on your LAN.

<p align="center">
  <a href="docs/screenshots/discover.png"><img src="docs/screenshots/discover.png" width="720" alt="Discover: one home page for movies, TV, music and books"></a>
</p>

## At a glance

- **One sign-in.** Plex, Jellyfin, Emby or your own identity provider (Authentik, Authelia, Keycloak, Pocket ID). Authenticator codes are optional.
- **One home page.** Movies, TV, music, books and audiobooks in one feed. Stuff you already have shows as available.
- **Request anything.** Movies and TV through Seerr or Ombi, music through TrackSeerr, books through Shelfmark or AudioBookRequest.
- **Read, listen, download.** Ebooks, audiobooks, podcasts, comics and your music library, with Send to Kindle and Kobo.
- **Problems get seen.** Issues from every app land on one page with the real title and cover. Even Plex's own "Report an issue" shows up.
- **Hides what you don't use.** Only connect what you run. Everything else stays out of sight.

<details>
<summary><strong>📸 Screenshots</strong></summary>

Desktop

<p>
  <a href="docs/screenshots/discover-movies.png"><img src="docs/screenshots/discover-movies.png" width="260" alt="Movies" title="Movies"></a>
  <a href="docs/screenshots/request-detail.png"><img src="docs/screenshots/request-detail.png" width="260" alt="A title's window" title="A title's window"></a>
  <a href="docs/screenshots/requests.png"><img src="docs/screenshots/requests.png" width="260" alt="My Requests" title="My Requests"></a>
  <a href="docs/screenshots/issues.png"><img src="docs/screenshots/issues.png" width="260" alt="Issues from every app, including Plex reports" title="Issues from every app, including Plex reports"></a>
  <a href="docs/screenshots/books.png"><img src="docs/screenshots/books.png" width="260" alt="Books" title="Books"></a>
  <a href="docs/screenshots/audiobooks.png"><img src="docs/screenshots/audiobooks.png" width="260" alt="Audiobooks" title="Audiobooks"></a>
  <a href="docs/screenshots/guides.png"><img src="docs/screenshots/guides.png" width="260" alt="Guides" title="Guides"></a>
  <a href="docs/screenshots/services.png"><img src="docs/screenshots/services.png" width="260" alt="Launchpad" title="Launchpad"></a>
  <a href="docs/screenshots/settings.png"><img src="docs/screenshots/settings.png" width="260" alt="Admin settings" title="Admin settings"></a>
  <a href="docs/screenshots/admin-theme.png"><img src="docs/screenshots/admin-theme.png" width="260" alt="Theme editor" title="Theme editor"></a>
</p>

Phone

<p>
  <a href="docs/screenshots/mobile-discover.png"><img src="docs/screenshots/mobile-discover.png" width="140" alt="Discover" title="Discover"></a>
  <a href="docs/screenshots/mobile-requests.png"><img src="docs/screenshots/mobile-requests.png" width="140" alt="My Requests" title="My Requests"></a>
  <a href="docs/screenshots/mobile-issues.png"><img src="docs/screenshots/mobile-issues.png" width="140" alt="Issues" title="Issues"></a>
  <a href="docs/screenshots/mobile-books.png"><img src="docs/screenshots/mobile-books.png" width="140" alt="Books" title="Books"></a>
  <a href="docs/screenshots/mobile-audiobooks.png"><img src="docs/screenshots/mobile-audiobooks.png" width="140" alt="Audiobooks" title="Audiobooks"></a>
</p>

Names in the screenshots are replaced. All pictures are in [docs/screenshots](docs/screenshots/).

</details>

<details>
<summary><strong>🔌 What it works with</strong></summary>

Connect what you run and skip the rest. Anything you don't set up stays hidden.

| What | Apps |
|---|---|
| Sign-in | Plex, Jellyfin (password or Quick Connect), Emby, any OpenID Connect provider |
| Movies & TV requests | Seerr (Overseerr, Jellyseerr), Ombi |
| Music | TrackSeerr for requests, Navidrome for your own library |
| Ebooks | Calibre-Web to read and download, Shelfmark to request |
| Audiobooks & podcasts | Audiobookshelf to listen and download, Shelfmark or AudioBookRequest to request |
| Comics & manga | Komga, Kavita |
| Watch stats | Tautulli (Plex), Jellystat (Jellyfin) |
| Status & alerts | Uptime Kuma banners, SMTP email, Apprise, Discord/Slack/ntfy webhooks |

Home Lobby never talks to `*arr` apps or download clients and never needs the Docker socket. Setup for each one is in [Setting up integrations](docs/INTEGRATIONS_SETUP.md).

</details>

<details>
<summary><strong>✨ Everything it does</strong></summary>

**For your users**
- **Discover.** `All`, `Movies`, `TV`, `Music`, `Books` and `Audiobooks` views, a Recently Requested row, "Because you watched", new comics and podcast episodes, and live search across everything. Rows can be reordered or hidden per person.
- **Request.** Every request is tied to the person who made it. Seerr's request options and 4K work the same as in Seerr.
- **Watchlist.** Plex users see and edit their real Plex watchlist. Everyone else gets a Home Lobby list.
- **Read and listen.** Download ebooks, audiobooks, podcasts and comics, or send ebooks to a Kindle or Kobo by email. Books and Audiobooks show the volumes you're missing from series you've started.
- **Report a problem.** From any title, from My Requests, or from the Issues page. The reporter can follow the conversation.
- **Stay in the loop.** Notifications when a request is approved, ready or declined, plus optional personal webhooks.
- **Guides.** Step-by-step help for Kindle, Kobo, audiobook players, comic readers, music apps, authenticator apps and Jellyfin Quick Connect.

**For you, the admin**
- **One Issues page.** Issues from Seerr, Ombi, TrackSeerr and Home Lobby's own book and music reports, with the real title, cover and episode. Tap one to open that title.
- **Plex reports.** What users report inside Plex syncs in every 5 minutes, and you get a notification. Resolve it in Home Lobby.
- **Pick who handles what.** When two apps can do ebooks or audiobooks, choose which one, with fallback if it's down.
- **Control access.** Turn features off for everyone or per person, and limit launchpad links to chosen people.
- **Launchpad and status.** Links to your apps with live status lights, announcements, Uptime Kuma incident banners and upgrade goals.
- **Make it yours.** App name, logo and the whole colour theme from the admin panel.
- **Gate other apps.** Use Home Lobby's sign-in as a forward-auth check in front of any web app.

</details>

## Quick start

You need Docker and a Plex, Jellyfin or Emby server (or an OpenID Connect provider). This example uses Plex.

**1.** Make a `.env` file:

```bash
APP_ORIGIN=https://home.example.com
SESSION_SECRET=<output of: openssl rand -hex 32>
PLEX_SERVER_URL=http://192.168.1.10:32400
PLEX_SERVER_TOKEN=<your Plex token>
```

**2.** Save this next to it as `docker-compose.yml` and run `docker compose up -d`:

```yaml
services:
  homelobby:
    image: ghcr.io/ronfburgundy/homelobby:latest
    container_name: homelobby
    restart: unless-stopped
    user: "1000:1000"
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    ports:
      - "3001:3001"
    env_file:
      - .env
    environment:
      NODE_ENV: production
      DATA_DIR: /data
    volumes:
      - homelobby_data:/data

volumes:
  homelobby_data:
```

**3.** Open `http://<host>:3001` and sign in with the Plex account that owns the server. That account is the admin. Add your other apps from the admin panel or `.env`.

Put it behind HTTPS before you share it, and set `APP_ORIGIN` to the exact public URL.

<details>
<summary><strong>Jellyfin, Emby, OpenID Connect, Unraid, updating</strong></summary>

- Other sign-in options: [Choose how people sign in](docs/INSTALL.md#choose-how-people-sign-in).
- Unraid template, reverse proxies and updating: [Install guide](docs/INSTALL.md).
- Every setting: [Configuration reference](docs/CONFIGURATION.md).

</details>

<details>
<summary><strong>Which image tag?</strong></summary>

`:latest` is the stable release. `:dev` is the testing channel: it updates whenever a change passes the tests, and it can break. Most people should stay on `:latest`. Each `:dev` build is also tagged `:dev-<commit>` so you can go back to an exact build. Releases are listed in the [changelog](CHANGELOG.md).

</details>

<details>
<summary><strong>Is it safe to put on the internet?</strong></summary>

That's what it's built for. Home Lobby is the only thing your users reach; your other apps stay on your LAN and it talks to them for you. It runs as a non-root, read-only container, never runs shell commands and never needs the Docker socket. Sessions are signed cookies, changes are CSRF-protected, sign-in is rate limited, and API keys are never sent to the browser. Details and how to report a problem: [Security](docs/SECURITY.md).

</details>

## Docs

- [Install guide](docs/INSTALL.md) · [Configuration](docs/CONFIGURATION.md) · [Setting up integrations](docs/INTEGRATIONS_SETUP.md)
- [Cloudflare Tunnel and forward-auth](docs/FORWARD_AUTH_GATE.md) · [External services](docs/EXTERNAL_SERVICES.md) · [Security](docs/SECURITY.md)
- [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)
- For contributors: [Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [UI kit](docs/UI_KIT.md) · [Adding an integration](docs/ADDING_AN_INTEGRATION.md)

## License

[GNU General Public License v3.0](LICENSE.md).
