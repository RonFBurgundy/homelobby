import { Eye } from 'lucide-react';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';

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
        onRun: () => ctx.openDetail(ref),
      },
    ];
  },
};

export const adapter: TitleActionAdapter = openDetailAdapter;
