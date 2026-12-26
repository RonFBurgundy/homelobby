import { Bookmark } from 'lucide-react';
import type { TitleActionAdapter } from '../../types';

export const adapter: TitleActionAdapter = {
  id: 'glob-fixture',
  matches: (target) => target.integration === 'glob-fixture',
  resolve: () => [
    {
      id: 'save',
      label: 'Fixture save',
      icon: Bookmark,
      availability: { state: 'enabled' },
      surfaces: ['window'],
      priority: 10,
      onRun: () => undefined,
    },
  ],
};
