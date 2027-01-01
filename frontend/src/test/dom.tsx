import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import { ToastProvider } from '../components/ui/Toast';

export interface RenderWithProvidersResult extends RenderResult {
  user: UserEvent;
}

export function renderWithProviders(
  ui: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'>,
): RenderWithProvidersResult {
  const user = userEvent.setup();
  const result = render(ui, {
    wrapper: ({ children }) => <ToastProvider>{children}</ToastProvider>,
    ...options,
  });
  return { user, ...result };
}

export interface FetchCall {
  method: string;
  path: string;
  url: string;
  init: RequestInit | undefined;
}

export type FetchRouteHandler = (init: RequestInit | undefined) => unknown | Promise<unknown>;
export type FetchRoutes = Record<string, unknown | FetchRouteHandler>;

export function errorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export interface StubFetchResult {
  calls: FetchCall[];
  mock: ReturnType<typeof vi.fn<typeof fetch>>;
}

export function stubFetch(routes: FetchRoutes): StubFetchResult {
  const calls: FetchCall[] = [];

  const mock = vi.fn<typeof fetch>(async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const parsed = new URL(url, 'http://localhost');
    const pathWithQuery = `${parsed.pathname}${parsed.search}`;
    const path = parsed.pathname;

    calls.push({ method, path, url, init });

    const exactKey = `${method} ${pathWithQuery}`;
    const pathKey = `${method} ${path}`;
    const matchedKey =
      exactKey in routes ? exactKey : pathKey in routes ? pathKey : null;

    if (matchedKey === null) {
      throw new Error(`Unmatched fetch: ${method} ${pathWithQuery}`);
    }

    const handler = routes[matchedKey];
    const body =
      typeof handler === 'function'
        ? await (handler as FetchRouteHandler)(init)
        : handler;

    // A route may return a ready-made Response to model a server error.
    if (body instanceof Response) return body;

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  vi.stubGlobal('fetch', mock);
  return { calls, mock };
}
