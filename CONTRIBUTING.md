# Contributing

Thanks for helping with Home Lobby. This page covers setting up a development copy, the checks a change must pass, and how to add a new integration.

- [Development setup](#development-setup)
- [Project layout](#project-layout)
- [Checks](#checks)
- [Pull requests](#pull-requests)
- [Contributing an integration](#contributing-an-integration)

## Development setup

You need Node 20 and [pnpm](https://pnpm.io/).

```bash
cp .env.example .env
pnpm install
pnpm dev
```

- The API runs on `http://localhost:3001`.
- The Vite dev server runs on `http://localhost:5173` and proxies `/api` to `:3001`.

`.env.example` has working development defaults. Add the settings for the services you want to try; see the [configuration reference](docs/CONFIGURATION.md).

## Project layout

A `pnpm` monorepo with three packages. Request and response shapes are Zod schemas in `shared/`, and both other packages import them from `@homelobby/shared`.

| Package | Path | What it holds |
|---|---|---|
| `@homelobby/shared` | `shared/` | Zod schemas and inferred TypeScript types |
| `@homelobby/server` | `server/` | Fastify API, SQLite, integrations, health probes |
| `@homelobby/frontend` | `frontend/` | React 18, Vite, and Tailwind single-page app |

See [Architecture](docs/ARCHITECTURE.md) for more, and the [UI kit](docs/UI_KIT.md) before changing views.

Code rules:

- TypeScript is strict everywhere: no `any`, no `@ts-ignore`, no `@ts-expect-error`.
- Do not swallow errors in empty `catch` blocks. Log a structured cause with secrets redacted.
- No shell execution and no Docker socket access.
- Never hard-code or log secrets.

## Checks

Run these before opening a pull request:

```bash
pnpm --filter @homelobby/shared build
pnpm -r typecheck
pnpm test
pnpm -r build
docker build -t homelobby:verify .
```

`pnpm test` runs the Vitest unit tests and the Fastify API integration tests.

## Pull requests

- Branch from `dev` and open pull requests against `dev`. `main` only moves when a release is tagged.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages and pull request titles: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `perf:`, `ci:`, or `build:`, followed by a short summary, for example `fix: keep the notification bell in sync`.
- Keep a pull request to one change. Small ones are reviewed faster.
- Add or update tests for behavior you change, and update the docs when you add or change an environment variable (`.env.example`, [configuration reference](docs/CONFIGURATION.md)).
- Report security problems privately; see [Security](docs/SECURITY.md#reporting-a-vulnerability).

## Contributing an integration

Home Lobby is built so the frontend knows only a small set of normalized capabilities (services, books, requests, stats, status), not the quirks of each backend app. Adding a backend means writing an adapter and registering it, without editing the core.

Before writing one, check whether something existing already covers your app:

- **OPDS servers (Calibre-Web, Calibre-Web-Automated, Kavita, Komga):** try the existing OPDS provider in `server/src/providers/calibreWeb.ts` first.
- **Any web app you only want behind Plex login:** use the forward-auth gate (`/api/auth/verify`) described in [Cloudflare Tunnel and forward-auth](docs/FORWARD_AUTH_GATE.md). No code is needed.

### Where things live

```text
shared/src/index.ts               Zod schemas and types shared by server and frontend
server/src/config.ts              Validated environment variables
server/src/providers/types.ts     Capability interfaces (BookLibraryProvider, etc.)
server/src/providers/<app>.ts     Adapter for one external service
server/src/integrations/          Descriptors that register an adapter with the core
server/src/routes/<domain>.ts     Fastify routes (auth, CSRF, schema validation)
server/src/__tests__/             Server tests
frontend/src/services/api.ts      Typed fetch wrappers
frontend/src/hooks/               Data and state hooks
frontend/src/components/views/    Views
```

### Steps

1. **Define the contract** in `shared/` (reuse an existing schema where one fits) rather than returning raw vendor JSON to the browser. Rebuild it with `pnpm --filter @homelobby/shared build`.
2. **Add environment variables** to `server/src/config.ts`: `<APP>_URL` and any secret such as `<APP>_API_KEY`, defaulting to `''` so the integration stays optional. Add them to `.env.example` and `unraid/homelobby.xml` (secrets with `Mask="true"`), add the secret fields to the log redaction list in `server/src/app.ts`, and document them in the [configuration reference](docs/CONFIGURATION.md).
3. **Write the adapter** in `server/src/providers/<app>.ts`, implementing the matching interface in `server/src/providers/types.ts` and accepting `{ config, fetchImpl }` so it can be tested offline. Always check the configured URL with `validateServiceUrl()` from `server/src/security/ssrf.ts`, use `redirect: 'manual'` and a timeout (10 seconds for API calls), return `{ configured: false, ... }` when the URL is blank, and never return raw upstream errors or internal addresses to non-admin users.
4. **Register it** with an integration descriptor. This is a single file and needs no core edits; see [Adding an integration](docs/ADDING_AN_INTEGRATION.md).
5. **Wire routes.** Every user route uses `requireAuth`. Every `POST`, `PATCH`, `PUT`, and `DELETE` also uses `requireCsrf`. Admin routes live under `/api/admin/...` and use `requireAdmin`. Always act as `request.authSession.user`, never a user ID or role sent by the browser.
6. **Test it** with a mocked `fetchImpl`: unauthenticated requests return `401`, mutations without `X-CSRF-Token` return `403`, non-admins get `403` on admin routes, SSRF-blocked URLs such as `http://169.254.169.254` are rejected, and a happy-path response parses with the Zod schema. Where it applies, include a test that registers a second, fake integration end to end, to show the core needs no per-integration branches.
7. **Document it** in [External services](docs/EXTERNAL_SERVICES.md) (what URLs it calls and when) and [Setting up integrations](docs/INTEGRATIONS_SETUP.md) (variables and the minimum permissions it needs).
