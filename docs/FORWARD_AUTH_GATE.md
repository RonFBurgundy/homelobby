# Exposing Home Lobby Safely (Cloudflare Tunnel & Optional Forward-Auth)

Home Lobby is designed to be the **only internet-facing container** in your media stack. Users visit `https://yourdomain.com`, sign in once (with Plex, Jellyfin, Emby, or your OpenID Connect provider), and access everything natively while your backend apps stay completely private on your LAN or Docker network.

---

## Option A: Direct Cloudflare Tunnel (Recommended — No Reverse Proxy Needed)

Because Home Lobby proxies Seerr, Ombi, TrackSeerr, Calibre-Web, Audiobookshelf, Komga, Navidrome, Shelfmark, AudioBookRequest, Tautulli, and Uptime Kuma internally over your private network—with zero upstream admin controls exposed—you do **not** need Caddy or Nginx Proxy Manager in front of it.

```text
Internet
  └──▶ Cloudflare Tunnel (https://yourdomain.com)
         └──▶ Home Lobby (homelobby:3001)
                ├──▶ Plex Media Server  (private LAN / Docker)
                ├──▶ Seerr              (private LAN / Docker)
                ├──▶ TrackSeerr         (private LAN / Docker)
                ├──▶ Calibre-Web        (private LAN / Docker)
                ├──▶ Audiobookshelf     (private LAN / Docker)
                ├──▶ Shelfmark          (private LAN / Docker)
                ├──▶ Tautulli           (private LAN / Docker)
                └──▶ Uptime Kuma        (private LAN / Docker)
```

### What protects Home Lobby when exposed directly
- **Sign-in checks:** Plex sign-in needs access to your Plex server, Jellyfin and Emby sign-in need a valid enabled account, and OpenID Connect can be limited to allowed groups. Everyone else is turned away. Admins can also be required to use an authenticator app.
- **Hardened Session & CSRF Protection:** Signed `HttpOnly` session cookies, CSRF tokens on all state-changing routes, and strict `Origin` header validation against `APP_ORIGIN`.
- **Rate Limiting & Security Headers:** Per-IP rate limiting, strict Content Security Policy (CSP), `frame-ancestors 'none'`, HSTS, and automatic secret redaction in logs.
- **Least-Privilege Backend Access:** No `*arr` apps, download clients, host management, or upstream admin approval actions are exposed.
- **Hardened Container:** Runs non-root with a read-only root filesystem, dropped Linux capabilities, and `no-new-privileges`.

### Step 1: Configure Home Lobby Environment

Set the following environment variables on your Home Lobby container:

```env
APP_ORIGIN=https://yourdomain.com
COOKIE_SECURE=true
COOKIE_DOMAIN=
SESSION_SECRET=<64-char random hex from: openssl rand -hex 32>
TRUST_PROXY=172.17.0.1
```

- **`APP_ORIGIN`** must match the exact public URL users visit (for example `https://yourdomain.com` or `https://home.yourdomain.com`).
- **`COOKIE_DOMAIN`** should be left **blank** for a single-domain setup.
- **`TRUST_PROXY`** should be set to the IP address or Docker bridge CIDR of your `cloudflared` container (for example `172.17.0.1` or your custom Docker network subnet). This lets Home Lobby read `X-Forwarded-For` from Cloudflare Tunnel so signed-out rate limiting (120 per minute) and sign-in limits apply per visitor IP. Per-account throttles on username and password sign-ins (10 failures in 15 minutes) apply either way. Signed-in users get 600 per minute each, counted by user. Without `TRUST_PROXY`, all signed-out visitors share one limit.

Keep all integration URLs (`PLEX_SERVER_URL`, `SEERR_URL`, `TRACKSEERR_URL`, `CALIBRE_WEB_URL`, `AUDIOBOOKSHELF_URL`, `SHELFMARK_URL`, `TAUTULLI_URL`, `UPTIME_KUMA_URL`) pointed at your **internal LAN or Docker network addresses**.

### Step 2: Point Cloudflare Tunnel Directly to Home Lobby

1. Open **Cloudflare Zero Trust** (`https://one.dash.cloudflare.com`).
2. Go to **Networks** → **Tunnels**, select your tunnel, and click **Configure**.
3. Open the **Public Hostname** tab.
4. **Remove old direct app routes** (such as old public hostnames pointing straight to Seerr, Calibre-Web, TrackSeerr, or Shelfmark) so Home Lobby is the only public entry point.
5. Click **Add a public hostname**:

| Subdomain | Domain | Type | URL |
| --- | --- | --- | --- |
| *(leave blank)* or `home` | `yourdomain.com` | `HTTP` | `homelobby:3001` *(or `<HOST_IP>:3001`)* |

> Use `homelobby:3001` if `cloudflared` and Home Lobby share the same custom Docker network, or `<HOST_IP>:3001` if using host port mapping.

### Step 3: Cloudflare Checklist (Avoid Common Gotchas)
- **Old DNS records:** If adding the hostname fails because a record already exists, delete the old `CNAME`/`A` record in `https://dash.cloudflare.com` → **DNS** → **Records**, then re-add it in the tunnel.
- **SSL/TLS mode:** In `https://dash.cloudflare.com` → **SSL/TLS** → **Overview**, set encryption mode to **Full** (Cloudflare terminates public HTTPS and connects to Home Lobby over `HTTP` inside your local network).
- **Old Cloudflare Access policies:** If you previously placed a Cloudflare Access email/OTP gate on `yourdomain.com`, remove it under **Access** → **Applications** in Zero Trust so users sign in once through Home Lobby.

