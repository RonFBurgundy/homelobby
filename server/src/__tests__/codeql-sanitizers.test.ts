import { describe, expect, it, vi } from 'vitest';
import { normalizeCrossFormatTitle, trimTrailingDots, isNonPublicAppLinkHost, validateAppLinkUrl } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { sanitizeSvg } from '../services/brandingAssets.js';
import { stripHtml } from '../providers/audiobookshelfPodcasts.js';
import { createPlexAuthClient } from '../services/plexAuth.js';

function svg(body: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, 'utf8');
}

function sanitizedText(body: string): string | null {
  const result = sanitizeSvg(svg(body));
  return result.ok ? result.data.toString('utf8') : null;
}

describe('code scanning regressions', () => {
  it.each([
    '<!<!---->--><script>alert(1)</script><rect/>',
    '<<!---->!----><rect onload="x()"/>',
    '<?<?x?>x?><script>alert(1)</script>',
    '<!<!---->--><rect href="javascript:alert(1)"/>',
  ])('svg sanitizer leaves no active content for nested comment/PI payload %#', (payload) => {
    const out = sanitizedText(payload);
    if (out === null) return; // rejected outright is also safe
    const lower = out.toLowerCase();
    expect(lower).not.toContain('<script');
    expect(lower).not.toMatch(/\son\w+\s*=/);
    expect(lower).not.toContain('javascript:');
  });

  it('svg sanitizer output has no script tag for reassembling comments', () => {
    const out = sanitizedText('<scr<!---->ipt>alert(1)</scr<!---->ipt><rect/>');
    expect(out === null || !out.toLowerCase().includes('<script')).toBe(true);
  });

  it.each([
    '<rect/><!-- <script>alert(1)</script>',
    '<rect/><?xml-stylesheet href="x"',
  ])('svg sanitizer rejects an unterminated comment or processing instruction %j', (body) => {
    const result = sanitizeSvg(svg(body));
    expect(result).toEqual({
      ok: false,
      reason: 'SVG contains an unterminated comment or processing instruction',
    });
  });

  it('svg sanitizer still accepts a closed comment', () => {
    const result = sanitizeSvg(svg('<!-- note --><rect/>'));
    expect(result.ok).toBe(true);
  });

  it.each([
    'vbscript:msgbox(1)',
    'java\nscript:alert(1)',
    'jav&#x61;script:alert(1)',
    'javascript&colon;alert(1)',
    'VBScript&#58;msgbox(1)',
  ])('svg sanitizer rejects dangerous href %j', (href) => {
    const result = sanitizeSvg(svg(`<a href="${href}"><rect/></a>`));
    if (result.ok) {
      const lower = result.data.toString('utf8').toLowerCase();
      expect(lower).not.toContain('href=');
    }
  });

  it('stripHtml cannot leave a tag behind after one pass', () => {
    const out = stripHtml('<scr<b>ipt>alert(1)</scr<i></i>ipt>');
    expect(out).not.toContain('<');
    expect(out).toContain('alert(1)');
  });

  it('plex shared-server attributes are decoded in a single pass', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      PLEX_SERVER_TOKEN: 'owner-token',
      PLEX_MACHINE_ID: 'machine-1',
    });
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://plex.tv/api/v2/user') {
        return new Response(JSON.stringify({ id: 1, username: 'owner' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://plex.tv/api/servers/machine-1/shared_servers') {
        return new Response(
          '<MediaContainer><SharedServer userID="2" username="a&amp;quot;b" email="&lt;b&gt;@x.test" acceptedAt="1"/></MediaContainer>',
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    const users = await createPlexAuthClient(config, fetchMock).listDirectoryUsers();
    const shared = users.find((u) => u.plexUserId === '2');
    expect(shared?.username).toBe('a&quot;b');
    expect(shared?.email).toBe('<b>@x.test');
  });

  it('trailing dot trimming is linear and unchanged for normal hosts', () => {
    const start = performance.now();
    expect(trimTrailingDots(`${'.'.repeat(50_000)}x`)).toBe(`${'.'.repeat(50_000)}x`);
    expect(isNonPublicAppLinkHost(`${'.'.repeat(50_000)}x`)).toBeTypeOf('boolean');
    expect(performance.now() - start).toBeLessThan(50);
    expect(trimTrailingDots('example.com...')).toBe('example.com');
    expect(trimTrailingDots('example.com')).toBe('example.com');
    expect(isNonPublicAppLinkHost('localhost.')).toBe(true);
    expect(validateAppLinkUrl('https://apps.apple.com./app/x').ok).toBe(true);
  });

  it('title normalisation is linear on pathological input and keeps behaviour', () => {
    const start = performance.now();
    normalizeCrossFormatTitle('('.repeat(20_000));
    normalizeCrossFormatTitle(`${'[ '.repeat(10_000)}]`);
    expect(performance.now() - start).toBeLessThan(50);
    expect(normalizeCrossFormatTitle('Dune (Omnibus)')).toBe('dune');
    expect(normalizeCrossFormatTitle('Dune (Book 2)')).toBe('dune book 2');
    expect(normalizeCrossFormatTitle('Dune [Unabridged] (Special)')).toBe('dune');
  });
});
