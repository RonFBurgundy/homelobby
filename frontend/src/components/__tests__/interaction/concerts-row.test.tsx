// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type TrackseerrConcertShow } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  createDefaultDiscoverRegistry,
  createDiscoverSectionRegistry,
} from '../../../discover';
import { defineLoad, type DiscoverRegistry } from '../../../discover/registry';
import { FeaturesProvider } from '../../../features';
import { errorResponse, renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { ConcertDetailModal } from '../../views/requests/ConcertDetailModal';

const FEATURES: ReadonlySet<string> = new Set<string>([FEATURE_IDS.moviesTv, FEATURE_IDS.music]);
const SAVE_PATH = '/api/requests/music/concerts/saved/ev1';

const SHOW: TrackseerrConcertShow = {
  id: 'ev1',
  name: 'The Examples Live',
  artistName: 'The Examples',
  localDate: '2027-03-01',
  startsAt: null,
  venueName: 'Main Hall',
  city: 'Springfield',
  region: null,
  countryCode: 'US',
  distanceKm: 12.34,
  ticketUrl: 'https://tickets.example/ev1',
  imageUrl: null,
  saved: false,
};

function routes(extra: FetchRoutes = {}): FetchRoutes {
  let saved = false;
  return {
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/requests/music/concerts/near-me': () => ({
      configured: true,
      locationConfigured: true,
      items: [{ ...SHOW, saved }],
    }),
    'GET /api/requests/music/concerts/saved': () => ({
      configured: true,
      items: saved ? [{ ...SHOW, saved }] : [],
    }),
    [`PUT ${SAVE_PATH}`]: () => {
      saved = true;
      return { ok: true };
    },
    [`DELETE ${SAVE_PATH}`]: () => {
      saved = false;
      return { ok: true };
    },
    ...extra,
  };
}

function mount(options: { extra?: FetchRoutes; registry?: DiscoverRegistry } = {}) {
  const fetched = stubFetch(routes(options.extra));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const view = renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider csrfToken="csrf" userId={7} isAdmin={false} navigate={vi.fn()}>
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf"
          userId={7}
          availableFeatures={FEATURES}
          onNavigate={vi.fn()}
          sections={createDiscoverSectionRegistry()}
          {...(options.registry ? { registry: options.registry } : {})}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...view, calls: fetched.calls };
}

const card = () => screen.findByRole('button', { name: 'View concert The Examples Live' });
const musicTab = () =>
  typeKey('Music');

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Concerts row', () => {
  it('shows on All and on Music, and a card opens the concert window', async () => {
    const { user } = mount();
    await card();
    expect(screen.getAllByText('Concerts near you').length).toBeGreaterThan(0);

    await user.click(musicTab());
    await user.click(await card());

    const dialog = screen.getByRole('dialog', { name: 'The Examples Live' });
    expect(within(dialog).getByText(/Main Hall/)).toBeTruthy();
    expect(within(dialog).getByText('12.3 km away')).toBeTruthy();
    const tickets = within(dialog).getByRole('link', { name: 'Tickets' });
    expect(tickets.getAttribute('href')).toBe('https://tickets.example/ev1');
    expect(tickets.getAttribute('target')).toBe('_blank');
    expect(tickets.getAttribute('rel')).toBe('noopener noreferrer');
    const calendar = within(dialog).getByRole('link', { name: 'Add to calendar' });
    expect(calendar.getAttribute('href')).toBe('/api/requests/music/concerts/ev1/calendar.ics');
    expect(calendar.hasAttribute('download')).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await card()).toBeTruthy();
  });

  it('closes on Back and keeps the feed', async () => {
    const { user } = mount();
    await user.click(await card());
    expect(screen.getByRole('dialog')).toBeTruthy();
    window.history.back();
    window.dispatchEvent(new PopStateEvent('popstate'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await card()).toBeTruthy();
  });

  it('saves once, unsaves on the second tap, and updates the card chip', async () => {
    const { user, calls } = mount();
    await user.click(await card());
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const button = within(dialog).getByRole('button', { name: 'Saved' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
    expect(writes()).toEqual([`PUT ${SAVE_PATH}`]);
    // The feed card behind the window picks the change up.
    await waitFor(() => expect(screen.getAllByText('Saved').length).toBe(2));

    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(writes()).toEqual([`PUT ${SAVE_PATH}`, `DELETE ${SAVE_PATH}`]));
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull());
  });

  it('rolls back and toasts when saving fails', async () => {
    const { user } = mount({ extra: { [`PUT ${SAVE_PATH}`]: () => errorResponse(500, 'Save blew up') } });
    await user.click(await card());
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Save blew up')).toBeTruthy();
    const button = within(dialog).getByRole('button', { name: 'Save' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('looks the artist up by name and reports a miss', async () => {
    const { user, calls } = mount({
      extra: { 'GET /api/people/search': { people: [], sources: [] } },
    });
    await user.click(await card());
    await user.click(screen.getByRole('button', { name: 'Artist' }));
    expect(await screen.findByText('No artist page found for The Examples.')).toBeTruthy();
    expect(calls.some((c) => c.url.includes('/api/people/search?q=The+Examples'))).toBe(true);
  });

  it('stacks the artist window over the concert when the lookup finds one', async () => {
    const { user, calls } = mount({
      extra: {
        'GET /api/people/search': {
          people: [
            {
              sourceId: 'music-artists',
              id: 'art1',
              name: 'the examples',
              imageUrl: null,
              roles: ['artist'],
              knownFor: null,
              openRef: { provider: 'trackseerr', kind: 'artist', id: 'art1' },
            },
          ],
          sources: [],
        },
      },
    });
    await user.click(await card());
    await user.click(screen.getByRole('button', { name: 'Artist' }));
    await waitFor(() => expect(calls.some((c) => c.path.includes('art1'))).toBe(true));
  });

  it('cannot save without a session token', () => {
    renderWithProviders(
      <ConcertDetailModal
        show={SHOW}
        onSavedChange={vi.fn()}
        ctx={{
          onClose: vi.fn(),
          openDetail: vi.fn(),
          csrfToken: null,
          onNavigate: vi.fn(),
          isAdmin: false,
        }}
      />,
    );
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('rows shared with a filter', () => {
  it('renders any provider slot that lists the Music filter', async () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register({
      id: 'fake-shows',
      order: 56,
      declaredSlots: [
        { key: 'fake_row', title: 'Fake gigs', density: 'square', alsoOnFilters: ['music'] },
      ],
      useProvider: () => ({
        load: defineLoad({ start: () => Promise.resolve(null), apply: () => undefined }),
        configured: true,
        buildRows: () => [
          { key: 'fake_row', title: 'Fake gigs', render: () => <div key="fake_row">Fake gig card</div> },
        ],
      }),
    });
    const { user } = mount({ registry });
    await user.click(musicTab());
    expect(await screen.findByText('Fake gig card')).toBeTruthy();
    await user.click(
      typeKey('TV'),
    );
    expect(screen.queryByText('Fake gig card')).toBeNull();
  });
});
