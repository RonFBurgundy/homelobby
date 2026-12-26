import { Link } from 'lucide-react';
import { canDeepLink, formatTitleLink } from '../../detail';
import { copyText } from '../../services';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';

/**
 * Copies a Home Lobby link that reopens this title's window. Only offered for windows the app can
 * open from a bare reference, so a copied link always works for whoever pastes it.
 */
export const copyLinkAdapter: TitleActionAdapter = {
  id: 'copy-link',

  matches(target: TitleActionTarget): boolean {
    return target.detailRef !== undefined && target.detailRef !== null && canDeepLink(target.detailRef);
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    const ref = target.detailRef;
    if (ref === undefined || ref === null || !canDeepLink(ref)) {
      return [];
    }
    return [
      {
        id: 'copy-link',
        label: 'Copy link',
        ariaLabel: 'Copy link',
        icon: Link,
        variant: 'default',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'tool',
        priority: 90,
        onRun: async () => {
          const url = formatTitleLink(ref, {
            origin: window.location.origin,
            pathname: window.location.pathname,
            search: window.location.search,
          });
          const outcome = await copyText(url);
          if (outcome === 'copied') {
            ctx.toast.success('Link copied');
          } else {
            ctx.toast.error('Unable to copy the link.');
          }
        },
      },
    ];
  },
};

export const adapter: TitleActionAdapter = copyLinkAdapter;
