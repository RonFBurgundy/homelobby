import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EmailNotificationsSection } from '../views/account/EmailNotificationsSection';
import { WebhooksSection } from '../views/account/WebhooksSection';
import { AppriseTagsSection } from '../views/account/AppriseTagsSection';
import { TrackseerrNotificationsView } from '../views/account/TrackseerrNotificationsPanel';
import { SeerrNotificationsForm } from '../views/account/SeerrNotificationsPanel';
import { SeerrDiscoveryPanel } from '../views/account/SeerrDiscoveryPanel';
import { EreadersTab } from '../views/account/EreadersTab';
import { MusicConcertsTab } from '../views/account/MusicConcertsTab';
import { FavoriteArtistsSection } from '../music/FavoriteArtistsSection';
import { ListeningHistoryBody } from '../music/ListeningHistorySection';

describe('calm-account skeletons and reserved slots', () => {
  it('renders loading skeletons for notification and music sections', () => {
    expect(renderToStaticMarkup(<EmailNotificationsSection csrfToken={null} />)).toContain('min-h-[10rem]');
    expect(renderToStaticMarkup(<WebhooksSection csrfToken={null} />)).toContain('min-h-[12rem]');
    expect(renderToStaticMarkup(<AppriseTagsSection csrfToken={null} />)).toContain('min-h-[8rem]');
    expect(
      renderToStaticMarkup(
        <TrackseerrNotificationsView
          loaded={false}
          requiresUserAuth={false}
          prefs={[]}
          channels={[]}
          saving={false}
          onSavePrefs={async () => true}
          onAddChannel={async () => true}
          onRemoveChannel={async () => true}
          onTestChannel={async () => undefined}
        />,
      ),
    ).toContain('min-h-[16rem]');
    expect(renderToStaticMarkup(<FavoriteArtistsSection csrfToken={null} />)).toContain('min-h-[5rem]');
    expect(
      renderToStaticMarkup(
        <ListeningHistoryBody
          items={[]}
          hasMore={false}
          loading
          error={null}
          now={new Date('2026-01-01T00:00:00Z')}
          onLoadMore={vi.fn()}
        />,
      ),
    ).toContain('min-h-[14rem]');
  });

  it('uses standard Field labels and reserves search error height', () => {
    const seerrNotifHtml = renderToStaticMarkup(
      <SeerrNotificationsForm
        notifications={{
          emailEnabled: false,
          discordEnabled: true,
          discordIds: null,
          telegramEnabled: false,
          webPushEnabled: false,
          notificationTypes: {},
        }}
        saving={false}
        onSave={async () => true}
      />,
    );
    expect(seerrNotifHtml).toContain('uppercase tracking-wider');
    expect(seerrNotifHtml).toContain('Discord user ID');

    const discoveryHtml = renderToStaticMarkup(
      <SeerrDiscoveryPanel
        data={undefined}
        csrfToken={null}
        userId={1}
        reload={vi.fn()}
        notify={vi.fn()}
        updateData={vi.fn()}
      />,
    );
    expect(discoveryHtml).toContain('uppercase tracking-wider');
    expect(discoveryHtml).toContain('Region');
    expect(discoveryHtml).toContain('Original language');
    expect(discoveryHtml).not.toContain('role="status"');

    const ereadersHtml = renderToStaticMarkup(
      <EreadersTab
        devices={[
          {
            id: 1,
            label: 'Kindle Paperwhite',
            email: 'reader@kindle.com',
            isDefault: true,
            createdAt: '2026-01-01T00:00:00Z',
          },
        ]}
        smtpConfigured={true}
        saving={false}
        onAddDevice={async () => true}
        onUpdateDevice={async () => true}
        onRemoveDevice={async () => true}
        initialEditingId={1}
      />,
    );
    expect(ereadersHtml).toContain('uppercase tracking-wider');
    expect(ereadersHtml).toContain('Device label');
    expect(ereadersHtml).toContain('Send-to-Kindle / Device Email');
    expect(ereadersHtml).toContain('aria-label="Edit Kindle Paperwhite"');
    expect(ereadersHtml).toContain('name="editEreaderLabel"');
    expect(ereadersHtml).toContain('name="editEreaderEmail"');
    expect(ereadersHtml).toContain('name="editEreaderDefault"');
    expect(ereadersHtml).toContain('Save');
    expect(ereadersHtml).toContain('Cancel');

    const musicHtml = renderToStaticMarkup(
      <MusicConcertsTab
        userId={7}
        data={{
          requiresUserAuth: false,
          accountLinked: true,
          username: 'alice',
          role: 'user',
          quota: null,
          autoApprove: null,
          scrobbles: null,
          location: null,
        }}
        csrfToken={null}
        notify={vi.fn()}
        updateData={vi.fn()}
      />,
    );
    expect(musicHtml).toContain('uppercase tracking-wider');
    expect(musicHtml).toContain('Radius');
    expect(musicHtml).toContain('min-h-[1.25rem]');
  });
});