### Step 4: Verify Your Setup
1. Open an **Incognito / Private** browser window and visit `https://yourdomain.com`.
2. Confirm you land on Home Lobby's sign-in screen over HTTPS.
3. Sign in with an account that has access to your server and verify Discover, Books, Requests, and Stats load cleanly.
4. Confirm none of your backend apps (Seerr, Calibre-Web, TrackSeerr, Shelfmark, Tautulli) are reachable directly from the public internet.

---

## Option B (Optional): Forward-Auth Gate for Standalone Subdomain Apps

You **only** need this section if you also want to expose a **standalone app's own web UI** on a separate subdomain (for example, exposing Audiobookshelf's full web player at `audio.yourdomain.com` or another custom self-hosted app) and lock it behind Home Lobby's session so **zero unauthenticated internet traffic** reaches it.

```text
Internet
  └──▶ Cloudflare Tunnel (yourdomain.com + *.yourdomain.com)
         └──▶ Reverse Proxy (Caddy or Nginx Proxy Manager)
                ├── yourdomain.com        ──▶ homelobby:3001 (Home Lobby sign-in)
                ├── audio.yourdomain.com  ──▶ verify with homelobby ──▶ audiobookshelf:13378
                └── app.yourdomain.com    ──▶ verify with homelobby ──▶ custom-app:8080
```

### How Forward-Auth Works
1. Point `yourdomain.com` and your protected subdomains in Cloudflare Tunnel to your **Reverse Proxy** container instead of directly to Home Lobby.
2. Set `COOKIE_DOMAIN=.yourdomain.com` on Home Lobby so the signed `HttpOnly` session cookie is shared across your subdomains.
3. Set `TRUST_PROXY` to your reverse proxy's Docker bridge IP/subnet.
4. On every request to a protected subdomain, the reverse proxy silently calls:
   ```text
   GET http://homelobby:3001/api/auth/verify?service=<slug>&redirect=1
   ```
   - **Valid session & allowed for `<slug>`:** returns `200 OK` with `Remote-User`, `Remote-Subject`, `Remote-Email`, `Remote-Role`, `X-Auth-User`, `X-Auth-Role`, and (for Plex users only) `X-Plex-User-Id` headers. `Remote-User` is the user's Home Lobby username, which is unique (case-insensitive); a name already taken by another account is stored as `<name>-<provider>`. `Remote-Subject` is the stable `<provider>:<id>` identity key, for apps that can key on it. `Remote-Email` is sent only when the sign-in provider verified the address. Non-ASCII characters in any value are percent-encoded as UTF-8. The proxy forwards the request to your app.
   - **Not signed in:** returns `302` to `APP_ORIGIN` (when `redirect=1`) or `401` (without `redirect=1`). **Not a single packet reaches the downstream app.**
   - **Signed in, but blocked by service visibility (`admin_only` / `allowlist`):** returns `403 Forbidden`. An `allowlist` service is limited to the people an admin picked, stored by sign-in identity (`<provider>:<id>`), so Plex, Jellyfin, Emby and OpenID Connect users can all be listed.
   - **Admin who still owes an authenticator:** when **Settings > Sign-in > Security > Require authenticator codes for admins** is on, an admin without an authenticator app gets `403` (or a `302` to `APP_ORIGIN` with `redirect=1`) until they enrol, so they are never handed `Remote-Role: admin`. This is the same rule Home Lobby's own admin pages apply.

> **Tip (Reverse Proxy Auto-Login):** For downstream apps that support header-based auth (such as Calibre-Web's **Allow Reverse Proxy Authentication**), set the Reverse Proxy Header Name to `Remote-User` so users signed into Home Lobby are logged in automatically.

### Caddy Setup (Simplest)

Mount a `Caddyfile` at `/etc/caddy/Caddyfile` (listening on HTTP `:80` behind Cloudflare Tunnel, which handles public TLS):

```caddyfile
{
    auto_https off
}

http://yourdomain.com {
    reverse_proxy homelobby:3001
}

http://audio.yourdomain.com {
    forward_auth homelobby:3001 {
        uri /api/auth/verify?service=audiobookshelf&redirect=1
        copy_headers Remote-User Remote-Subject Remote-Email Remote-Role X-Auth-User X-Plex-User-Id
    }
    reverse_proxy audiobookshelf:13378
}
```

### Nginx Proxy Manager (GUI Alternative)

1. Create a Proxy Host for `yourdomain.com` → `homelobby:3001`.
2. For each protected standalone app (e.g. `audio.yourdomain.com` → `audiobookshelf:13378`), toggle **Websockets Support = ON**, open the **Advanced** tab, and paste:

```nginx
location = /_homelobby_verify {
    internal;
    proxy_pass http://homelobby:3001/api/auth/verify?service=audiobookshelf;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header Cookie $http_cookie;
    proxy_set_header X-Original-URI $request_uri;
}

location / {
    auth_request /_homelobby_verify;
    auth_request_set $auth_user $upstream_http_remote_user;
    auth_request_set $auth_email $upstream_http_remote_email;
    auth_request_set $auth_role $upstream_http_remote_role;

    error_page 401 = @homelobby_login;

    proxy_set_header Remote-User $auth_user;
    proxy_set_header Remote-Email $auth_email;
    proxy_set_header Remote-Role $auth_role;
    proxy_pass $forward_scheme://$server:$port;
}

location @homelobby_login {
    return 302 https://yourdomain.com/;
}
```

> Replace `audiobookshelf` with the matching service **slug** from Home Lobby's Settings > General (or omit `?service=...` to allow any signed-in user).

### Verify Forward-Auth Lock-Down
1. Open an **Incognito / Private** browser window.
2. Visit `https://audio.yourdomain.com` directly.
3. Confirm you are immediately redirected to `https://yourdomain.com/` (Home Lobby's sign-in screen) without ever seeing the downstream app.
4. Sign in on Home Lobby, then revisit `https://audio.yourdomain.com` — it should open immediately.
