import type { ReactNode } from 'react';
import { AppriseTagsSection } from './AppriseTagsSection';
import { EmailNotificationsSection } from './EmailNotificationsSection';
import { WebhooksSection } from './WebhooksSection';

export interface NotificationsTabProps {
  readonly csrfToken: string | null;
  /** Registered account panels for this tab; they follow the core sections in the same grid. */
  readonly panels?: ReactNode;
}

export function NotificationsTab({ csrfToken, panels }: NotificationsTabProps): JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <EmailNotificationsSection csrfToken={csrfToken} />
      <AppriseTagsSection csrfToken={csrfToken} />
      <WebhooksSection csrfToken={csrfToken} />
      {panels}
    </div>
  );
}
