<p align="center"><img src="docs/assets/homelobby-logo.svg" width="160" alt="Home Lobby"></p>

# Home Lobby

[![Status: active development](https://img.shields.io/badge/status-active%20development-e5a00d.svg)](docs/ROADMAP.md)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE.md)
[![Node 20](https://img.shields.io/badge/node-20-339933.svg)](https://nodejs.org/)
[![CI](https://github.com/RonFBurgundy/homelobby/actions/workflows/ci.yml/badge.svg)](https://github.com/RonFBurgundy/homelobby/actions/workflows/ci.yml)
[![Docker publish](https://github.com/RonFBurgundy/homelobby/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/RonFBurgundy/homelobby/actions/workflows/docker-publish.yml)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-29abe0.svg?logo=ko-fi&logoColor=white)](https://ko-fi.com/ronfburgundy)

**The lobby for your media server.**

One place for your users to request movies, TV, music, and books, report problems, and check service status. They sign in once and only ever talk to Home Lobby. Your other apps stay on your private network. You choose which integrations to connect, and features you have not set up stay hidden.

People can sign in with Plex, with a Jellyfin or Emby account, or through an OpenID Connect provider such as Authentik, Authelia, Keycloak, or Pocket ID. Authenticator app codes are optional. See [Choose how people sign in](docs/INSTALL.md#choose-how-people-sign-in).

<details>
<summary><strong>Screenshots</strong> (click to expand, click a picture to see it full size)</summary>

Desktop

<p>
  <a href="docs/screenshots/discover.png"><img src="docs/screenshots/discover.png" width="260" alt="Discover" title="Discover"></a>
  <a href="docs/screenshots/discover-movies.png"><img src="docs/screenshots/discover-movies.png" width="260" alt="Discover movies" title="Discover movies"></a>
  <a href="docs/screenshots/discover-music.png"><img src="docs/screenshots/discover-music.png" width="260" alt="Discover music" title="Discover music"></a>
  <a href="docs/screenshots/request-detail.png"><img src="docs/screenshots/request-detail.png" width="260" alt="Request detail" title="Request detail"></a>
  <a href="docs/screenshots/books.png"><img src="docs/screenshots/books.png" width="260" alt="Books" title="Books"></a>
  <a href="docs/screenshots/audiobooks.png"><img src="docs/screenshots/audiobooks.png" width="260" alt="Audiobooks" title="Audiobooks"></a>
  <a href="docs/screenshots/services.png"><img src="docs/screenshots/services.png" width="260" alt="Services" title="Services"></a>
  <a href="docs/screenshots/admin-theme.png"><img src="docs/screenshots/admin-theme.png" width="260" alt="Admin theme editor" title="Admin theme editor"></a>
</p>

Phone

<p>
  <a href="docs/screenshots/mobile-discover.png"><img src="docs/screenshots/mobile-discover.png" width="140" alt="Discover" title="Discover"></a>
  <a href="docs/screenshots/mobile-books.png"><img src="docs/screenshots/mobile-books.png" width="140" alt="Books" title="Books"></a>
  <a href="docs/screenshots/mobile-audiobooks.png"><img src="docs/screenshots/mobile-audiobooks.png" width="140" alt="Audiobooks" title="Audiobooks"></a>
</p>

All pictures are in [docs/screenshots](docs/screenshots/).

</details>

## What it does

- **Sign in your way.** Plex, Jellyfin (username and password or Quick Connect), Emby, or any OpenID Connect provider. Accounts are linked only by a verified email, usernames are unique, and users can add an authenticator app with recovery codes. Admins can require one for admin accounts. On a server with no Plex, Jellyfin, Emby, or identity-provider admin, the first person to sign in becomes the admin. See [Security](docs/SECURITY.md).
- **Discover.** One scrolling home page with `All`, `Movies`, `TV`, `Music`, `Books`, and `Audiobooks` views, a `Recently Requested` row, a personal "Because you watched" row, recently added comics and new podcast episodes, live search across your connected services, and per-user row reordering and hiding. Titles already in your library show as available.
- **Request.** Movies and TV through Seerr (Overseerr, Jellyseerr) or Ombi, music through TrackSeerr, ebooks through Shelfmark, and audiobooks through Shelfmark or AudioBookRequest. When more than one service can handle a type, the admin picks which one does ebooks and which does audiobooks, with automatic fallback if one is down. Each request is attributed to the signed-in user, and users can report issues on titles.
- **Browse and download.** Ebooks from Calibre-Web, audiobooks and podcasts from Audiobookshelf, comics and manga from Komga or Kavita, and your own music from Navidrome. Files download through Home Lobby, and ebooks can be sent to a Kindle or Kobo by email. A library panel shows every format you own for a title. Each library has genre rows and a saved list, and Books and Audiobooks show the volumes missing from series you have started (needs Shelfmark 1.9 or later).
- **Know what is up.** Service launchpad with live status LEDs and optional native-app links, announcements and Uptime Kuma incident banners, personal watch stats from Tautulli (Plex) or Jellystat (Jellyfin), and server upgrade goals.
- **Stay notified.** In-app notifications when a request is approved, available, or declined, plus optional personal webhooks to Discord, Slack, or ntfy, and delivery through Apprise.
- **Control access.** Turn features off globally or per user, and limit a launchpad service to chosen people by their sign-in identity.
- **Make it yours.** Set the app name and logo, and edit the colour theme from the admin panel. See [Theming](docs/CONFIGURATION.md#theming).
- **Gate other apps.** Use Home Lobby's sign-in as a forward-auth check in front of any standalone web app. See [Cloudflare Tunnel and forward-auth](docs/FORWARD_AUTH_GATE.md).

Home Lobby is built for your server's users, not as an admin console. It never connects to `*arr` apps or download clients, and it never needs a Docker socket. See the [roadmap](docs/ROADMAP.md) for what is planned and what is out of scope.

## Quick start

This example uses Plex sign-in, so you need a Plex server and its token. Jellyfin, Emby, and OpenID Connect are set up the same way afterwards; see [Choose how people sign in](docs/INSTALL.md#choose-how-people-sign-in). Create a `.env` file next to the compose file:

```bash
APP_ORIGIN=https://home.example.com
SESSION_SECRET=<output of: openssl rand -hex 32>
PLEX_SERVER_URL=http://192.168.1.10:32400
PLEX_SERVER_TOKEN=<your Plex token>
```

Then save this as `docker-compose.yml` and run `docker compose up -d`:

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

Open `http://<host>:3001` and sign in with the Plex account that owns the server. That account becomes the admin. Put Home Lobby behind HTTPS before exposing it, and set `APP_ORIGIN` to the exact public URL. Details, Unraid, and updating are in the [install guide](docs/INSTALL.md).

## Documentation

- [Install guide](docs/INSTALL.md): Docker Compose, Unraid, choosing how people sign in, reverse proxies, updating.
- [Configuration reference](docs/CONFIGURATION.md): every environment variable, plus theming.
- [Setting up integrations](docs/INTEGRATIONS_SETUP.md): sign-in (Plex, Jellyfin, Emby, OpenID Connect), Seerr, Ombi, TrackSeerr, Shelfmark, AudioBookRequest, Calibre-Web, Audiobookshelf, Komga, Kavita, Navidrome, Tautulli, Jellystat, Uptime Kuma, SMTP, Apprise.
- [Cloudflare Tunnel and forward-auth](docs/FORWARD_AUTH_GATE.md): expose Home Lobby, and protect standalone apps.
- [External services](docs/EXTERNAL_SERVICES.md): everything Home Lobby talks to and when.
- [Security](docs/SECURITY.md): the security model and how to report a vulnerability.
- [Architecture](docs/ARCHITECTURE.md) and [UI kit](docs/UI_KIT.md).
- [Roadmap](docs/ROADMAP.md).
- [Contributing](CONTRIBUTING.md) and [adding an integration](docs/ADDING_AN_INTEGRATION.md).

## License

Home Lobby is released under the [GNU General Public License v3.0](LICENSE.md).
