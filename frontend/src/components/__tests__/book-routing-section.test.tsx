import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminBookRoutingResponse } from '@homelobby/shared';
import {
  BookRoutingForm,
  IDLE_BOOK_ROUTING_STATUS,
  type BookRoutingStatus,
} from '../../settings/BookRoutingSection';
import {
  buildBookRoutingPatch,
  draftFromBookRouting,
  hasBookRoutingChoice,
  isBookRoutingChanged,
  withKindChoice,
  type BookRoutingDraft,
} from '../../settings/bookRoutingFormState';
import {
  SETTINGS_SECTION_BOOK_ROUTING,
  SETTINGS_SECTION_SIGNIN,
  SETTINGS_SECTION_USERS,
  createDefaultSettingsSections,
} from '../../settings';
import {
  fetchAdminBookRouting,
  updateAdminBookRouting,
} from '../../services/bookRoutingApi';

function routingResponse(
  over: Partial<AdminBookRoutingResponse> = {},
): AdminBookRoutingResponse {
  return {
    ebook: 'auto',
    audiobook: 'auto',
    fallback: true,
    hasChoice: true,
    configuredBackends: [
      { id: 'audiobookrequest', label: 'AudioBookRequest' },
      { id: 'shelfmark', label: 'Shelfmark' },
    ],
    kinds: [
      {
        kind: 'ebook',
        label: 'Ebooks',
        selected: 'auto',
        autoBackendId: 'shelfmark',
        autoBackendLabel: 'Shelfmark',
        backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
      },
      {
        kind: 'audiobook',
        label: 'Audiobooks',
        selected: 'auto',
        autoBackendId: 'audiobookrequest',
        autoBackendLabel: 'AudioBookRequest',
        backends: [
          { id: 'audiobookrequest', label: 'AudioBookRequest' },
          { id: 'shelfmark', label: 'Shelfmark' },
        ],
      },
    ],
    ...over,
  };
}

function renderForm(
  data: AdminBookRoutingResponse,
  opts: {
    draft?: BookRoutingDraft;
    status?: BookRoutingStatus;
    canSave?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    <BookRoutingForm
      data={data}
      draft={opts.draft ?? draftFromBookRouting(data)}
      status={opts.status ?? IDLE_BOOK_ROUTING_STATUS}
      canSave={opts.canSave ?? true}
      onChange={() => undefined}
      onSave={() => undefined}
    />,
  );
}

describe('book routing form state', () => {
  const data = routingResponse();
  const base = draftFromBookRouting(data);

  it('starts unchanged and builds null patch', () => {
    expect(isBookRoutingChanged(base, base)).toBe(false);
    expect(buildBookRoutingPatch(base, base)).toBeNull();
  });

  it('builds minimal patches for ebook, audiobook, and fallback changes', () => {
    const audioChanged = withKindChoice(base, 'audiobook', 'shelfmark');
    expect(isBookRoutingChanged(audioChanged, base)).toBe(true);
    expect(buildBookRoutingPatch(audioChanged, base)).toEqual({ audiobook: 'shelfmark' });

    const ebookChanged = withKindChoice(base, 'ebook', 'shelfmark');
    expect(buildBookRoutingPatch(ebookChanged, base)).toEqual({ ebook: 'shelfmark' });

    const fallbackChanged = { ...base, fallback: false };
    expect(buildBookRoutingPatch(fallbackChanged, base)).toEqual({ fallback: false });
  });

  it('checks hasBookRoutingChoice requires at least one kind with two configured backends', () => {
    expect(hasBookRoutingChoice(data)).toBe(true);
    const singleBackend = routingResponse({
      hasChoice: false,
      configuredBackends: [{ id: 'shelfmark', label: 'Shelfmark' }],
      kinds: [
        {
          kind: 'ebook',
          label: 'Ebooks',
          selected: 'auto',
          autoBackendId: 'shelfmark',
          autoBackendLabel: 'Shelfmark',
          backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
        },
        {
          kind: 'audiobook',
          label: 'Audiobooks',
          selected: 'auto',
          autoBackendId: 'shelfmark',
          autoBackendLabel: 'Shelfmark',
          backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
        },
      ],
    });
    expect(hasBookRoutingChoice(singleBackend)).toBe(false);
  });
});

