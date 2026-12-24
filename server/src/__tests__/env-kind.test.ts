import { describe, expect, it } from 'vitest';
import { isRefusedInReadOnly } from '../app.js';
import { createDefaultIntegrationRegistry } from '../integrations/index.js';
import type { IntegrationDescriptor } from '../integrations/index.js';
import { declaredNames, envKindOf } from '../services/integrationEnv.js';

function descriptor(envKinds?: IntegrationDescriptor['envKinds']): IntegrationDescriptor {
  return {
    slug: 'x',
    name: 'X',
    description: '',
    categories: ['utilities'],
    icon: 'server',
    envKeys: [],
    ...(envKinds ? { envKinds } : {}),
    capabilities: [],
    create: () => ({}),
  };
}

describe('envKindOf', () => {
  it.each([
    ['THING_URL', 'url'],
    ['THING_API_KEY', 'secret'],
    ['THING_TOKEN', 'secret'],
    ['THING_PASSWORD', 'secret'],
    ['THING_PASS', 'secret'],
    ['THING_SECRET', 'secret'],
    ['THING_USERNAME', 'text'],
    ['THING_CONFIG_KEY', 'text'],
    ['THING_SLUG', 'text'],
  ] as const)('infers %s as %s from the name', (name, kind) => {
    expect(envKindOf(descriptor(), name)).toBe(kind);
  });

  it('lets an explicit kind override the name', () => {
    const d = descriptor({ THING_URL: 'text', THING_CONFIG_KEY: 'secret' });
    expect(envKindOf(d, 'THING_URL')).toBe('text');
    expect(envKindOf(d, 'THING_CONFIG_KEY')).toBe('secret');
  });

  it('resolves every built-in declared variable to its intended kind', () => {
    const resolved = createDefaultIntegrationRegistry()
      .list()
      .flatMap((d) => declaredNames(d).map((name) => `${d.slug}:${name}=${envKindOf(d, name)}`));
    expect(resolved).toEqual([
      'plex:PLEX_SERVER_URL=url',
      'plex:PLEX_SERVER_TOKEN=secret',
      'plex:PLEX_MACHINE_ID=text',
      'jellyfin:JELLYFIN_URL=url',
      'jellyfin:JELLYFIN_API_KEY=secret',
      'emby:EMBY_URL=url',
      'emby:EMBY_API_KEY=secret',
      'seerr:SEERR_URL=url',
      'seerr:SEERR_API_KEY=secret',
      'ombi:OMBI_URL=url',
      'ombi:OMBI_API_KEY=secret',
      'ombi:OMBI_PREFERRED=text',
      'trackseerr:TRACKSEERR_URL=url',
      'trackseerr:TRACKSEERR_API_KEY=secret',
      'trackseerr:TRACKSEERR_INTERNAL_SECRET=secret',
      'calibre-web:CALIBRE_WEB_URL=url',
      'calibre-web:CALIBRE_WEB_USERNAME=text',
      'calibre-web:CALIBRE_WEB_PASSWORD=secret',
      'audiobookshelf:AUDIOBOOKSHELF_URL=url',
      'audiobookshelf:AUDIOBOOKSHELF_API_KEY=secret',
      'shelfmark:SHELFMARK_URL=url',
      'shelfmark:SHELFMARK_API_KEY=secret',
      'shelfmark:HARDCOVER_API_TOKEN=secret',
      'audiobookrequest:AUDIOBOOKREQUEST_URL=url',
      'audiobookrequest:AUDIOBOOKREQUEST_API_KEY=secret',
      'komga:KOMGA_URL=url',
      'komga:KOMGA_API_KEY=secret',
      'kavita:KAVITA_URL=url',
      'kavita:KAVITA_API_KEY=secret',
      'navidrome:NAVIDROME_URL=url',
      'navidrome:NAVIDROME_API_KEY=secret',
      'navidrome:NAVIDROME_USERNAME=text',
      'navidrome:NAVIDROME_PASSWORD=secret',
      'tautulli:TAUTULLI_URL=url',
      'tautulli:TAUTULLI_API_KEY=secret',
      'jellystat:JELLYSTAT_URL=url',
      'jellystat:JELLYSTAT_API_KEY=secret',
      'uptime-kuma:UPTIME_KUMA_URL=url',
      'uptime-kuma:UPTIME_KUMA_SLUG=text',
      'apprise:APPRISE_URL=url',
      'apprise:APPRISE_CONFIG_KEY=text',
      'apprise:APPRISE_TAGS=text',
      'apprise:APPRISE_ADMIN_TAGS=text',
      'apprise:APPRISE_USERNAME=text',
      'apprise:APPRISE_PASSWORD=secret',
    ]);
  });
});

describe('isRefusedInReadOnly for the connection test', () => {
  it('allows only the test path', () => {
    expect(isRefusedInReadOnly('POST', '/api/admin/connections/seerr/test')).toBe(false);
    expect(isRefusedInReadOnly('POST', '/api/admin/connections/uptime-kuma/test/')).toBe(false);
    expect(isRefusedInReadOnly('POST', '/api/admin/connections/seerr/other')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/admin/connections/a/b/test')).toBe(true);
    expect(isRefusedInReadOnly('PUT', '/api/admin/connections/seerr/test')).toBe(true);
  });
});
