import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionItem, ConnectionTestResponse } from '@homelobby/shared';
import { ApiError } from '../../services/api';
import { TEST_RATE_LIMITED_MESSAGE, testConnection } from '../../services/connectionsApi';
import { ConnectionSetupView, type ConnectionSetupViewProps } from '../ConnectionSetupPanel';
import { ConnectionsList } from '../ConnectionsSection';
import {
  RESULT_TONE,
  SECRET_MASK,
  buildSnippet,
  canRunTest,
  runConnectionTest,
} from '../connectionSetupState';

function item(over: Partial<ConnectionItem> = {}): ConnectionItem {
  return {
    slug: 'seerr',
    name: 'Seerr',
    description: 'Requests',
    icon: 'tv',
    state: 'incomplete',
    env: [
      { name: 'SEERR_API_KEY', required: false, set: false, kind: 'secret' },
      { name: 'SEERR_URL', required: true, set: true, kind: 'url' },
    ],
    features: [],
    checkedAt: null,
    testable: true,
    ...over,
  };
}

const FAKE: ConnectionItem = item({
  slug: 'fake',
  name: 'Fakearr',
  env: [
    { name: 'FAKE_HOST', required: true, set: false, kind: 'text' },
    { name: 'FAKE_TOKEN', required: true, set: false, kind: 'secret' },
  ],
  testable: false,
});

function view(over: Partial<ConnectionSetupViewProps> = {}): string {
  return renderToStaticMarkup(
    <ConnectionSetupView
      item={item()}
      values={{}}
      revealed={new Set()}
      format="env"
      test={{ phase: 'idle' }}
      csrfToken="tok"
      copyStatus="idle"
      {...over}
    />,
  );
}

function preview(html: string): string {
  return /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '';
}

function resp(result: ConnectionTestResponse['result'], message = 'msg'): Response {
  return new Response(JSON.stringify({ result, message }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ConnectionSetupView', () => {
  it('renders one labelled input per variable by kind, required first, never prefilled', () => {
    const html = view();
    expect(html.indexOf('SEERR_URL')).toBeLessThan(html.indexOf('SEERR_API_KEY'));
    expect(html).toContain('type="url"');
    expect(html).toContain('placeholder="http://192.168.1.10:5055"');
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain('optional');
    expect(html).toContain('set</');
    expect(html).not.toMatch(/value="[^"]/);
    expect(html).toMatch(/<label for="[^"]+"[^>]*>.*SEERR_URL/);
    expect(html).toContain('Values stay in this browser.');
  });

  it('disables Test until required fields are filled and hides it when untestable', () => {
    const testButton = (html: string): string | undefined =>
      /<button[^>]*>(?:(?!<\/button>)[\s\S])*?Test<\/button>/.exec(html)?.[0];
    expect(testButton(view())).toContain('disabled=""');
    expect(testButton(view({ values: { SEERR_URL: 'http://x' } }))).not.toContain('disabled=""');
    expect(testButton(view({ values: { SEERR_URL: 'http://x' }, csrfToken: null }))).toContain('disabled=""');
    expect(testButton(view({ item: FAKE, values: { FAKE_HOST: 'h', FAKE_TOKEN: 't' } }))).toBeUndefined();
  });

  it('renders the result chip and message for each tone, and an error alert', () => {
    for (const [result, label] of [
      ['ok', 'Works'],
      ['unreachable', 'Not responding'],
      ['auth_failed', 'Key rejected'],
    ] as const) {
      const html = view({ test: { phase: 'done', response: { result, message: `m-${result}` } } });
      expect(html).toContain(label);
      expect(html).toContain(`m-${result}`);
    }
    expect(RESULT_TONE.ok).toBe('success');
    expect(RESULT_TONE.reachable).toBe('neutral');
    expect(RESULT_TONE.blocked).toBe('attention');
    expect(RESULT_TONE.unreachable).toBe('error');
    expect(view({ test: { phase: 'error', message: TEST_RATE_LIMITED_MESSAGE } })).toContain('Wait a minute');
  });

  it('masks secrets in the preview unless shown', () => {
    const values = { SEERR_URL: 'http://a:1', SEERR_API_KEY: 'hunter2' };
    const masked = view({ values });
    expect(preview(masked)).toContain(SECRET_MASK);
    expect(preview(masked)).not.toContain('hunter2');
    expect(preview(view({ values, revealed: new Set(['SEERR_API_KEY']) }))).toContain('hunter2');
    expect(view({ values, format: 'compose' })).toContain('environment:');
  });

  it('works for a fake second integration with no per-integration code', () => {
    const html = view({ item: FAKE, values: { FAKE_HOST: 'box', FAKE_TOKEN: 's3cret' } });
    expect(html).toContain('FAKE_HOST');
    expect(html).toContain('type="password"');
    expect(preview(html)).not.toContain('s3cret');
    expect(buildSnippet(FAKE, { FAKE_HOST: 'box', FAKE_TOKEN: 's3cret' }, 'env', true)).toBe(
      'FAKE_HOST=box\nFAKE_TOKEN=s3cret',
    );
  });
});

