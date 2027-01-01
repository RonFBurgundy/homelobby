// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import {
  createDefaultRequestStatusRegistry,
  aggregateRequestStatus,
  type RequestStatus,
} from '@homelobby/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/dom';
import {
  ArtCard,
  ListRow,
  STATUS_TONE_CLASSES,
  StatusChip,
  StatusLed,
  Synopsis,
  ledForMediaAvailability,
  ledForMusicItemStatus,
  ledForRequestStatus,
  type LedState,
  ToolButton,
  ToolTray,
  toneForIssueStatus,
  toneForMediaAvailability,
  toneForMusicItemStatus,
  toneForRequestStatus,
  type StatusTone,
} from '../ui';

describe('StatusChip', () => {
  const tones = Object.keys(STATUS_TONE_CLASSES) as StatusTone[];
  it.each(tones)('renders %s tone classes and label', (tone) => {
    const html = renderToStaticMarkup(<StatusChip tone={tone} label="Hello" />);
    expect(html).toContain('Hello');
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('text-micro');
    expect(html).toContain(STATUS_TONE_CLASSES[tone]);
  });

  it('renders an icon before the label', () => {
    const html = renderToStaticMarkup(
      <StatusChip tone="info" label="Go" icon={<svg data-testid="i" />} />,
    );
    expect(html.indexOf('data-testid="i"')).toBeLessThan(html.indexOf('Go'));
  });
});

describe('toneForRequestStatus', () => {
  it('maps every canonical request status to a tone', () => {
    expect(toneForRequestStatus('pending')).toBe('attention');
    expect(toneForRequestStatus('partially_available')).toBe('attention');
    expect(toneForRequestStatus('processing')).toBe('info');
    expect(toneForRequestStatus('downloading')).toBe('info');
    expect(toneForRequestStatus('available')).toBe('success');
    expect(toneForRequestStatus('declined')).toBe('error');
    expect(toneForRequestStatus('failed')).toBe('error');
  });

  it('renders a fake integration through map, aggregate, tone and LED with no core edits', () => {
    const registry = createDefaultRequestStatusRegistry();
    registry.register<'queued' | 'done'>({
      integration: 'fakeflix',
      toStatus: (raw): RequestStatus => (raw === 'done' ? 'available' : 'downloading'),
    });
    const statuses = [registry.map('fakeflix', 'done'), registry.map('fakeflix', 'queued')];
    const aggregate = aggregateRequestStatus(statuses);
    expect(aggregate).toBe('downloading');
    expect(toneForRequestStatus(aggregate)).toBe('info');
    expect(ledForRequestStatus(aggregate)).toBe('processing');
  });
});

describe('toneForIssueStatus', () => {
  it('maps issue statuses to tones', () => {
    expect(toneForIssueStatus('resolved')).toBe('success');
    expect(toneForIssueStatus('Resolved')).toBe('success');
    expect(toneForIssueStatus('closed')).toBe('success');
    expect(toneForIssueStatus('open')).toBe('attention');
    expect(toneForIssueStatus('whatever')).toBe('neutral');
  });
});

