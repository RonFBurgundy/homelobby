# Frontend DOM Tests

## When to use DOM tests
Use a DOM test for any component or interaction where a user clicks, types, selects, opens a modal/dialog, or triggers `fetch`. Keep pure rendering/markup tests in the default `node` environment.

## Opting in
Vitest defaults to `environment: 'node'`. Add the pragma at the top of any test file that needs a DOM:

```ts
// @vitest-environment happy-dom
```

## Helpers (`frontend/src/test/dom.tsx`)
- `renderWithProviders(ui)` — wraps `ui` in `ToastProvider`, calls `@testing-library/react`'s `render`, and returns `{ user: userEvent.setup(), ...renderResult }`.
- `stubFetch(routes)` — installs a `vi.fn` global `fetch` keyed by `"METHOD /path"` (e.g. `"POST /api/items"`), returns JSON responses, records all calls in `calls`, and throws on unmatched requests.
- A route handler may return a `Response` to model failures; `errorResponse(status, message)` builds one.

## Coverage
Run `pnpm coverage` from the repo root to run the tests with line and branch coverage for `frontend/src`. It prints a text summary and writes the HTML report to `coverage/index.html`. The report is informational: there are no thresholds, and `pnpm test` does not collect coverage.
