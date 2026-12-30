// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Banner, OnboardingCard } from '@homelobby/shared';
import { consumePendingOnboardingGuide, registerOnboardingFlow } from '../../../../onboarding';
import { clearOnboardingCardsCache } from '../../../../onboarding/useOnboardingCards';
import { errorResponse, renderWithProviders, stubFetch, type FetchCall } from '../../../../test/dom';
import { ArtCard } from '../../../ui/ArtCard';
import { BannerStack, clearBannerCache } from '../../../ui/BannerStack';
import { FeedRowFrame } from '../../../ui/FeedRowFrame';
import { HorizontalRail } from '../../../ui/HorizontalRail';
import { OnboardingBanner } from '../../../ui/OnboardingBanner';

afterEach(() => {
  clearBannerCache();
  clearOnboardingCardsCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = '';
});

function csrfOf(call: FetchCall | undefined): string | null {
  return new Headers(call?.init?.headers).get('x-csrf-token');
}

function posts(calls: readonly FetchCall[]): FetchCall[] {
  return calls.filter((call) => call.method === 'POST');
}

describe('ArtCard', () => {
  it('opens from the full-cover button by click, Enter and Space', async () => {
    const onOpen = vi.fn();
    const { user } = renderWithProviders(
      <ArtCard
        aspect="poster"
        imageUrl="/art.jpg"
        imageAlt="Cover"
        placeholderIcon={<span>none</span>}
        title="Dune"
        openLabel="Open Dune"
        priority
        onOpen={onOpen}
      />,
    );
    const open = screen.getByRole('button', { name: 'Open Dune' });
    expect(open.className).toContain('inset-0');
    await user.click(open);
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it('swaps broken art for the placeholder and keeps the card openable', async () => {
    const onOpen = vi.fn();
    const { user } = renderWithProviders(
      <ArtCard
        aspect="square"
        imageUrl="/broken.jpg"
        imageAlt="Cover"
        placeholderIcon={<span>no art</span>}
        title="Dune"
        pressed
        priority
        onOpen={onOpen}
      />,
    );
    fireEvent.error(screen.getByRole('img', { name: 'Cover' }));
    expect(screen.getByText('no art')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Dune', pressed: true }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

function setMetrics(el: Element, metrics: Readonly<Record<string, number>>): void {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(el, key, { configurable: true, writable: true, value });
  }
}

describe('HorizontalRail', () => {
  it('scrolls by one rail width in each direction', async () => {
    const { user } = renderWithProviders(
      <HorizontalRail title="Recent" count={2}>
        <span>card</span>
      </HorizontalRail>,
    );
    const track = screen.getByText('card').parentElement;
    if (!track) throw new Error('missing track');
    const scrollBy = vi.fn();
    setMetrics(track, { clientWidth: 600 });
    Object.defineProperty(track, 'scrollBy', { configurable: true, value: scrollBy });

    await user.click(screen.getByRole('button', { name: 'Scroll Recent right' }));
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 600, behavior: 'smooth' });
    await user.click(screen.getByRole('button', { name: 'Scroll Recent left' }));
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -600, behavior: 'smooth' });
  });
});

describe('FeedRowFrame', () => {
  it('enables the page keys from the scroll position and pages the track', async () => {
    const onNearEnd = vi.fn();
    const register = vi.fn();
    const { user } = renderWithProviders(
      <FeedRowFrame rowKey="new" title="New" isFocused registerRowRef={register} onNearEnd={onNearEnd}>
        <span>card</span>
      </FeedRowFrame>,
    );
    expect(register).toHaveBeenCalledWith('new', screen.getByRole('region', { name: 'New' }));
    const left = screen.getByRole<HTMLButtonElement>('button', { name: 'Page New left' });
    const right = screen.getByRole<HTMLButtonElement>('button', { name: 'Page New right' });
    expect(left.disabled).toBe(true);
    expect(right.disabled).toBe(true);

    const track = screen.getByText('card').parentElement;
    if (!track) throw new Error('missing track');
    const scrollBy = vi.fn();
    Object.defineProperty(track, 'scrollBy', { configurable: true, value: scrollBy });
    setMetrics(track, { clientWidth: 500, scrollWidth: 2000, scrollLeft: 0 });
    fireEvent.scroll(track);
    expect(left.disabled).toBe(true);
    expect(right.disabled).toBe(false);
    await user.click(right);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 500, behavior: 'smooth' });
    expect(onNearEnd).not.toHaveBeenCalled();

    setMetrics(track, { scrollLeft: 1500 });
    fireEvent.scroll(track);
    expect(right.disabled).toBe(true);
    expect(onNearEnd).toHaveBeenCalled();
    await user.click(left);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -500, behavior: 'smooth' });
  });
});

function banner(over: Partial<Banner> = {}): Banner {
  return {
    id: 'announcement:1',
    sourceId: 'announcement',
    severity: 'info',
    title: 'Reboot',
    body: 'Tonight at nine',
    startsAt: null,
    endsAt: null,
    dismissible: true,
    persistentDismiss: true,
    ...over,
  };
}

const DISMISS_BANNER = 'POST /api/banners/announcement%3A1/dismiss';

