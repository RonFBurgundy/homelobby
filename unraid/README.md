# Unraid Installation Guide - Home Lobby

Home Lobby ships as a single hardened `node:20-slim` container (`ghcr.io/ronfburgundy/homelobby:latest`, listening on port `3001`, storing SQLite data in `/data`). The image and this repository are public, so no registry login is needed. For Docker Compose and general setup, see the [install guide](../docs/INSTALL.md).

---

## 1. Install the Unraid XML Template

Pick whichever option is easiest. All three put the template at `/boot/config/plugins/dockerMan/templates-user/my-homelobby.xml`.

### Option A - Download on the Unraid server (SSH)

```bash
curl -fsSL https://raw.githubusercontent.com/RonFBurgundy/homelobby/main/unraid/homelobby.xml \
  -o /boot/config/plugins/dockerMan/templates-user/my-homelobby.xml
```

### Option B - Push from a machine with a clone of this repository

```bash
./scripts/install-unraid-template.sh root@<unraid-host>
```

(Replace `<unraid-host>` with your Unraid server's address, or set `UNRAID_HOST`.)

### Option C - Copy and paste with `nano`

1. Open [`homelobby.xml`](homelobby.xml) and copy its contents.
2. On the Unraid server over SSH, run:

   ```bash
   nano /boot/config/plugins/dockerMan/templates-user/my-homelobby.xml
   ```

3. Paste the XML, save (`Ctrl+O`, `Enter`), and exit (`Ctrl+X`).

### Add the Container in the Unraid UI

1. Open the Unraid WebUI and go to **Docker**, then **Add Container**.
2. In the **Template** dropdown, select **homelobby**.
3. Fill in the required environment variables (see Section 3) and click **Apply**.

> **Hardening note:** The template sets `--user 99:100 --read-only --cap-drop=ALL --security-opt=no-new-privileges:true --tmpfs /tmp`. It runs as Unraid's `nobody:users` (`99:100`), so `/mnt/user/appdata/homelobby` needs no manual `chown` beyond the step below.

---

## 2. Updating

Use **Check for Updates** on the container in the Docker tab, then apply the update. Back up `/mnt/user/appdata/homelobby` first.

---

## 3. Configuration, HTTPS & Reverse Proxy

> **AppData Ownership & SQLite WAL:** Pre-create `/mnt/user/appdata/homelobby` owned by `99:100` (`mkdir -p /mnt/user/appdata/homelobby && chown 99:100 /mnt/user/appdata/homelobby`) if Docker would otherwise create it as `root:root`. Ensure your `appdata` share is set to cache-only (or map `/mnt/cache/appdata/homelobby`) for reliable SQLite WAL locking.

### Required Secrets & Origin

| Variable | Example / Generation | Notes |
| --- | --- | --- |
| `APP_ORIGIN` | `https://home.example.com` | Must match the exact public URL users visit (used for CSRF & origin checks). |
| `COOKIE_SECURE` | `true` | Keep `true` when served over HTTPS. Only set `false` for local HTTP testing. |
| `SESSION_SECRET` | `openssl rand -hex 32` | 64-character random hex string used to sign `HttpOnly` session cookies. |

### `TRUST_PROXY` Settings

Set `TRUST_PROXY` based on how traffic reaches the container:

- **Host-level proxy or Docker bridge reverse proxy** (Nginx Proxy Manager, Caddy, Traefik on the Docker bridge): `172.17.0.1` (or your reverse proxy's bridge/subnet CIDR).
- **Localhost proxy on the same host**: `127.0.0.1`.
- **Direct unproxied LAN access**: leave empty.

Reverse proxy reminders (NPM / Caddy / Traefik):
- Forward `X-Forwarded-For` and `X-Forwarded-Proto` headers so rate limiting and secure cookies work accurately.
- Point the proxy upstream to `http://<UNRAID_IP>:3001`.

### Plex, Tautulli & Uptime Kuma

- **`PLEX_SERVER_URL`**: Your Plex server URL (e.g., `http://192.168.1.10:32400`).
- **`PLEX_SERVER_TOKEN`**: Your `X-Plex-Token` (see Plex's support article on finding an authentication token).
- **`PLEX_MACHINE_ID`**: Leave blank to auto-discover from `PLEX_SERVER_URL/identity`, or provide your Plex `machineIdentifier` explicitly.
- **`TAUTULLI_URL` & `TAUTULLI_API_KEY`** *(optional)*: Enables per-user watch stats on the portal.
- **`UPTIME_KUMA_URL` & `UPTIME_KUMA_SLUG`** *(optional)*: Enables Uptime Kuma status integration.

---

## 4. First Sign-In & Backups

- **Admin Access:** The first time you sign in via Plex PIN OAuth using the **Plex server owner** account, `homelobby` automatically assigns the `admin` role.
- **Backups:** All persistent application state lives in `/mnt/user/appdata/homelobby/homelobby.db`. Include `/mnt/user/appdata/homelobby` in your Unraid Appdata Backup schedule.
