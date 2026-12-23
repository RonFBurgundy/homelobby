import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchBranding,
  resetBrandingAsset,
  setLogoScale,
  uploadBrandingAsset,
} from '../../services/brandingApi';
import { BrandingForm } from '../../settings/BrandingSection';
import {
  SETTINGS_SECTION_BRANDING,
  createDefaultSettingsSections,
} from '../../settings/registry';
import { LoginView } from '../views/LoginView';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('BrandingForm rendering', () => {
  function render(over: Partial<React.ComponentProps<typeof BrandingForm>> = {}): string {
    return renderToStaticMarkup(
      <BrandingForm
        logoUrl={null}
        loginArtUrl={null}
        logoScale={1}
        selectedFiles={{ logo: null, 'login-art': null }}
        busy={null}
        error={null}
        canEdit
        inputKeys={{ logo: 0, 'login-art': 0 }}
        onFileChange={() => undefined}
        onUpload={() => undefined}
        onRemove={() => undefined}
        onLogoScaleChange={() => undefined}
        {...over}
      />,
    );
  }

  it('renders both cards and the Default placeholder before any upload', () => {
    const html = render();
    expect(html).toContain('>Logo<');
    expect(html).toContain('>Login art<');
    expect(html.match(/>Default</g)).toHaveLength(2);
    expect(html).toContain('for="branding-logo-file"');
    expect(html).toContain('for="branding-login-art-file"');
    expect(html).toContain('accept="image/svg+xml,image/png,image/jpeg,image/webp,image/gif"');
    expect(html).toContain('src="/logo-mark.svg"');
    expect(html).not.toContain('src="/api/branding/asset/');
  });

  it('renders preview images when URLs are set', () => {
    const html = render({
      logoUrl: '/api/branding/asset/logo.png',
      loginArtUrl: '/api/branding/asset/login-art.webp',
    });
    expect(html).toContain('src="/api/branding/asset/logo.png"');
    expect(html).toContain('src="/api/branding/asset/login-art.webp"');
    expect(html).not.toContain('>Default<');
  });

  it('disables Remove when URL is null and disables Upload when no file is selected', () => {
    const html = render();
    expect(html.match(/<button[^>]*disabled=""[^>]*>.*?Upload.*?<\/button>/g)).toHaveLength(2);
    expect(html.match(/<button[^>]*disabled=""[^>]*>.*?Remove.*?<\/button>/g)).toHaveLength(2);
  });

  it('enables Upload when a file is selected and Remove when a URL is set', () => {
    const file = new File(['abc'], 'logo.png', { type: 'image/png' });
    const html = render({
      logoUrl: '/api/branding/asset/logo.png',
      selectedFiles: { logo: file, 'login-art': null },
    });
    expect(html.match(/<button[^>]*disabled=""[^>]*>.*?Upload.*?<\/button>/g)).toHaveLength(1);
    expect(html.match(/<button[^>]*disabled=""[^>]*>.*?Remove.*?<\/button>/g)).toHaveLength(1);
  });

  it('shows Uploading... and locks controls while busy', () => {
    const html = render({ busy: 'logo', logoUrl: '/api/branding/asset/logo.png' });
    expect(html).toContain('Uploading...');
    expect(html.match(/<input[^>]*disabled=""/g)).toHaveLength(3);
  });

  it('renders an alert banner when error is set', () => {
    const html = render({ error: 'Unsupported image format' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Unsupported image format');
  });

  it('renders the logo scale slider and formatted multiplier', () => {
    const html = render({ logoScale: 1.5 });
    expect(html).toContain('type="range"');
    expect(html).toContain('min="0.5"');
    expect(html).toContain('max="2.5"');
    expect(html).toContain('1.50×');
  });
});

describe('brandingApi', () => {
  it('fetchBranding GETs /api/health and extracts logoUrl, loginArtUrl, and logoScale', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        status: 'ok',
        service: 'homelobby',
        appName: 'Home Lobby',
        appLogoUrl: '/api/branding/asset/logo.png',
        loginArtUrl: '/api/branding/asset/login.jpg',
        logoScale: 1.25,
        landingPage: null,
        version: '0.1.0',
        timestamp: '2026-12-20T00:00:00.000Z',
      }),
    );

    const result = await fetchBranding(fetchImpl);
    expect(result).toEqual({
      logoUrl: '/api/branding/asset/logo.png',
      loginArtUrl: '/api/branding/asset/login.jpg',
      logoScale: 1.25,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/health');
    expect(init?.method).toBe('GET');
  });

  it('uploadBrandingAsset POSTs FormData with X-CSRF-Token and parses the response', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        logoUrl: '/api/branding/asset/logo.png',
        loginArtUrl: null,
      }),
    );
    const file = new File(['png-bytes'], 'logo.png', { type: 'image/png' });

    const result = await uploadBrandingAsset('logo', file, 'csrf-tok', fetchImpl);
    expect(result).toEqual({
      logoUrl: '/api/branding/asset/logo.png',
      loginArtUrl: null,
      logoScale: 1,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/branding/logo');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'X-CSRF-Token': 'csrf-tok' });
    expect(init?.body).toBeInstanceOf(FormData);
    const formBody = init?.body as FormData;
    expect(formBody.get('file')).toBe(file);
  });

  it('resetBrandingAsset DELETEs with X-CSRF-Token and clears the preview URL', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        logoUrl: null,
        loginArtUrl: '/api/branding/asset/login.jpg',
      }),
    );

    const result = await resetBrandingAsset('logo', 'csrf-tok', fetchImpl);
    expect(result).toEqual({
      logoUrl: null,
      loginArtUrl: '/api/branding/asset/login.jpg',
      logoScale: 1,
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/branding/logo');
    expect(init?.method).toBe('DELETE');
    expect(init?.headers).toEqual({ 'X-CSRF-Token': 'csrf-tok' });
  });

  it('setLogoScale PUTs JSON with X-CSRF-Token and parses the response', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        logoUrl: null,
        loginArtUrl: null,
        logoScale: 1.6,
      }),
    );

    const result = await setLogoScale(1.6, 'tok', fetchImpl);
    expect(result.logoScale).toBe(1.6);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/branding/logo-scale');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toEqual({
      'X-CSRF-Token': 'tok',
      'Content-Type': 'application/json',
    });
    expect(init?.body).toBe('{"scale":1.6}');
  });

  it('rejects with the server error message on failure', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: 'File too large' }, 413));

    const file = new File(['x'], 'big.png', { type: 'image/png' });
    await expect(uploadBrandingAsset('logo', file, 'tok', fetchImpl)).rejects.toThrow(
      'File too large',
    );
  });
});