describe('ConnectionsList setup toggle', () => {
  it('offers Check values for testable rows and Set up otherwise on the same row as the status chip; panel starts closed', () => {
    const html = renderToStaticMarkup(<ConnectionsList connections={[item(), FAKE]} csrfToken="t" />);
    expect(html).toContain('Check values');
    expect(html).toContain('Set up</button>');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Values stay in this browser.');
    expect(html.indexOf('Check values')).toBeLessThan(html.indexOf('Missing settings'));
  });

  it('renders advisories as non-failing status notices when present', () => {
    const advisory =
      'Cover thumbnails are off in Calibre-Web. Turn on thumbnail generation (Admin › Scheduled tasks) so book pages load faster.';
    const calibre = item({
      slug: 'calibre-web',
      name: 'Calibre-Web',
      state: 'reachable',
      advisories: [advisory],
    });
    const html = renderToStaticMarkup(<ConnectionsList connections={[calibre]} csrfToken="t" />);
    expect(html).toContain('Reachable');
    expect(html).toContain(advisory);
    expect(html).toContain('role="status"');
  });
});

describe('snippet and test logic', () => {
  it('copied text carries real values while the preview masks them', () => {
    const values = { SEERR_URL: 'http://a:1', SEERR_API_KEY: 'p w' };
    expect(buildSnippet(item(), values, 'env', true)).toBe("SEERR_URL=http://a:1\nSEERR_API_KEY='p w'");
    expect(buildSnippet(item(), values, 'env', false)).toBe(`SEERR_URL=http://a:1\nSEERR_API_KEY=${SECRET_MASK}`);
    expect(buildSnippet(item(), values, 'compose', true)).toBe(
      "environment:\n  SEERR_URL: 'http://a:1'\n  SEERR_API_KEY: 'p w'",
    );
  });

  it('canRunTest needs required values, a CSRF token and a testable item', () => {
    expect(canRunTest(item(), {}, 'tok')).toBe(false);
    expect(canRunTest(item(), { SEERR_URL: 'x' }, 'tok')).toBe(true);
    expect(canRunTest(item(), { SEERR_URL: 'x' }, null)).toBe(false);
    expect(canRunTest(FAKE, { FAKE_HOST: 'a', FAKE_TOKEN: 'b' }, 'tok')).toBe(false);
  });

  it('testConnection posts only typed values with the CSRF header and parses the result', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(resp('ok', 'fine')));
    const out = await testConnection('seerr', { SEERR_URL: 'http://a' }, 'tok', fetchImpl as unknown as typeof fetch);
    expect(out).toEqual({ result: 'ok', message: 'fine' });
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('/api/admin/connections/seerr/test');
    expect(call[1].method).toBe('POST');
    expect((call[1].headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
    expect(JSON.parse(String(call[1].body))).toEqual({ values: { SEERR_URL: 'http://a' } });
  });

  it('testConnection turns 429 into a friendly error', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 429 })));
    await expect(testConnection('seerr', {}, 'tok', fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      status: 429,
      message: TEST_RATE_LIMITED_MESSAGE,
    });
  });

  it('runConnectionTest sends only filled values and reports errors', async () => {
    const testImpl = vi.fn(() => Promise.resolve({ result: 'reachable', message: 'hi' } as const));
    const state = await runConnectionTest(item(), { SEERR_URL: ' http://a ', SEERR_API_KEY: '' }, 'tok', testImpl);
    expect(testImpl).toHaveBeenCalledWith('seerr', { SEERR_URL: 'http://a' }, 'tok');
    expect(state).toEqual({ phase: 'done', response: { result: 'reachable', message: 'hi' } });

    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = vi.fn(() => Promise.reject(new ApiError(TEST_RATE_LIMITED_MESSAGE, 429)));
    expect(await runConnectionTest(item(), { SEERR_URL: 'x' }, 'tok', failing)).toEqual({
      phase: 'error',
      message: TEST_RATE_LIMITED_MESSAGE,
    });
    spy.mockRestore();
  });

  it('never touches web storage', async () => {
    const store = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('sessionStorage', store);
    await runConnectionTest(item(), { SEERR_URL: 'x' }, 'tok', () => Promise.resolve({ result: 'ok', message: 'm' }));
    buildSnippet(item(), { SEERR_URL: 'x' }, 'env', true);
    view({ values: { SEERR_URL: 'x' } });
    expect(store.setItem).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