describe('ToolButton', () => {
  it('has aria-label and hides the text label below sm', () => {
    const html = renderToStaticMarkup(
      <ToolButton icon={<svg />} label="Report issue" onClick={() => undefined} />,
    );
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('<span class="hidden sm:inline">Report issue</span>');
    expect(html).toContain('hover:text-amber');
    expect(html).not.toContain('disabled=""');
  });

  it('busy disables and swaps the label', () => {
    const html = renderToStaticMarkup(
      <ToolButton
        variant="danger"
        icon={<svg />}
        label="Cancel"
        busy
        busyLabel="Cancelling…"
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Cancelling…');
    expect(html).toContain('hover:text-status-error');
  });
});

describe('ListRow', () => {
  it('places status and tools in separate cells', () => {
    const html = renderToStaticMarkup(
      <ListRow
        title="Title"
        status={<span>STATUS</span>}
        tools={
          <ToolTray>
            <span>TOOLS</span>
          </ToolTray>
        }
      />,
    );
    expect(html.startsWith('<li')).toBe(true);
    expect(html.indexOf('STATUS')).toBeLessThan(html.indexOf('TOOLS'));
    expect(html).toMatch(/self-start justify-self-end">\s*<span>STATUS/);
    expect(html).toContain('sm:self-end');
    expect(html).toContain('col-span-2');
  });

  it('uses a two-column grid without an empty first column when media is absent', () => {
    const html = renderToStaticMarkup(
      <ListRow title="T" status={<span>S</span>} tools={<span>X</span>}>
        <span>KIDS</span>
      </ListRow>,
    );
    expect(html).toContain('grid-cols-[minmax(0,1fr)_auto]');
    expect(html).not.toContain('grid-cols-[auto_minmax');
    expect(html).toContain('col-start-2 row-start-1 self-start justify-self-end');
    expect(html).toContain('col-span-2 col-start-1');
  });

  it('renders a div with as="div"', () => {
    const html = renderToStaticMarkup(<ListRow as="div" title="T" />);
    expect(html.startsWith('<div')).toBe(true);
  });
});

describe('toneForMediaAvailability', () => {
  it('maps every availability value', () => {
    expect(toneForMediaAvailability('available')).toBe('success');
    expect(toneForMediaAvailability('processing')).toBe('info');
    expect(toneForMediaAvailability('partially_available')).toBe('attention');
    expect(toneForMediaAvailability('pending')).toBe('attention');
    expect(toneForMediaAvailability('unknown')).toBeNull();
  });
});

describe('toneForMusicItemStatus', () => {
  it('maps music statuses and ignores unknown ones', () => {
    expect(toneForMusicItemStatus('in_library')).toBe('success');
    expect(toneForMusicItemStatus('available')).toBe('success');
    expect(toneForMusicItemStatus('collecting')).toBe('info');
    expect(toneForMusicItemStatus('Monitored')).toBe('info');
    expect(toneForMusicItemStatus('requested')).toBe('attention');
    expect(toneForMusicItemStatus('approved')).toBe('attention');
    expect(toneForMusicItemStatus('partial')).toBe('attention');
    expect(toneForMusicItemStatus('')).toBeNull();
  });
});

describe('ArtCard', () => {
  const base = {
    imageUrl: '/a.jpg',
    imageAlt: 'Art',
    placeholderIcon: <svg data-testid="ph" />,
    title: 'Title',
  } as const;

  it.each([
    ['poster', 'aspect-[2/3]'],
    ['book', 'aspect-[2/3]'],
    ['square', 'aspect-square'],
  ] as const)('applies the %s aspect', (aspect, cls) => {
    expect(renderToStaticMarkup(<ArtCard {...base} aspect={aspect} />)).toContain(cls);
  });

  it('places tag top-left and status top-right with no tool or menu zones', () => {
    const html = renderToStaticMarkup(
      <ArtCard
        {...base}
        aspect="poster"
        tag={<StatusChip tone="neutral" label="Movie" />}
        status={<StatusChip tone="success" label="Available" />}
        onOpen={() => undefined}
      />,
    );
    expect(html).toMatch(/data-art-zone="tag"[^>]*>.*Movie/);
    expect(html).toContain('left-1.5 top-1.5');
    expect(html).toContain('right-1.5 top-1.5');
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
    expect(html.indexOf('Movie')).toBeLessThan(html.indexOf('Available'));
  });

  it('renders only the open button when onOpen is provided', () => {
    const html = renderToStaticMarkup(
      <ArtCard
        {...base}
        aspect="square"
        onOpen={() => undefined}
        openLabel="Open it"
      />,
    );
    expect(html).toContain('aria-label="Open it"');
    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
  });

  it('renders the placeholder when there is no image and no open button without onOpen', () => {
    const html = renderToStaticMarkup(<ArtCard {...base} imageUrl={null} aspect="poster" />);
    expect(html).toContain('data-testid="ph"');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<button');
  });
});

describe('ToolButton ariaLabel', () => {
  it('defaults aria-label to the label and lets ariaLabel override it', () => {
    const base = renderToStaticMarkup(<ToolButton icon={<svg />} label="Send" onClick={() => undefined} />);
    expect(base).toContain('aria-label="Send"');
    const custom = renderToStaticMarkup(
      <ToolButton icon={<svg />} label="Send" ariaLabel="Send Dune to e-reader" onClick={() => undefined} />,
    );
    expect(custom).toContain('aria-label="Send Dune to e-reader"');
    expect(custom).not.toContain('aria-label="Send"');
  });
});

describe('StatusLed', () => {
  const states: LedState[] = ['available', 'partial', 'processing', 'pending', 'failed', 'off'];
  it.each(states)('renders %s as an accessible image with label and tooltip', (state) => {
    const html = renderToStaticMarkup(<StatusLed state={state} label={`Label ${state}`} />);
    expect(html).toContain('role="img"');
    expect(html).toContain(`aria-label="Label ${state}"`);
    expect(html).toContain(`title="Label ${state}"`);
    expect(html).toContain(`data-led-state="${state}"`);
  });

  it('pulses only while processing', () => {
    expect(renderToStaticMarkup(<StatusLed state="processing" label="x" />)).toContain('led-pulse');
    expect(renderToStaticMarkup(<StatusLed state="available" label="x" />)).not.toContain('led-pulse');
  });
});

describe('LED mappers', () => {
  it('ledForRequestStatus covers the union', () => {
    expect(ledForRequestStatus('pending')).toBe('pending');
    expect(ledForRequestStatus('processing')).toBe('processing');
    expect(ledForRequestStatus('downloading')).toBe('processing');
    expect(ledForRequestStatus('partially_available')).toBe('partial');
    expect(ledForRequestStatus('available')).toBe('available');
    expect(ledForRequestStatus('declined')).toBe('failed');
    expect(ledForRequestStatus('failed')).toBe('failed');
  });

  it('ledForMediaAvailability covers the union', () => {
    expect(ledForMediaAvailability('available')).toBe('available');
    expect(ledForMediaAvailability('partially_available')).toBe('partial');
    expect(ledForMediaAvailability('processing')).toBe('processing');
    expect(ledForMediaAvailability('pending')).toBe('pending');
    expect(ledForMediaAvailability('unknown')).toBeNull();
  });

  it('ledForMusicItemStatus maps known strings and returns null otherwise', () => {
    expect(ledForMusicItemStatus('in_library')).toBe('available');
    expect(ledForMusicItemStatus('Partial')).toBe('partial');
    expect(ledForMusicItemStatus('collecting')).toBe('processing');
    expect(ledForMusicItemStatus('requested')).toBe('pending');
    expect(ledForMusicItemStatus('nonsense')).toBeNull();
    expect(ledForMusicItemStatus('')).toBeNull();
  });
});

describe('StatusLed on artwork', () => {
  const led = <StatusLed state="available" label="In library" />;

  function parts(html: string): { plate: string; light: string } {
    const match = /<span class="([^"]*rounded-full[^"]*)"><span role="img"[^>]*class="([^"]*)"/.exec(html);
    return { plate: match?.[1] ?? '', light: match?.[2] ?? '' };
  }

  it('gets an opaque ringed plate and a larger light inside an ArtCard', () => {
    const { plate, light } = parts(
      renderToStaticMarkup(
        <ArtCard
          aspect="square"
          imageUrl={null}
          imageAlt=""
          placeholderIcon={null}
          title="Album"
          status={led}
        />,
      ),
    );
    expect(plate.split(' ')).toContain('bg-obsidian');
    expect(plate.split(' ')).toContain('ring-1');
    expect(plate).not.toContain('bg-obsidian/90');
    expect(light.split(' ')).toContain('h-3');
    expect(light).toContain('bg-status-success');
  });

  it('keeps the small translucent plate elsewhere', () => {
    const { plate, light } = parts(renderToStaticMarkup(led));
    expect(plate.split(' ')).toContain('bg-obsidian/90');
    expect(plate).not.toContain('ring-1');
    expect(light.split(' ')).toContain('h-2.5');
  });
});

describe('Synopsis', () => {
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(HTMLParagraphElement.prototype, 'scrollHeight');
  });

  it('offers More only when the clamped text overflows, and toggles it', async () => {
    Object.defineProperty(HTMLParagraphElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 500,
    });
    const { user } = renderWithProviders(<Synopsis collapsedLines={3}>A long story.</Synopsis>);
    const text = screen.getByText('A long story.');
    expect(text.className).toContain('line-clamp-3');

    const more = screen.getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await user.click(more);
    const less = screen.getByRole('button', { name: 'Less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    expect(text.className).not.toContain('line-clamp');

    await user.click(less);
    expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
    expect(text.className).toContain('line-clamp');
  });

  it('shows no button when the text fits', () => {
    renderWithProviders(<Synopsis collapsedLines={3}>Short.</Synopsis>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Short.').className).toContain('text-ink');
  });
});
