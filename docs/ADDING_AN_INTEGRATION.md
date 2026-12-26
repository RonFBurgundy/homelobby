# Adding an integration

One file: `server/src/integrations/descriptors.ts` (or your own module passed to `createIntegrationRegistry`).

1. List your variables in `envKeys` / `optionalEnvKeys` and read them with `env.get(name)`; no change to `config.ts`. Reading a name you did not declare throws, so an integration cannot see another's secrets. `parseUrlEnv(env, name)` returns a URL variable checked against SSRF rules and without a trailing slash. Names must match `[A-Z][A-Z0-9_]*`, be unique across integrations and not collide with Home Lobby's own variables; `buildApp` checks this at startup.
2. Write an `IntegrationDescriptor`: `slug` (kebab-case, unique), `name`, `description`, `categories`, `icon`, `envKeys` (names of the variables it cannot work without), `optionalEnvKeys` (names of variables that only refine it; unset never makes it incomplete), `capabilities`. Both lists appear, as names and set/unset flags only, in the admin connection status (`GET /api/admin/connections`).
3. `blueprint` (optional): health probe path, visibility, sort order, action label and `getUrl(config, env)`. This seeds the launchpad service card via `syncServicesFromEnv`; existing services are never overwritten.
4. `create({ config, env, logger, overrides })` returns an instance: `provider` (typed via the descriptor's `P`), `linker` (an `AccountLinker`, collected into `providers.accountLinkers` and run on sign-in) and `summaries()` (rows for `providers.listSummaries()`; set `summaryOrder` to position them).
5. `register` (optional): one hook per capability registry, each `(registry, { client, clients, core, env }) => void`. Every hook gets the same shape: `client` is this descriptor's own client (what its `create` returned as `provider`; undefined if it has none), `clients` looks any other integration's client up by descriptor (`clients.get(seerrDescriptor)`, typed, keyed by slug), and `core` is Home Lobby's own services (`config`, `db`, `logger`, `bookReconciler`, `libraryIndex`, `notifications`, `requestSources`, `requestStatusWatcher`). Keys: `requestSources`, `issueProviders`, `nativeQuotas`, `quotas`, `notificationSources`, `onboarding`, `webhookAdapters`, `watchers`, `availabilityCheckers`, `libraryTitleSources`, `availabilityListeners` (runs when a book request becomes available), `comicSources` (a comics or manga library behind the Comics page, the `comic` library-format section and `/api/library/items/<sourceId>/:id`; implement `ComicSource` from `services/comics/` and declare a `comics` feature with the route prefixes your source owns, as Komga does; every registered source is indexed automatically), `musicLibrarySources` (a music library behind the Music Library page and the `music` library format; implement `MusicLibrarySource` from `services/musicLibrary/` and declare a `music_library` feature with the route prefixes your source owns, as Navidrome does; every registered source is indexed automatically, and a source that knows MusicBrainz ids passes them as `refs.musicbrainz` so lookups that carry one match regardless of spelling), `bookFulfilment` (a backend that fulfils book or audiobook requests; Home Lobby keeps the request record and the requesting user, the backend only downloads, and a built-in watcher marks requests available when `listFulfilled` reports them; see `services/bookFulfilment/`), `mediaBackends` (a movie and TV request backend: browse, detail, request, "my requests" and cancel; the configured one with the lowest `priority` is active, Seerr is 10 and Ombi 20, see `services/mediaBackends/`), `userStats` (per-user Discover footer stats, see `services/stats/`), `watchlistSources` (an account whose own watchlist Home Lobby mirrors, as Plex does with each user's plex.tv watchlist; implement `WatchlistAdapter` from `services/watchlist/`; the first adapter available for a user wins, and Home Lobby's local list is the fallback), `watchlistImports` (a service that hands over a user's old watchlist once, as Seerr does; implement `WatchlistImportSource`), `accountData` (this integration's block of the account summary, see below). Write only the ones your integration has; `buildApp` fills every registry from every descriptor, so there is no core edit and no per-integration dependency bag. Registration follows launchpad order; set `registrationOrder: { <key>: n }` only to pin a different position in one registry.
6. `registerRoutes` (optional): `(app, { client, clients, core, guards, quotas, issueProviders }) => void | Promise<void>` adds this integration's own HTTP routes (for example `/api/requests/<slug>/*`). `guards` are the same `requireAuth` / `requireAdmin` / `requireCsrf` preHandlers the core routes use: put `requireAuth` on every route and `requireCsrf` on every mutation, exactly as the existing modules do. `buildApp` calls it for each descriptor in launchpad order, after the core routes and once every registry is filled, so no core edit is needed. Put the handlers in `server/src/integrations/<slug>/routes.ts` (`seerr`, `trackseerr` and `homelobby` are the examples) and share small helpers through `server/src/routes/shared.ts`. Generic, registry-driven routes (`/api/requests/recent`, `/api/issues`) stay in `routes/`. The fake `fakeflix` route test in `server/src/__tests__/route-inventory.test.ts` shows the shape, and `fixtures/route-inventory.baseline.txt` is the full sorted method + URL list of the app: a new route belongs in it (regenerate by adding the new lines in sorted order).
7. Add the descriptor to `createDefaultIntegrationRegistry()`. Tests pass extra descriptors via `buildApp({ integrations })`; see `server/src/__tests__/integration-core-deps.test.ts` (`fakeflix` has its own client and contributes a request source, a user stat provider and an availability listener from one descriptor) and `integration-descriptors.test.ts` (request source, issue provider, notification source, onboarding card).
8. Test helpers: `createDefault<Capability>Registry(shared, descriptors?)` live in `server/src/integrations/registries.ts` (not in `services/*`, so services never import descriptors). Build `shared` in tests with `createTestShared()` from `server/src/__tests__/helpers/capabilityShared.ts`.

Home Lobby-owned behaviour that belongs to no upstream (local book requests, issues and quotas, the books notification source and sweep, the library-index refresh after a book becomes available) is registered by the `homelobby` descriptor, which has no blueprint and no client. Still core, by design: the request-status watcher and the request counter stat (registered after every descriptor), the `account` pseudo-source, and the typed provider slots (`mediaRequests`, `musicRequests`, ...) on `ProviderRegistry`. A brand-new provider type still needs a slot and routes. A capability type that does not exist yet needs a registry in `services/<capability>/` and a key in `CapabilityRegistries` (`server/src/integrations/types.ts`) plus a line in `createCapabilityRegistries` (`integrations/registries.ts`).

Security: validate every configured URL against SSRF rules, and keep secrets out of logs and API responses. See [Security](SECURITY.md) and the adapter checklist in [Contributing](../CONTRIBUTING.md#contributing-an-integration).

## Account page data and panels

`GET /api/account/summary` returns `{ user, quotas, integrations }`. `integrations` maps an integration slug to that integration's own payload; a slug that is absent means the integration is not configured or an admin switched its feature off. Nothing in the route or the shared response schema names an integration.

Server: write an `AccountDataProvider` (`services/accountData/types.ts`) and register it from `register.accountData`.

```ts
const comicsAccountData = (comics: ComicsClient): AccountDataProvider => ({
  id: 'comics', // the slug the payload is published under
  featureIds: ['comics'], // hidden while an admin has the feature off
  schema: ComicsAccountDataSchema, // every payload is parsed with it; unknown fields are stripped
  isConfigured: () => comics.isConfigured,
  async load({ user, quotaCtx, log }) {
    // quotaCtx.once(key, fn) shares an upstream call with a native quota source.
    return { unread: await comics.unreadFor(user) };
  },
});
// descriptor: register: { accountData: (registry, { client }) => { if (client) registry.register(comicsAccountData(client)); } }
```

`load` runs for every signed-in user, in parallel with the other providers and under a time limit. Return only the user's own data and never a secret. `schema` is required: `loadAccountData` parses every result with it, so a field you did not declare never reaches the response (use a Zod object, which strips unknown keys). A provider that throws, times out or fails its schema is logged by id and left out; it never fails the summary. Put the schema in `shared/` next to the others (`SeerrAccountDataSchema` and `TrackseerrAccountDataSchema` are the examples). To show an icon on the integration's quota group, set `icon` on the native quota source (or `integrationIcon` on a local quota definition).

Frontend: register an `AccountPanelDef` (`frontend/src/account/panels.ts`). The Profile and Notifications sections render every panel whose feature requirement is met and whose integration sent data.

```tsx
registry.register({
  id: 'comics.reading', // unique across panels
  integration: 'comics', // key into summary.integrations
  placement: 'notifications', // or 'profile'
  order: 40, // ascending within the placement
  requiresAnyFeature: ['comics'],
  render: (props) => <ComicsPanel {...props} />,
});
```

`props` is `{ data, csrfToken, userId, reload, notify, updateData }`. The panel parses `data` with its own schema (`parsePanelData(id, schema, data)` returns null and logs once on a mismatch, so the panel renders nothing), owns its state, fetches and saves, reports outcomes with `notify({ kind: 'success' | 'error', message })`, and after a successful save calls `updateData(confirmedPayload)` so the page keeps the saved value when the user leaves and returns (a failed save must not call it). Derive displayed values from `data`, not from a copy, so two panels of one integration stay in step. `runPanelSave` in `account/panelActions.ts` handles the session token, the saving flag, the banner and storing the confirmed value for one save. Built-in panels are registered in `frontend/src/account/builtinPanels.tsx`; a whole new tab is an account section (`account/registry.tsx`). `server/src/__tests__/account-summary.test.ts` and `frontend/src/components/__tests__/account-panels.test.tsx` show a fake integration end to end.

A notification source (`register.notificationSources`) should declare `featureIds`. The account page lists the source only while one of those features is available (configured and switched on, `FeatureService.anyAvailable`), unlike `canUse`, which only asks whether an admin switched it off. Delivering notifications for existing requests does not depend on it.

## Frontend: adding a page

A top-level page (menu entry, route and view) is one `PageDef` in the page registry (`frontend/src/pages/`). The header, the navigation drawer, the mobile bar, the `#/<id>` route and the view switch all read the registry, so a new page edits no core file.

```tsx
import { Newspaper } from 'lucide-react';
import { getDefaultPageRegistry } from '../pages';

getDefaultPageRegistry().register({
  id: 'comics', // lowercase slug: the route (#/comics) and the navigate target
  label: 'Comics',
  description: 'Comic library',
  group: 'media', // 'media' sits in the desktop bar; 'homelab' only in the drawer
  icon: Newspaper,
  order: 35, // ascending; built-in pages use 10 to 120
  mobile: true, // also in the compact mobile bar
  requiresAnyFeature: ['comics'], // hidden and redirected until the server reports it
  render: (ctx) => <ComicsView csrfToken={ctx.csrfToken} userId={ctx.user.id} />,
});
```

`render` receives a `PageContext`: the user, `isAdmin`, `csrfToken`, `availableFeatures`, `navigate('<page>[:<section>]')`, `refreshFeatures`, and `pageState` (a small store that outlives the page's mount, for things like a chosen feed or search text). A page that needs its own data hook returns a component that calls the hook, so the hook runs only while the page is open. `register` throws on a bad or duplicate id and returns an unregister function. Optional fields: `adminOnly`, `usesDiscoverFeatures`, `hiddenFromMenu`, `defaultSection` and `resolveSection` (for `<page>:<section>` targets).

The other frontend registries follow the same shape. Register extra entries at startup into the app-wide default; each `register` returns an unregister function (the request registry has `unregister(id)`):

- Discover rows and filters: `getDefaultDiscoverRegistry().register(provider)` (`frontend/src/discover/registry.ts`).
- Search: `getDefaultSearchRegistry().register(provider)` (`frontend/src/search/`).
- My Requests adapters: `getDefaultRequestUiRegistry().register(adapter)` (`frontend/src/requests/registry.ts`).
- Notification bell: `getContributedInboxRegistry().register(adapter)` (`frontend/src/notifications/`). The adapter owns its own fetch and CSRF handling.
- Account sections and panels: `getDefaultAccountSections()` and `getDefaultAccountPanels()` (`frontend/src/account/`).
- Settings sections: `getDefaultSettingsSections()` (`frontend/src/settings/registry.tsx`).

On the server, a local quota definition takes `featureIds` so its Account page group is hidden while the feature is switched off.

## Worked example: Panelarr

A complete invented service (comics) lives in the test fixtures and is exercised end to end by the tests next to it:

- Server descriptor, client and routes: `server/src/__tests__/fixtures/panelarr/`; test: `server/src/__tests__/new-service-end-to-end.test.ts`.
- Frontend page, Discover row, search, requests, inbox, Account and Settings parts: `frontend/src/__tests__/fixtures/panelarr.tsx`; test: `frontend/src/__tests__/new-service-end-to-end.test.tsx`.

It covers env vars, connection status, the on/off switch, a page, a Discover row, search, requests, issues, quota, notifications, and Account and Settings panels.

A real service needs two one-line additions to connect it; everything else stays in its own files:

- Server: add the descriptor to `createDefaultIntegrationRegistry()` (`server/src/integrations/descriptors.ts`).
- Frontend: put the `getDefault*().register(...)` calls in one module and import it in `frontend/src/main.tsx`, so it runs before the app renders.

The Panelarr tests do both steps themselves, by passing the descriptor to `buildApp({ integrations })` and registering the frontend parts directly.
