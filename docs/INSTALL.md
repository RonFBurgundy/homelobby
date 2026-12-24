# Install guide

Home Lobby runs as one container. This guide covers Docker Compose and Unraid. After it is running, connect your services with [Setting up integrations](INTEGRATIONS_SETUP.md).

- [Before you start](#before-you-start)
- [Docker Compose](#docker-compose)
- [Unraid](#unraid)
- [Choose how people sign in](#choose-how-people-sign-in)
- [First sign-in](#first-sign-in)
- [Reverse proxies and the public URL](#reverse-proxies-and-the-public-url)
- [Backups](#backups)
- [Updating](#updating)
- [Running from source](#running-from-source)

## Before you start

You need:

- A way for people to sign in: a Plex server and its `X-Plex-Token` ([Plex setup](INTEGRATIONS_SETUP.md#plex)), a Jellyfin or Emby server, or an OpenID Connect provider. See [Choose how people sign in](#choose-how-people-sign-in).
- The public URL users will visit, for example `https://home.example.com`. It must match `APP_ORIGIN` exactly.
- A random secret for signing sessions: `openssl rand -hex 32`. Keep it; see the warning below.

The image is public: `ghcr.io/ronfburgundy/homelobby:latest`. No registry login is needed.

> **Keep `SESSION_SECRET` stable.** It signs session cookies and also encrypts authenticator-app secrets, recovery codes, and the stored OpenID Connect client secret. If you change or lose it, everyone is signed out, existing authenticator enrolments stop working (an admin resets them in **Settings > Users** and people enrol again), and the OpenID Connect client secret must be entered again. Home Lobby logs a warning at startup when it finds stored secrets it can no longer open. Restoring the old value fixes all of this. Back it up with your `.env` file.

## Docker Compose

Create a `.env` file:

```bash
APP_ORIGIN=https://home.example.com
SESSION_SECRET=<output of: openssl rand -hex 32>
PLEX_SERVER_URL=http://192.168.1.10:32400
PLEX_SERVER_TOKEN=<your Plex token>
# Set when behind a reverse proxy or tunnel on the same Docker network or host:
# TRUST_PROXY=172.17.0.1
```

Create `docker-compose.yml` next to it:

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

Start it:

```bash
docker compose up -d
```

The container runs as a non-root user (uid 1000), with a read-only root filesystem and no extra capabilities. The only writable places are `/data` (SQLite database) and `/tmp`. If you use a bind mount for `/data` instead of a named volume, make it writable by uid 1000.

Every variable you can set is listed in the [configuration reference](CONFIGURATION.md). The repository's own `docker-compose.yml` builds the image from source instead of pulling it.

## Unraid

Home Lobby ships an Unraid template, [`unraid/homelobby.xml`](../unraid/homelobby.xml), that runs as Unraid's `nobody:users` (99:100) with a read-only root filesystem, all capabilities dropped, and `no-new-privileges`.

1. Copy the template to your server. Download `homelobby.xml` from the repository and save it as `/boot/config/plugins/dockerMan/templates-user/my-homelobby.xml`. Over SSH:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/RonFBurgundy/homelobby/main/unraid/homelobby.xml \
     -o /boot/config/plugins/dockerMan/templates-user/my-homelobby.xml
   ```

2. Pre-create the data folder so Docker does not create it as root:

   ```bash
   mkdir -p /mnt/user/appdata/homelobby && chown 99:100 /mnt/user/appdata/homelobby
   ```

   Keep the `appdata` share on cache only (or map `/mnt/cache/appdata/homelobby`) so SQLite locking is reliable.
3. In the Unraid web UI, go to **Docker**, then **Add Container**, and pick **homelobby** from the **Template** list.
4. Fill in `APP_ORIGIN`, `SESSION_SECRET`, `PLEX_SERVER_URL`, and `PLEX_SERVER_TOKEN`, then click **Apply**.

More detail, including `TRUST_PROXY` values for common proxy layouts, is in the [Unraid guide](../unraid/README.md).

## Choose how people sign in

You can enable more than one method. Each person has one account, even if they use several methods.

- **Plex.** Set `PLEX_SERVER_URL` and `PLEX_SERVER_TOKEN`. Only people with access to your Plex server can sign in, and the server owner becomes admin. See [Plex](INTEGRATIONS_SETUP.md#plex).
- **Jellyfin.** Set `JELLYFIN_URL`. People sign in with their Jellyfin username and password, or with a Quick Connect code from a Jellyfin app they are already signed in to, and Jellyfin administrators become admins. Add `JELLYFIN_API_KEY` for library availability. See [Jellyfin](INTEGRATIONS_SETUP.md#jellyfin-sign-in-and-library-availability).
- **Emby.** Set `EMBY_URL`. People sign in with their local Emby username and password, and Emby administrators become admins. Add `EMBY_API_KEY` for the user list and library availability. See [Emby](INTEGRATIONS_SETUP.md#emby-sign-in-and-library-availability).
- **OpenID Connect.** Works with Authentik, Authelia, Keycloak, Pocket ID, and similar providers. Configure it in **Settings > Sign-in** or with the `OIDC_*` variables. The redirect URI is `<APP_ORIGIN>/api/auth/oidc/callback`. See [OpenID Connect](INTEGRATIONS_SETUP.md#openid-connect-sign-in).
- **Authenticator app codes (optional).** Each person can add a time-based code (TOTP) app and gets recovery codes in **Account**. Admins can require it for admin accounts in **Settings > Sign-in**, and can reset someone's enrolment in **Settings > Users**. See [Security](SECURITY.md).

A new sign-in joins an existing account only when the provider reports a verified email and exactly one account has that address. An unverified email never links accounts. Jellyfin and Emby do not report emails, so their sign-ins never link by email. For OpenID Connect, admins can turn email matching off and can stop unknown people from creating accounts on first sign-in.

## First sign-in

Open Home Lobby and sign in. With Plex, the **Plex server owner** gets the `admin` role and everyone else who has access to your Plex server is a regular user. People without access are turned away. With Jellyfin or Emby, their administrators are admins. With OpenID Connect, members of the configured admin groups are admins.

If nothing can grant admin on its own (for example OpenID Connect with no admin groups and no Plex, Jellyfin or Emby), the first person to finish signing in becomes the admin and stays admin. Home Lobby logs "No admin yet: the next person to sign in becomes the admin" while that window is open. As soon as an admin exists, or when Plex, Jellyfin, Emby or OIDC admin groups are set up, later sign-ins are regular users.

As admin, open **Services** to add launchpad cards and check the status of what you connected.

## Reverse proxies and the public URL

Only Home Lobby needs to be reachable from the internet. Keep every backend service on your private network.

- Set `APP_ORIGIN` to the exact public URL, including `https://`. Mismatches break sign-in and form submissions.
- Keep `COOKIE_SECURE` at its production default (`true`) when serving over HTTPS.
- Set `TRUST_PROXY` to your proxy's address, for example `172.17.0.1` for the Docker bridge gateway or `127.0.0.1` for a proxy on the same host. Leave it empty if nothing sits in front of Home Lobby. Rate limits and sign-in throttles are counted per client IP, so without it behind a proxy every signed-out visitor shares one limit (Home Lobby logs a warning when it sees `X-Forwarded-For` while this is unset). Do not set it to `true` unless the proxy is the only thing that can reach Home Lobby.
- Make the proxy forward `X-Forwarded-For` and `X-Forwarded-Proto`, and point it at `http://<host>:3001`.

For a Cloudflare Tunnel setup, and to protect other apps with Home Lobby's sign-in, see [Cloudflare Tunnel and forward-auth](FORWARD_AUTH_GATE.md).

## Backups

All state is one SQLite database in `/data` (`homelobby.db`, with `-wal` and `-shm` side files while running). Back up the whole `/data` folder. Everything else is configuration in your `.env` file.

## Updating

```bash
docker compose pull
docker compose up -d
```

On Unraid, use **Check for Updates** on the container. Database migrations run on startup. Take a backup first.

## Running from source

For development, see [Contributing](../CONTRIBUTING.md#development-setup).