describe('BannerStack', () => {
  it('expands and collapses the body', async () => {
    stubFetch({ 'GET /api/banners': { banners: [banner()] } });
    const { user } = renderWithProviders(<BannerStack csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    const less = screen.getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Tonight at nine').className).not.toContain('line-clamp-1 ');
    await user.click(less);
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });

  it('removes the banner and saves the dismissal once', async () => {
    const { calls } = stubFetch({
      'GET /api/banners': { banners: [banner()] },
      [DISMISS_BANNER]: { ok: true },
    });
    const { user } = renderWithProviders(<BannerStack csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss: Reboot' }));
    expect(screen.queryByText('Reboot')).toBeNull();
    expect(posts(calls).map((c) => c.path)).toEqual(['/api/banners/announcement%3A1/dismiss']);
    expect(csrfOf(posts(calls)[0])).toBe('csrf-1');
  });

  it('brings the banner back with an error when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubFetch({
      'GET /api/banners': { banners: [banner()] },
      [DISMISS_BANNER]: () => errorResponse(500, 'Database is busy'),
    });
    const { user } = renderWithProviders(<BannerStack csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss: Reboot' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Database is busy');
    expect(screen.getByRole('button', { name: 'Dismiss: Reboot' })).toBeTruthy();
  });

  it.each([
    ['a session-only banner', 'csrf-1', false],
    ['a viewer without a csrf token', null, true],
  ] as const)('hides %s without calling the server', async (_name, token, persistentDismiss) => {
    const { calls } = stubFetch({
      'GET /api/banners': { banners: [banner({ persistentDismiss })] },
    });
    const { user } = renderWithProviders(<BannerStack csrfToken={token} />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss: Reboot' }));
    expect(screen.queryByText('Reboot')).toBeNull();
    expect(posts(calls)).toEqual([]);
  });
});

const CARD: OnboardingCard = {
  id: 'plex-setup',
  serviceSlug: 'plex',
  placement: 'discover',
  title: 'Set up Plex',
  body: 'Start here.',
  actionLabel: 'Go',
  action: { type: 'route', route: '#/requests' },
  extraLinks: [
    { label: 'Read guide', url: '#/guides?guide=plex-basics' },
    { label: 'Open account', url: '#/account' },
    { label: 'Website', url: 'https://example.invalid/help' },
  ],
  dismissible: true,
};

const DISMISS_CARD = 'POST /api/onboarding/cards/plex-setup/dismiss';

function cardRoutes(card: OnboardingCard = CARD): Record<string, unknown> {
  return { 'GET /api/onboarding/cards': { cards: [card] }, [DISMISS_CARD]: { ok: true } };
}

describe('OnboardingBanner', () => {
  it('sends one dismiss call and removes the card, with no confirm step', async () => {
    const { calls } = stubFetch(cardRoutes());
    const { user } = renderWithProviders(<OnboardingBanner placement="discover" csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss: Set up Plex' }));
    expect(screen.queryByRole('region', { name: 'Set up Plex' })).toBeNull();
    expect(posts(calls).map((c) => c.path)).toEqual(['/api/onboarding/cards/plex-setup/dismiss']);
    expect(csrfOf(posts(calls)[0])).toBe('csrf-1');
    expect(calls[0]?.url).toBe('/api/onboarding/cards?placement=discover');
  });

  it('restores the card and shows the error when dismiss fails', async () => {
    stubFetch({ ...cardRoutes(), [DISMISS_CARD]: () => errorResponse(500, 'Could not dismiss') });
    const { user } = renderWithProviders(<OnboardingBanner placement="discover" csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss: Set up Plex' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not dismiss');
    expect(screen.getByRole('region', { name: 'Set up Plex' })).toBeTruthy();
  });

  it('cannot dismiss without a csrf token', async () => {
    const { calls } = stubFetch(cardRoutes());
    const { user } = renderWithProviders(<OnboardingBanner placement="discover" csrfToken={null} />);
    const dismiss = await screen.findByRole<HTMLButtonElement>('button', { name: 'Dismiss: Set up Plex' });
    await user.click(dismiss);
    expect(dismiss.disabled).toBe(true);
    expect(posts(calls)).toEqual([]);
  });

  it('runs the card action and each kind of extra link', async () => {
    stubFetch(cardRoutes());
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { user } = renderWithProviders(<OnboardingBanner placement="discover" csrfToken="csrf-1" />);
    const card = within(await screen.findByRole('region', { name: 'Set up Plex' }));

    await user.click(card.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(window.location.hash).toBe('#/requests'));

    await user.click(card.getByRole('button', { name: 'Read guide' }));
    await waitFor(() => expect(window.location.hash).toBe('#/guides'));
    expect(consumePendingOnboardingGuide()).toBe('plex-basics');

    await user.click(card.getByRole('button', { name: 'Open account' }));
    await waitFor(() => expect(window.location.hash).toBe('#/account'));

    expect(open).not.toHaveBeenCalled();
    await user.click(card.getByRole('button', { name: 'Website' }));
    expect(open).toHaveBeenCalledWith('https://example.invalid/help', '_blank', 'noopener,noreferrer');
  });

  it('shows a flow action only once its handler is registered, then runs it', async () => {
    stubFetch(cardRoutes({ ...CARD, action: { type: 'flow', flow: 'pair-device' }, extraLinks: [] }));
    const handler = vi.fn();
    const unregister = registerOnboardingFlow('pair-device', handler);
    const { user } = renderWithProviders(<OnboardingBanner placement="discover" csrfToken="csrf-1" />);
    await user.click(await screen.findByRole('button', { name: 'Go' }));
    expect(handler).toHaveBeenCalledTimes(1);
    unregister();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Go' })).toBeNull());
  });
});
