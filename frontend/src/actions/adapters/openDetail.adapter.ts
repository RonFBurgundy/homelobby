import { Eye } from 'lucide-react';
import type { RequestRowActionPayload } from '../targets';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';

function rowOpener(payload: unknown): RequestRowActionPayload['onOpenDetail'] {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const row = payload as Partial<RequestRowActionPayload>;
  return row.kind === 'request-row' ? row.onOpenDetail : undefined;
}

/**
 * Reverse navigation: any row whose target knows its title window can open it. Adapters that carry a
 * richer `open-detail` win outright: media request rows carry their own, bound to the host of the view
 * that shows them, so this adapter stays out of their way.
 */
export const openDetailAdapter: TitleActionAdapter = {
  id: 'open-detail',

  matches(target: TitleActionTarget): boolean {
    return target.kind !== 'media-request' && target.detailRef !== undefined && target.detailRef !== null;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    const ref = target.detailRef;
    if (ref === undefined || ref === null) {
      return [];
    }
    return [
      {
        id: 'open-detail',
        label: 'View title',
        ariaLabel: `View ${target.title}`,
        icon: Eye,
        variant: 'default',
        availability: { state: 'enabled' },
        surfaces: ['row-tools'],
        priority: 10,
        onRun: () => {
          const openInHost = rowOpener(target.payload);
          if (openInHost) {
            openInHost(ref);
          } else {
            ctx.openDetail(ref);
          }
        },
      },
    ];
  },
};

export const adapter: TitleActionAdapter = openDetailAdapter;