describe('BookRoutingForm rendering', () => {
  it('renders nothing when fewer than two backends are configured for every kind', () => {
    const onlyShelfmark = routingResponse({
      hasChoice: false,
      configuredBackends: [{ id: 'shelfmark', label: 'Shelfmark' }],
      kinds: [
        {
          kind: 'ebook',
          label: 'Ebooks',
          selected: 'auto',
          autoBackendId: 'shelfmark',
          autoBackendLabel: 'Shelfmark',
          backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
        },
        {
          kind: 'audiobook',
          label: 'Audiobooks',
          selected: 'auto',
          autoBackendId: 'shelfmark',
          autoBackendLabel: 'Shelfmark',
          backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
        },
      ],
    });
    expect(renderForm(onlyShelfmark)).toBe('');
  });

  it('renders labelled per-format selects, configured services help text, and fallback switch', () => {
    const html = renderForm(routingResponse());
    expect(html).toContain('Request routing');
    expect(html).toContain('Configured services:');
    expect(html).toContain('AudioBookRequest, Shelfmark');
    expect(html).toContain('for="book-routing-ebook"');
    expect(html).toContain('id="book-routing-ebook"');
    expect(html).toContain('name="book-routing-ebook"');
    expect(html).toContain('for="book-routing-audiobook"');
    expect(html).toContain('id="book-routing-audiobook"');
    expect(html).toContain('name="book-routing-audiobook"');
    expect(html).toContain('Automatic (Shelfmark)');
    expect(html).toContain('Automatic (AudioBookRequest)');
    expect(html).toContain('Fall back to another service if the chosen one is down');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('h-11');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('renders a third backend without special-casing', () => {
    const withThird = routingResponse({
      configuredBackends: [
        { id: 'audiobookrequest', label: 'AudioBookRequest' },
        { id: 'shelfmark', label: 'Shelfmark' },
        { id: 'readarr', label: 'Readarr' },
      ],
      kinds: [
        {
          kind: 'ebook',
          label: 'Ebooks',
          selected: 'readarr',
          autoBackendId: 'shelfmark',
          autoBackendLabel: 'Shelfmark',
          backends: [
            { id: 'shelfmark', label: 'Shelfmark' },
            { id: 'readarr', label: 'Readarr' },
          ],
        },
        {
          kind: 'audiobook',
          label: 'Audiobooks',
          selected: 'auto',
          autoBackendId: 'audiobookrequest',
          autoBackendLabel: 'AudioBookRequest',
          backends: [
            { id: 'audiobookrequest', label: 'AudioBookRequest' },
            { id: 'shelfmark', label: 'Shelfmark' },
            { id: 'readarr', label: 'Readarr' },
          ],
        },
      ],
      ebook: 'readarr',
    });
    const html = renderForm(withThird);
    expect(html).toContain('AudioBookRequest, Shelfmark, Readarr');
    expect(html).toMatch(/<option value="readarr" selected="">Readarr<\/option>/);
  });

  it('disables Save when unchanged, saving, or lacking CSRF token, and displays Saved/alert states', () => {
    const data = routingResponse();
    const base = draftFromBookRouting(data);
    const saveDisabled = (html: string): boolean =>
      /<button[^>]*disabled=""[^>]*>(Save|Saving\.\.\.)/.test(html);

    expect(saveDisabled(renderForm(data))).toBe(true);
    const changed = withKindChoice(base, 'audiobook', 'shelfmark');
    expect(saveDisabled(renderForm(data, { draft: changed }))).toBe(false);
    expect(saveDisabled(renderForm(data, { draft: changed, canSave: false }))).toBe(true);
    expect(
      saveDisabled(
        renderForm(data, {
          draft: changed,
          status: { saving: true, saved: false, error: null },
        }),
      ),
    ).toBe(true);

    const savedHtml = renderForm(data, {
      status: { saving: false, saved: true, error: null },
    });
    expect(savedHtml).toContain('role="status"');
    expect(savedHtml).toContain('Saved');

    const errorHtml = renderForm(data, {
      status: { saving: false, saved: false, error: 'Could not save request routing. boom' },
    });
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Could not save request routing. boom');
  });
});

describe('Settings section registration for Request routing', () => {
  it('registers Request routing right after Users (Quotas) and before Sign-in when books/audiobooks are available', () => {
    const registry = createDefaultSettingsSections();
    expect(registry.list(new Set()).map((s) => s.id)).not.toContain(SETTINGS_SECTION_BOOK_ROUTING);

    const withBooks = registry.list(new Set(['books', 'audiobooks'])).map((s) => s.id);
    const usersAt = withBooks.indexOf(SETTINGS_SECTION_USERS);
    const routingAt = withBooks.indexOf(SETTINGS_SECTION_BOOK_ROUTING);
    const signinAt = withBooks.indexOf(SETTINGS_SECTION_SIGNIN);
    expect(routingAt).toBeGreaterThan(usersAt);
    expect(signinAt).toBeGreaterThan(routingAt);
  });
});

describe('bookRoutingApi', () => {
  it('fetchAdminBookRouting GETs /api/admin/book-routing and parses response', async () => {
    const payload = routingResponse();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const res = await fetchAdminBookRouting(fetchImpl);
    expect(res).toEqual(payload);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/book-routing');
    expect(init?.method).toBe('GET');
  });

  it('updateAdminBookRouting PUTs patch with CSRF header and parses response', async () => {
    const payload = routingResponse({ audiobook: 'shelfmark' });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const res = await updateAdminBookRouting({ audiobook: 'shelfmark' }, 'csrf-123', fetchImpl);
    expect(res.audiobook).toBe('shelfmark');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/book-routing');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-CSRF-Token': 'csrf-123',
    });
    expect(init?.body).toBe(JSON.stringify({ audiobook: 'shelfmark' }));
  });
});
