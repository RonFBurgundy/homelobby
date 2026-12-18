# Install guide

Home Lobby runs as one container. This guide covers Docker Compose and Unraid. After it is running, connect your services with [Setting up integrations](INTEGRATIONS_SETUP.md).

- [Before you start](#before-you-start)
- [Docker Compose](#docker-compose)
- [Unraid](#unraid)
- [First sign-in](#first-sign-in)
- [Reverse proxies and the public URL](#reverse-proxies-and-the-public-url)
- [Backups](#backups)
- [Updating](#updating)
- [Running from source](#running-from-source)

## Before you start

You need:

- A Plex server, and its `X-Plex-Token`. See [Plex setup](INTEGRATIONS_SETUP.md#plex-required).
- The public URL users will visit, for example `https://home.example.com`. It must match `APP_ORIGIN` exactly.
- A random secret for signing sessions: `openssl rand -hex 32`.

The image is public: `ghcr.io/ronfburgundy/homelobby:latest`. No registry login is needed.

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

## First sign-in

Open Home Lobby and sign in with Plex. The first time the **Plex server owner** signs in, they get the `admin` role. Everyone else who has access to your Plex server signs in as a regular user. People without access are turned away.

As admin, open **Services** to add launchpad cards and check the status of what you connected.

## Reverse proxies and the public URL

Only Home Lobby needs to be reachable from the internet. Keep every backend service on your private network.

- Set `APP_ORIGIN` to the exact public URL, including `https://`. Mismatches break sign-in and form submissions.
- Keep `COOKIE_SECURE` at its production default (`true`) when serving over HTTPS.
- Set `TRUST_PROXY` to your proxy's address, for example `172.17.0.1` for the Docker bridge gateway or `127.0.0.1` for a proxy on the same host. Leave it empty if nothing sits in front of Home Lobby.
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
