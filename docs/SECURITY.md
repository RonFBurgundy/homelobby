# Security

## Reporting a vulnerability

Do not open a public issue for a security problem.

Report it privately through [GitHub security advisories](https://github.com/RonFBurgundy/homelobby/security/advisories/new). Include the version or commit, the steps to reproduce, and what an attacker could do.

## Security model

Home Lobby is built to be the only internet-facing container in your media stack. It follows a least-privilege model.

**Authentication.** Users sign in with Plex PIN OAuth. Home Lobby checks that the user has access to your Plex server before creating a session; people without access are rejected. The Plex server owner receives the `admin` role.

**Sessions.** Sessions are signed, `HttpOnly`, `SameSite=Lax` cookies backed by rows in SQLite, so a session can be revoked immediately. Cookies are `Secure` by default in production.

**Request integrity.** State-changing routes require a CSRF token. Mutations and admin routes check the signed-in user's role on the server; the browser never decides who a user is. The server applies rate limits (600 requests per minute per signed-in user, and 120 per minute per client IP for signed-out visitors and for sign-in, with stricter limits on sensitive routes; if `TRUST_PROXY` is unset behind a proxy, all signed-out visitors share one limit).

**Outbound requests.** URLs you configure for services and health probes are validated against SSRF rules before Home Lobby calls them. Requests do not follow redirects blindly, and have timeouts. Personal notification webhooks may only target hosts on the `USER_WEBHOOK_ALLOWED_HOSTS` allowlist, which should only ever contain public hosts.

**Browser protections.** Responses carry a strict Content Security Policy (same-origin scripts, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a restrictive `Permissions-Policy`.

**Secrets.** API keys, tokens, and passwords stay on the server. They are redacted from logs and are never returned by the API after being set.

**Container.** A single non-root `node:20-slim` container with a read-only root filesystem, all capabilities dropped, and `no-new-privileges`. There is no Docker socket, no shell execution, and no host access.

**Per-user attribution.** When music requests go to TrackSeerr, Home Lobby can sign each request with an HMAC-SHA256 assertion (`TRACKSEERR_INTERNAL_SECRET`) so TrackSeerr trusts who it came from.

**Inbound webhooks.** The Seerr webhook endpoint is disabled unless `INBOUND_WEBHOOK_SECRET_SEERR` is set to at least 16 characters. It checks a bearer secret in constant time before reading the body, and every error response is a fixed generic message.

## What Home Lobby deliberately does not do

Keeping this internet-facing container away from admin infrastructure is an intentional boundary:

- It has no `*arr` integrations (Sonarr, Radarr, Lidarr, Readarr, Prowlarr, and similar) and exposes no upstream approval or triage actions. Put a user-scoped request manager (Seerr, TrackSeerr, Shelfmark) between Home Lobby and your `*arr` stack.
- It does not manage download clients.
- It never needs a Docker socket or host administration.

See the [roadmap](ROADMAP.md) for the full list of out-of-scope services.

## Hardening checklist

- Serve Home Lobby over HTTPS only, and set `APP_ORIGIN` to the exact public URL.
- Use a long random `SESSION_SECRET` (`openssl rand -hex 32`) and keep it stable. It seals authenticator secrets, recovery codes and the OIDC client secret: rotating it signs everyone out, invalidates authenticator enrolments (admins reset them in Settings > Users; people enrol again) and requires re-entering the OIDC client secret. A startup warning names these effects if stored secrets no longer open.
- Keep every backend service on a private network. Give Home Lobby read-only accounts where an integration allows it.
- Set `TRUST_PROXY` to your proxy's address, and nothing broader. Without it behind a reverse proxy every visitor shares the proxy's IP, so the per-IP limits become one bucket for everyone (a startup-time warning is logged once when `X-Forwarded-For` is seen). Username and password sign-ins are also limited per account (10 failures in 15 minutes), independent of source address.
- Forward-auth (`/api/auth/verify`) applies the same admin authenticator policy as the admin routes, and service allowlists are keyed by provider identity (`<provider>:<id>`), so Plex, Jellyfin and OIDC users can all be listed.
- With an OIDC provider, people who have an authenticator app are skipped at the code step only when the provider's ID token reports a second factor (`amr` such as `mfa`, `otp`, `hwk`, or an admin-listed `acr`).
- Never add LAN hosts to `USER_WEBHOOK_ALLOWED_HOSTS`.
- Back up `/data` and keep Home Lobby updated.

For network layouts, see [Cloudflare Tunnel and forward-auth](FORWARD_AUTH_GATE.md). For what leaves your network, see [External services](EXTERNAL_SERVICES.md).