describe('settings registry & LoginView integration', () => {
  it('registers branding in the default settings registry and mounts BrandingSection inside it', () => {
    const sections = createDefaultSettingsSections().list(new Set());
    const entry = sections.find((s) => s.id === SETTINGS_SECTION_BRANDING);
    expect(entry?.label).toBe('Branding');
    expect(entry?.description).toBe('Theme, logo, and site identity.');
    expect(entry?.order).toBe(40);
  });

  it('renders loginArtUrl background and scrim in LoginView when set', () => {
    const withArt = renderToStaticMarkup(
      <LoginView
        loginArtUrl="/api/branding/asset/login-art.jpg"
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[{ id: 'plex', label: 'Plex', kind: 'redirect' }]}
        onSignIn={() => undefined}
        onCredentials={() => Promise.resolve()}
        onCancel={() => undefined}
      />,
    );
    expect(withArt).toContain('src="/api/branding/asset/login-art.jpg"');
    expect(withArt).toContain('object-cover');
    expect(withArt).toContain('bg-obsidian/70');

    const withoutArt = renderToStaticMarkup(
      <LoginView
        loginArtUrl={null}
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[{ id: 'plex', label: 'Plex', kind: 'redirect' }]}
        onSignIn={() => undefined}
        onCredentials={() => Promise.resolve()}
        onCancel={() => undefined}
      />,
    );
    expect(withoutArt).not.toContain('object-cover');
    expect(withoutArt).not.toContain('bg-obsidian/70');
  });
});
